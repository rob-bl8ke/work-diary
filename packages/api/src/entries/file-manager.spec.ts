import { describe, it, expect, beforeAll, beforeEach, afterAll } from 'vitest';
import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import { EventEmitter } from 'events';
import supertest from 'supertest';
import * as os from 'os';
import * as fs from 'fs/promises';
import * as path from 'path';
import { AppModule } from '../app.module';
import { configureApp } from '../configure-app';
import { PROCESS_HOST, type ProcessHost } from './file-manager.service';

const SLUG = '2026-10-02T1430-decided-on-react';

/** How the program the API starts goes: it exits, cannot be started, or stays open. */
type Outcome = { exit: number } | { error: string } | 'stays-open';

describe('finding the file of an entry', () => {
  let contentRoot: string;
  let file: string;
  let app: INestApplication;
  let started: { command: string; args: readonly string[]; options: object }[];
  let outcome: Outcome;

  const host: ProcessHost = {
    platform: 'win32',
    spawn: (command, args, options) => {
      started.push({ command, args, options });
      const child = Object.assign(new EventEmitter(), { unref: () => {} });
      const how = outcome;
      if (how !== 'stays-open') {
        setImmediate(() => {
          if ('error' in how) child.emit('error', new Error(how.error));
          else child.emit('exit', how.exit);
        });
      }
      return child;
    },
  };

  beforeAll(async () => {
    // A space in the path, as a user's folder may well have.
    contentRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'work diary files-'));
    process.env.WORK_DIARY_ROOT = contentRoot;
    file = path.join(contentRoot, '2026', '10', `${SLUG}.md`);
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, '---\ntype: note\ntitle: Decided on React\n---\nWe chose React.\n');
    const fixture = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(PROCESS_HOST)
      .useValue(host)
      .compile();
    app = configureApp(fixture.createNestApplication());
    await app.init();
  });

  beforeEach(() => {
    host.platform = 'win32';
    outcome = { exit: 0 };
    started = [];
  });

  afterAll(async () => {
    await app.close();
    await fs.rm(contentRoot, { recursive: true, force: true });
    delete process.env.WORK_DIARY_ROOT;
  });

  const http = () => supertest(app.getHttpServer());
  const reveal = (slug = SLUG) => http().post(`/api/entries/${slug}/reveal`).send({});

  it("gives the file's absolute path", async () => {
    const { body } = await http().get(`/api/entries/${SLUG}/file`).expect(200);

    expect(body).toEqual({ path: file });
  });

  it.each(['2026-10-02T1430-nothing', '..%2F..%2Fsecret'])('finds no file for %s', async (slug) => {
    await http().get(`/api/entries/${slug}/file`).expect(404);
    await reveal(slug).expect(404);
    expect(started).toEqual([]);
  });

  it('selects the file in Explorer, the path quoted as Explorer reads it', async () => {
    await reveal().expect(204);

    expect(started).toEqual([
      {
        command: path.win32.join(process.env.SystemRoot ?? 'C:\\Windows', 'explorer.exe'),
        args: [`/select,"${file}"`],
        options: expect.objectContaining({ windowsVerbatimArguments: true }),
      },
    ]);
  });

  it('counts Explorer as opened though it exits with 1, as it does on success', async () => {
    outcome = { exit: 1 };

    await reveal().expect(204);
  });

  it.each([
    ['darwin', 'open', () => ['-R', file]],
    ['linux', 'xdg-open', () => [path.dirname(file)]],
  ] as const)('on %s runs %s', async (platform, command, args) => {
    host.platform = platform;

    await reveal().expect(204);

    expect(started).toEqual([{ command, args: args(), options: expect.anything() }]);
  });

  it('runs no shell', async () => {
    for (const platform of ['win32', 'darwin', 'linux'] as const) {
      host.platform = platform;
      await reveal().expect(204);
    }

    for (const { options } of started) expect(options).not.toHaveProperty('shell');
  });

  it.each([
    ['win32', { error: 'ENOENT' }],
    ['darwin', { exit: 1 }],
    ['linux', { error: 'ENOENT' }],
    ['linux', { exit: 3 }],
  ] as const)('says so when the file manager cannot be opened on %s (%o)', async (platform, how) => {
    host.platform = platform;
    outcome = how;

    await reveal().expect(503);
  });

  it('does not wait for a file manager that stays open', async () => {
    host.platform = 'linux';
    outcome = 'stays-open';

    await reveal().expect(204);
  });

  // A page of another site can send a form or plain text without asking first, but not JSON.
  it.each(['application/x-www-form-urlencoded', 'text/plain', undefined])('refuses a request sent as %s', async (type) => {
    const request = http().post(`/api/entries/${SLUG}/reveal`);
    if (type) request.set('Content-Type', type).send('a=1');

    await request.expect(415);
    expect(started).toEqual([]);
  });

  // A site can point its own name at this machine, which makes its requests same-origin.
  it('refuses a request addressed to another name', async () => {
    await reveal().set('Host', 'evil.example:3001').expect(403);
    expect(started).toEqual([]);
  });

  // Another app on this machine reaches the API through the UI's proxy, which rewrites the name.
  it.each(['cross-site', 'same-site', 'none'])('refuses a request a browser marks as %s', async (site) => {
    await reveal().set('Sec-Fetch-Site', site).expect(403);
    expect(started).toEqual([]);
  });

  it("accepts a request a browser marks as the app's own", async () => {
    await reveal().set('Sec-Fetch-Site', 'same-origin').expect(204);
  });

  it.each(['localhost:3001', '127.0.0.1:3001', '[::1]:3001'])('accepts a request addressed to %s', async (name) => {
    await reveal().set('Host', name).expect(204);
  });
});
