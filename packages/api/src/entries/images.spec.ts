import { describe, it, expect, beforeAll, beforeEach, afterAll } from 'vitest';
import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import supertest from 'supertest';
import * as os from 'os';
import * as fs from 'fs/promises';
import * as path from 'path';
import { AppModule } from '../app.module';
import { configureApp } from '../configure-app';

const SLUG = '2026-10-02T1430-decided-on-react';
const ARCHIVED = '2026-10-03T0900-old-plan';

const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex');
const OTHER_PNG = Buffer.from('89504e470d0a1a0a0000000d49444154', 'hex');
const JPEG = Buffer.from('ffd8ffe000104a46494600', 'hex');
const GIF = Buffer.from('GIF89a\x01\x00\x01\x00');
const WEBP = Buffer.from('RIFF\x1a\x00\x00\x00WEBPVP8 ');
const SVG = Buffer.from('<?xml version="1.0"?>\n<!-- drawn by hand -->\n<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');
const MAX_BYTES = 20 * 1024 * 1024;

describe('the images of a document', () => {
  let contentRoot: string;
  let assets: string;
  let app: INestApplication;

  beforeAll(async () => {
    contentRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'work-diary-images-'));
    process.env.WORK_DIARY_ROOT = contentRoot;
    assets = path.join(contentRoot, '2026', '10', 'assets');
    await fs.mkdir(path.dirname(assets), { recursive: true });
    const note = (extra: string) => `---\ntype: note\ntitle: A note\n${extra}---\nText.\n`;
    await fs.writeFile(path.join(contentRoot, '2026', '10', `${SLUG}.md`), note(''));
    await fs.writeFile(path.join(contentRoot, '2026', '10', `${ARCHIVED}.md`), note('archived: true\n'));
    const fixture = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = configureApp(fixture.createNestApplication());
    await app.init();
  });

  beforeEach(async () => {
    await fs.rm(assets, { recursive: true, force: true });
  });

  afterAll(async () => {
    await app.close();
    await fs.rm(contentRoot, { recursive: true, force: true });
    delete process.env.WORK_DIARY_ROOT;
  });

  const http = () => supertest(app.getHttpServer());
  const upload = (name: string, content: Buffer, slug = SLUG) =>
    http()
      .post(`/api/entries/${slug}/assets`)
      .query({ name })
      .set('Content-Type', 'application/octet-stream')
      .send(content);
  const fetched = (name: string) => http().get(`/api/entries/${SLUG}/assets/${name}`);
  const stored = () => fs.readdir(assets).catch(() => [] as string[]);

  it('saves an image in the assets folder beside the document, and serves it', async () => {
    const { body } = await upload('Login Screen (v2).PNG', PNG).expect(201);

    expect(body).toEqual({ name: 'login-screen-v2.png' });
    expect(await fs.readFile(path.join(assets, 'login-screen-v2.png'))).toEqual(PNG);
    const served = await fetched('login-screen-v2.png').expect(200).expect('Content-Type', 'image/png');
    expect(served.body).toEqual(PNG);
  });

  it('reuses an identical file, and numbers a different one of the same name', async () => {
    const names = [];
    for (const content of [PNG, PNG, OTHER_PNG, OTHER_PNG]) {
      names.push((await upload('shot.png', content).expect(201)).body.name);
    }

    expect(names).toEqual(['shot.png', 'shot.png', 'shot-2.png', 'shot-2.png']);
    expect(await stored()).toEqual(['shot-2.png', 'shot.png']);
    expect(await fs.readFile(path.join(assets, 'shot.png'))).toEqual(PNG);
  });

  it.each([
    ['photo.jpeg', JPEG, 'photo.jpeg', 'image/jpeg'],
    ['photo.JPG', JPEG, 'photo.jpg', 'image/jpeg'],
    ['spinner.gif', GIF, 'spinner.gif', 'image/gif'],
    ['shot.webp', WEBP, 'shot.webp', 'image/webp'],
    ['flow.svg', SVG, 'flow.svg', 'image/svg+xml'],
    // The content decides the type, whatever the name says.
    ['really-a-jpeg.png', JPEG, 'really-a-jpeg.jpg', 'image/jpeg'],
    ['no extension', PNG, 'no-extension.png', 'image/png'],
    ['图.png', PNG, 'image.png', 'image/png'],
    // Names Windows keeps for devices.
    ['CON.png', PNG, 'con-image.png', 'image/png'],
    ['lpt1.png', PNG, 'lpt1-image.png', 'image/png'],
  ])('takes %s by its content', async (name, content, saved, type) => {
    const { body } = await upload(name, content).expect(201);

    expect(body.name).toBe(saved);
    await fetched(saved).expect(200).expect('Content-Type', type);
  });

  it.each([
    ['text', Buffer.from('not an image')],
    ['HTML holding an svg', Buffer.from('<html><svg></svg></html>')],
    ['nothing', Buffer.alloc(0)],
    ['a WAV file', Buffer.from('RIFF\x1a\x00\x00\x00WAVEfmt ')],
  ])('refuses %s', async (_what, content) => {
    await upload('picture.png', content).expect(415);

    expect(await stored()).toEqual([]);
  });

  it('takes 20 MB and no more', async () => {
    const atLimit = Buffer.concat([PNG, Buffer.alloc(MAX_BYTES - PNG.length)]);

    await upload('big.png', atLimit).expect(201);
    await upload('bigger.png', Buffer.concat([atLimit, Buffer.alloc(1)])).expect(413);

    expect(await stored()).toEqual(['big.png']);
  });

  it.each(['../escape.png', '..\\escape.png', 'a/b.png', ''])('refuses the file name "%s"', async (name) => {
    await upload(name, PNG).expect(400);

    expect(await stored()).toEqual([]);
  });

  it.each([
    `..%2F${SLUG}.md`,
    `..%5C${SLUG}.md`,
    '.hidden.png',
    'missing.png',
    'x%00.png',
  ])('serves nothing for %s', async (name) => {
    await fs.mkdir(assets, { recursive: true });
    await fs.writeFile(path.join(assets, '.hidden.png'), PNG);

    await fetched(name).expect(404);
  });

  it('serves only images, whatever else is in the folder', async () => {
    await fs.mkdir(assets, { recursive: true });
    await fs.writeFile(path.join(assets, 'page.png'), '<html><script>alert(1)</script></html>');

    await fetched('page.png').expect(404);
  });

  it('serves an SVG so that it cannot run script', async () => {
    await upload('flow.svg', SVG).expect(201);

    await fetched('flow.svg')
      .expect('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; img-src data:; sandbox")
      .expect('X-Content-Type-Options', 'nosniff');
  });

  it('refuses an image for an archived document', async () => {
    await upload('shot.png', PNG, ARCHIVED).expect(409);

    expect(await stored()).toEqual([]);
  });

  it('refuses an image for a document that is not there', async () => {
    await upload('shot.png', PNG, '2026-10-02T1430-nothing').expect(404);
  });

  it.each([
    ['another website', { 'Sec-Fetch-Site': 'cross-site' }, 403],
    ['another name for this machine', { Host: 'evil.example' }, 403],
  ])('refuses an upload from %s', async (_who, headers, status) => {
    await upload('shot.png', PNG).set(headers).expect(status);

    expect(await stored()).toEqual([]);
  });
});
