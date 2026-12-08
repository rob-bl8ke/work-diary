import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import supertest from 'supertest';
import * as os from 'os';
import * as fs from 'fs/promises';
import * as path from 'path';
import { delimitersOf, renderPlaceholders } from '@work-diary/shared';
import { AppModule } from '../app.module';
import { configureApp } from '../configure-app';

describe('Template delimiters (HTTP)', () => {
  let contentRoot: string;
  let app: INestApplication;

  const CUSTOM = { 'delimiter-prefix': '@{', 'delimiter-suffix': '}' };
  const CLEARED = { 'delimiter-prefix': '', 'delimiter-suffix': '' };
  const BODY = 'Deploy @{svc} with {{helm}}';

  beforeEach(async () => {
    contentRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'work-diary-delimiters-'));
    process.env.WORK_DIARY_ROOT = contentRoot;
    const fixture = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = configureApp(fixture.createNestApplication());
    await app.init();
  });

  afterEach(async () => {
    await app?.close();
    await fs.rm(contentRoot, { recursive: true, force: true });
    delete process.env.WORK_DIARY_ROOT;
  });

  const http = () => supertest(app.getHttpServer());
  const fileOf = (slug: string) => path.join(contentRoot, slug.slice(0, 4), slug.slice(5, 7), `${slug}.md`);
  const read = (slug: string) => fs.readFile(fileOf(slug), 'utf-8');
  const get = async (slug: string) => (await http().get(`/api/entries/${slug}`).expect(200)).body;
  const put = (slug: string, frontmatter: object, body = BODY) => http().put(`/api/entries/${slug}`).send({ frontmatter, body });
  const create = async (type: string, fields: object = {}) =>
    (await http().post('/api/entries').send({ type, title: 'Deploy', body: BODY, ...fields }).expect(201)).body.slug as string;
  const snapshot = async (slug: string) =>
    (await http().post(`/api/entries/${slug}/snapshots`).send({ title: 'Baseline' }).expect(201)).body;
  const restore = (slug: string) => http().post(`/api/entries/${slug}/restore`).expect(201);
  /** The entry's delimiters as its file now gives them, '' for none. */
  const written = async (slug: string) => {
    const { frontmatter } = await get(slug);
    return [frontmatter['delimiter-prefix'] ?? '', frontmatter['delimiter-suffix'] ?? ''];
  };

  describe('on a template', () => {
    it('are saved to its frontmatter, and read back', async () => {
      const slug = await create('template');

      await put(slug, CUSTOM).expect(200);

      expect(await written(slug)).toEqual(['@{', '}']);
      expect(await read(slug)).toContain('delimiter-prefix:');
    });

    it('may be given when it is created', async () => {
      expect(await written(await create('template', CUSTOM))).toEqual(['@{', '}']);
    });

    it('stay when an update does not name them', async () => {
      const slug = await create('template', CUSTOM);

      await put(slug, {}, 'New body').expect(200);

      expect(await written(slug)).toEqual(['@{', '}']);
    });

    it.each([
      ['empty strings', CLEARED],
      ['nulls', { 'delimiter-prefix': null, 'delimiter-suffix': null }],
    ])('are removed from the file by %s', async (_, cleared) => {
      const slug = await create('template', CUSTOM);

      const res = await put(slug, cleared).expect(200);

      expect(res.body.frontmatter).not.toHaveProperty('delimiter-prefix');
      expect(await read(slug)).not.toContain('delimiter-');
    });

    it.each([
      ['only one', { 'delimiter-prefix': '@{' }],
      ['one cleared', { 'delimiter-prefix': '' }],
      ['too long', { 'delimiter-prefix': '01234567890', 'delimiter-suffix': '}' }],
      ['holding a newline', { 'delimiter-prefix': '@\n{', 'delimiter-suffix': '}' }],
      ['alike', { 'delimiter-prefix': '%%', 'delimiter-suffix': '%%' }],
      ['not text', { 'delimiter-prefix': 5, 'delimiter-suffix': '}' }],
    ])('are refused when %s, leaving the file as it was', async (name, fields) => {
      const slug = await create('template', name === 'one cleared' ? CUSTOM : {});
      const before = await read(slug);

      await put(slug, fields).expect(400);

      expect(await read(slug)).toBe(before);
    });

    it('are refused when invalid at creation', async () => {
      await http().post('/api/entries').send({ type: 'template', title: 'T', 'delimiter-prefix': '@{' }).expect(400);
    });
  });

  describe('on other types', () => {
    it.each(['event', 'note', 'starter', 'runbook'])('are refused for a new %s and for an existing one', async (type) => {
      await http().post('/api/entries').send({ type, title: 'T', ...CUSTOM }).expect(400);
      const slug = await create(type);

      await put(slug, CUSTOM).expect(400);
    });

    it('cannot be left behind by a template that changes type', async () => {
      const slug = await create('template', CUSTOM);

      await put(slug, { type: 'note' }).expect(400);
      await put(slug, { type: 'note', ...CLEARED }).expect(200);
    });

    it('do not stop a hand-written note that has them from being edited', async () => {
      const slug = await create('note');
      await fs.writeFile(fileOf(slug), (await read(slug)).replace('type: note', "type: note\ndelimiter-prefix: '@{'"));

      await put(slug, {}, 'Edited').expect(200);
    });

    it('are accepted on a snapshot created through the API', async () => {
      await create('snapshot', { 'snapshot-of': 'x', ...CUSTOM });
    });
  });

  describe('on a snapshot', () => {
    it('are those the template had when it was taken', async () => {
      const slug = await create('template', CUSTOM);

      const taken = await snapshot(slug);
      await put(slug, CLEARED).expect(200);

      expect(await written(taken.slug)).toEqual(['@{', '}']);
    });

    it.each([
      ['changes', { 'delimiter-prefix': '<<', 'delimiter-suffix': '>>' }],
      ['removes', CLEARED],
    ])('are frozen against an update that %s them', async (_, fields) => {
      const taken = await snapshot(await create('template', CUSTOM));
      const before = await read(taken.slug);

      await put(taken.slug, fields, taken.body).expect(400);

      expect(await read(taken.slug)).toBe(before);
    });

    it('cannot be added to one taken without them', async () => {
      const taken = await snapshot(await create('template'));

      await put(taken.slug, CUSTOM, taken.body).expect(400);
    });

    it('may be sent back unchanged', async () => {
      const taken = await snapshot(await create('template', CUSTOM));

      await put(taken.slug, CUSTOM, taken.body).expect(200);
    });
  });

  describe('restoring a snapshot', () => {
    it('brings its delimiters back, so that its placeholders work again', async () => {
      const slug = await create('template', CUSTOM);
      const taken = await snapshot(slug);
      await put(slug, CLEARED, 'Deploy {{svc}}').expect(200);

      await restore(taken.slug);

      const live = await get(slug);
      expect(await written(slug)).toEqual(['@{', '}']);
      expect(renderPlaceholders(live.body, new Map([['svc', 'api']]), delimitersOf(live.frontmatter))).toBe(
        'Deploy api with {{helm}}',
      );
      await put(taken.slug, {}, `${taken.body}\n\nWhy this mattered.`).expect(200);
    });

    it('clears the live delimiters when it had none, and backs them up', async () => {
      const slug = await create('template');
      const taken = await snapshot(slug);
      await put(slug, CUSTOM).expect(200);

      await restore(taken.slug);

      expect(await read(slug)).not.toContain('delimiter-');
      const snapshots = (await http().get(`/api/entries/${slug}/snapshots`).expect(200)).body;
      const backup = snapshots.find((s: { title: string }) => s.title.startsWith('Pre-restore backup'));
      expect(await written(backup.slug)).toEqual(['@{', '}']);
    });

    it('gives none to an artifact that is no longer a template', async () => {
      const slug = await create('template', CUSTOM);
      const taken = await snapshot(slug);
      await put(slug, { type: 'note', ...CLEARED }).expect(200);

      await restore(taken.slug);

      expect(await written(slug)).toEqual(['', '']);
    });
  });
});
