import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import supertest from 'supertest';
import * as os from 'os';
import * as fs from 'fs/promises';
import * as path from 'path';
import { AppModule } from '../app.module';
import { configureApp } from '../configure-app';
import { PROCESS_HOST } from './file-manager.service';

const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex');

const NOTE = '2020-01-02T0900-decided';
const NEIGHBOUR = '2020-01-03T0900-neighbour';
const ARCHIVED = '2020-01-04T0900-old';
const SNAPSHOT = '2020-02-04T0900-baseline';

describe("the images of a document's folder (HTTP)", () => {
  let contentRoot: string;
  let app: INestApplication;
  let spawned: string[][];

  beforeEach(async () => {
    contentRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'work-diary-folder-images-'));
    process.env.WORK_DIARY_ROOT = contentRoot;
    spawned = [];
  });

  afterEach(async () => {
    await app?.close();
    await fs.rm(contentRoot, { recursive: true, force: true });
    delete process.env.WORK_DIARY_ROOT;
  });

  const folderOf = (slug: string) => path.join(contentRoot, slug.slice(0, 4), slug.slice(5, 7));
  const assetOf = (slug: string, name: string) => path.join(folderOf(slug), 'assets', name);
  const has = (slug: string, name: string) =>
    fs.access(assetOf(slug, name)).then(
      () => true,
      () => false,
    );

  async function seed(slug: string, body: string, fields: string[] = ['type: note']): Promise<void> {
    await fs.mkdir(folderOf(slug), { recursive: true });
    const text = ['---', `id: ${slug}`, `title: ${slug}`, ...fields, '---', '', body, ''].join('\n');
    await fs.writeFile(path.join(folderOf(slug), `${slug}.md`), text);
  }

  async function image(slug: string, name: string, content: Buffer = PNG): Promise<void> {
    await fs.mkdir(path.dirname(assetOf(slug, name)), { recursive: true });
    await fs.writeFile(assetOf(slug, name), content);
  }

  async function startApp(): Promise<void> {
    const fixture = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(PROCESS_HOST)
      .useValue({
        platform: 'linux',
        spawn: (command: string, args: string[]) => {
          spawned.push([command, ...args]);
          return {
            on: (event: string, listener: (code: number) => void) => event === 'exit' && setTimeout(() => listener(0)),
            unref: () => {},
          };
        },
      })
      .compile();
    app = configureApp(fixture.createNestApplication());
    await app.init();
  }

  const http = () => supertest(app.getHttpServer());
  const list = (slug = NOTE) => http().get(`/api/entries/${slug}/assets`);
  const remove = (name: string, slug = NOTE) => http().delete(`/api/entries/${slug}/assets/${encodeURIComponent(name)}`);

  it('lists the images with their sizes, and which the document and any document use', async () => {
    await seed(NOTE, '![](./assets/mine.png)');
    await seed(NEIGHBOUR, '![](assets/Theirs.png)');
    await image(NOTE, 'mine.png');
    await image(NOTE, 'theirs.png');
    await image(NOTE, 'loose one.png', Buffer.concat([PNG, Buffer.alloc(300 * 1024)]));
    await image(NOTE, 'notes.txt', Buffer.from('not an image'));
    await image(NOTE, '.hidden.png');
    await fs.mkdir(assetOf(NOTE, 'folder.png'));
    await startApp();

    const res = await list().expect(200);

    expect(res.body).toEqual([
      { name: 'loose one.png', size: PNG.length + 300 * 1024, inDocument: false, used: false },
      { name: 'mine.png', size: PNG.length, inDocument: true, used: true },
      { name: 'theirs.png', size: PNG.length, inDocument: false, used: true },
    ]);
  });

  it('counts as in the document whatever in it would stop a delete', async () => {
    await seed(NOTE, '<img src="assets/by-hand.png"> ![](./assets/shot%20%231.png) ![](../01/assets/round.png) ![](../../2020/02/assets/away.png)');
    for (const name of ['by-hand.png', 'shot #1.png', 'round.png', 'away.png']) await image(NOTE, name);
    await startApp();

    const res = await list().expect(200);

    expect(res.body.map((one: { name: string; inDocument: boolean }) => [one.name, one.inDocument])).toEqual([
      ['away.png', false],
      ['by-hand.png', true],
      ['round.png', true],
      ['shot #1.png', true],
    ]);
  });

  it('lists nothing where there is no assets folder', async () => {
    await seed(NOTE, 'Text.');
    await startApp();

    expect((await list().expect(200)).body).toEqual([]);
  });

  it('answers 404 for an entry that is not there', async () => {
    await startApp();
    await list().expect(404);
  });

  it('deletes an image nothing refers to', async () => {
    await seed(NOTE, 'Text.');
    await image(NOTE, 'loose one.png');
    await startApp();

    await remove('loose one.png').expect(204);

    expect(await has(NOTE, 'loose one.png')).toBe(false);
  });

  it.each([
    ['the document itself', NOTE, ['type: note']],
    ['another document', NEIGHBOUR, ['type: note']],
    ['a snapshot of another month', SNAPSHOT, ['type: snapshot', `snapshot-of: ${NOTE}`]],
  ])('refuses to delete an image that %s refers to', async (_, referrer, fields) => {
    await seed(NOTE, 'Text.');
    await seed(referrer, `![](../01/assets/shot.png)`, fields);
    await image(NOTE, 'shot.png');
    await startApp();

    await remove('shot.png').expect(409);

    expect(await has(NOTE, 'shot.png')).toBe(true);
  });

  it('deletes nothing for an archived artifact', async () => {
    await seed(ARCHIVED, 'Text.', ['type: note', 'archived: true']);
    await image(ARCHIVED, 'loose.png');
    await startApp();

    await remove('loose.png', ARCHIVED).expect(409);

    expect(await has(ARCHIVED, 'loose.png')).toBe(true);
  });

  it.each(['missing.png', 'notes.txt', '../decided.md', '.hidden.png'])('does not delete "%s"', async (name) => {
    await seed(NOTE, 'Text.');
    await image(NOTE, 'notes.txt', Buffer.from('not an image'));
    await image(NOTE, '.hidden.png');
    await startApp();

    await remove(name).expect(404);

    expect(await has(NOTE, 'notes.txt')).toBe(true);
    expect(await has(NOTE, '.hidden.png')).toBe(true);
  });

  it('shows an image in its folder', async () => {
    await seed(NOTE, 'Text.');
    await image(NOTE, 'shot.png');
    await startApp();

    await http()
      .post(`/api/entries/${NOTE}/assets/shot.png/reveal`)
      .set('Host', 'localhost:3001')
      .send({})
      .expect(204);

    expect(spawned).toEqual([['xdg-open', path.dirname(assetOf(NOTE, 'shot.png'))]]);
  });

  it('shows nothing for another website, nor a file that is not there', async () => {
    await seed(NOTE, 'Text.');
    await image(NOTE, 'shot.png');
    await startApp();
    const reveal = (name: string) => http().post(`/api/entries/${NOTE}/assets/${name}/reveal`);

    await reveal('shot.png').set('Host', 'evil.example').send({}).expect(403);
    await reveal('shot.png').set('Host', 'localhost:3001').set('Content-Type', 'text/plain').send('x').expect(415);
    await reveal('missing.png').set('Host', 'localhost:3001').send({}).expect(404);

    expect(spawned).toEqual([]);
  });
});
