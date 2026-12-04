import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import supertest from 'supertest';
import * as os from 'os';
import * as fs from 'fs/promises';
import * as path from 'path';
import { AppModule } from '../app.module';
import { configureApp } from '../configure-app';

// Sixty words is far past any file-name limit; thirteen whole words fit in 80 characters.
const LONG_TITLE = Array(60).fill('alpha').join(' ');
const CUT_TITLE = Array(13).fill('alpha').join('-');
const STAMP = '2026-10-02T1430';

describe('Entry slugs are safe whatever the title (HTTP)', () => {
  let contentRoot: string;
  let app: INestApplication;
  let originalRoot: string | undefined;

  beforeEach(async () => {
    contentRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'work-diary-title-'));
    originalRoot = process.env.WORK_DIARY_ROOT;
    process.env.WORK_DIARY_ROOT = contentRoot;
    const fixture = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = configureApp(fixture.createNestApplication());
    await app.init();
    // Only the clock, so that every entry in a test is made in the same minute.
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 9, 2, 14, 30));
  });

  afterEach(async () => {
    vi.useRealTimers();
    await app?.close();
    if (originalRoot === undefined) delete process.env.WORK_DIARY_ROOT;
    else process.env.WORK_DIARY_ROOT = originalRoot;
    await fs.rm(contentRoot, { recursive: true, force: true });
  });

  const http = () => supertest(app.getHttpServer());
  const create = (title: string, body = '') => http().post('/api/entries').send({ type: 'note', title, body }).expect(201);
  const snapshot = (slug: string, title: string) => http().post(`/api/entries/${slug}/snapshots`).send({ title }).expect(201);
  const read = (slug: string) => http().get(`/api/entries/${slug}`).expect(200);

  describe('duplicate titles in the same minute', () => {
    it('numbers each later entry instead of overwriting the first', async () => {
      const bodies = ['first', 'second', 'third'];
      const slugs: string[] = [];
      for (const body of bodies) slugs.push((await create('Standup', body)).body.slug);

      expect(slugs).toEqual([`${STAMP}-standup`, `${STAMP}-standup-2`, `${STAMP}-standup-3`]);
      for (const [i, body] of bodies.entries()) {
        const entry = await read(slugs[i]);
        expect(entry.body.body).toBe(body);
        expect(entry.body.frontmatter).toMatchObject({ id: slugs[i], title: 'Standup' });
      }
    });

    it('loses neither of two entries created at once', async () => {
      const results = await Promise.all([create('Standup', 'one'), create('Standup', 'two')]);

      const bodies = await Promise.all(results.map(async (r) => (await read(r.body.slug)).body.body));
      expect(bodies).toEqual(['one', 'two']);
      expect(new Set(results.map((r) => r.body.slug)).size).toBe(2);
    });

    it('numbers titles that only differ past the cut, or in what the slug drops', async () => {
      expect((await create(`${LONG_TITLE} one`)).body.slug).toBe(`${STAMP}-${CUT_TITLE}`);
      expect((await create(`${LONG_TITLE} two`)).body.slug).toBe(`${STAMP}-${CUT_TITLE}-2`);
      expect((await create('日本語')).body.slug).toBe(`${STAMP}-untitled`);
      expect((await create('!!!')).body.slug).toBe(`${STAMP}-untitled-2`);
    });

    it('lists both entries', async () => {
      const a = await create('Standup');
      const b = await create('Standup');

      const list = await http().get('/api/entries').expect(200);
      // Alongside the entries a new vault is seeded with.
      expect(list.body.map((e: { slug: string }) => e.slug)).toEqual(expect.arrayContaining([a.body.slug, b.body.slug]));
    });
  });

  describe('titles with no Latin letters or digits', () => {
    it.each(['日本語', '!!!'])('ends the slug in "untitled" for %j, keeping the title', async (title) => {
      const res = await create(title);

      expect(res.body.slug).toBe(`${STAMP}-untitled`);
      expect((await read(res.body.slug)).body.frontmatter.title).toBe(title);
    });

    it('does the same for a snapshot', async () => {
      const note = await create('Short');
      const res = await snapshot(note.body.slug, '日本語');

      expect(res.body.slug).toBe(`${STAMP}-untitled`);
      expect((await read(res.body.slug)).body.frontmatter.title).toBe('日本語');
    });
  });

  describe('long titles', () => {
    it('cuts the title part of the slug at a word boundary, keeping the full title', async () => {
      const res = await create(LONG_TITLE);

      expect(res.body.slug).toBe(`${STAMP}-${CUT_TITLE}`);
      expect((await read(res.body.slug)).body.frontmatter.title).toBe(LONG_TITLE);
    });

    it('keeps a word that ends exactly at the limit', async () => {
      const res = await create(`${'a'.repeat(75)} bcde fgh`);

      expect(res.body.slug).toBe(`${STAMP}-${'a'.repeat(75)}-bcde`);
    });

    it('cuts a single word longer than the limit', async () => {
      const res = await create('a'.repeat(300));

      expect(res.body.slug).toBe(`${STAMP}-${'a'.repeat(80)}`);
    });

    it('cuts snapshot slugs the same way, keeping the full title', async () => {
      const note = await create('Short');
      const res = await snapshot(note.body.slug, LONG_TITLE);

      expect(res.body.slug).toBe(`${STAMP}-${CUT_TITLE}`);
      expect((await read(res.body.slug)).body.frontmatter.title).toBe(LONG_TITLE);
    });
  });
});
