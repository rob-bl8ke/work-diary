import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import supertest from 'supertest';
import * as os from 'os';
import * as fs from 'fs/promises';
import * as path from 'path';
import type { EntrySummaryDto, FacetsDto, SearchResponseDto } from '@work-diary/shared';
import { AppModule } from '../app.module';
import { configureApp } from '../configure-app';

describe('Starters (HTTP)', () => {
  let contentRoot: string;
  let app: INestApplication;

  const STARTER = '2026-10-03T1100-incident-review';

  beforeEach(async () => {
    contentRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'work-diary-starters-'));
    process.env.WORK_DIARY_ROOT = contentRoot;
    const moduleFixture = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = configureApp(moduleFixture.createNestApplication());
    await app.init();
  });

  afterEach(async () => {
    await app.close();
    await fs.rm(contentRoot, { recursive: true, force: true });
    delete process.env.WORK_DIARY_ROOT;
  });

  const http = () => supertest(app.getHttpServer());
  const fileOf = (slug: string) => path.join(contentRoot, slug.slice(0, 4), slug.slice(5, 7), `${slug}.md`);
  const read = (slug: string) => fs.readFile(fileOf(slug), 'utf-8');

  async function create(dto: Record<string, unknown>) {
    const res = await http().post('/api/entries').send(dto).expect(201);
    return res.body;
  }

  const BODY = '## What happened\n\nWho was told: {{name}}';
  const GUIDANCE = 'This is an incident review. Keep it blameless.';

  /** A starter with guidance, which the app cannot yet set, so it is written by hand. */
  async function writeStarter(extra: string[] = [], slug = STARTER): Promise<string> {
    await fs.mkdir(path.dirname(fileOf(slug)), { recursive: true });
    await fs.writeFile(
      fileOf(slug),
      [
        '---',
        `id: ${slug}`,
        "date: '2026-10-03T11:00'",
        'type: starter',
        'title: Incident review',
        'tags: [incident, Ops]',
        `enhance-instruction: ${GUIDANCE}`,
        'status: draft',
        'source-events: [2025-01-01T0800-outage]',
        'review-board: platform guild',
        'author: sam',
        ...extra,
        '---',
        BODY,
        '',
      ].join('\n'),
      'utf-8',
    );
    return slug;
  }

  it('creates a starter like any other artifact, braces being plain text', async () => {
    const starter = await create({ type: 'starter', title: 'Incident review', tags: ['incident'], body: BODY });

    expect(starter.frontmatter).toMatchObject({ type: 'starter', title: 'Incident review', tags: ['incident'] });
    expect(starter.body).toBe(BODY);
  });

  describe('a note created from a starter', () => {
    it("has the starter's body, tags and guidance under its own title, and nothing else of its", async () => {
      await writeStarter();

      const note = await create({ type: 'note', title: 'Queue outage', starter: STARTER });

      expect(note.body).toBe(BODY);
      expect(note.frontmatter).toEqual({
        id: note.slug,
        date: expect.any(String),
        type: 'note',
        title: 'Queue outage',
        tags: ['incident', 'Ops'],
        author: '',
        'enhance-instruction': GUIDANCE,
      });
      const reopened = await http().get(`/api/entries/${note.slug}`).expect(200);
      expect(reopened.body).toEqual(note);
    });

    it("merges the request's tags with the starter's", async () => {
      await writeStarter();

      const note = await create({
        type: 'note',
        title: 'Queue outage',
        starter: STARTER,
        tags: ['ops', 'Kafka Queue', 'incident'],
      });

      expect(note.frontmatter.tags).toEqual(['incident', 'Ops', 'kafka-queue']);
    });

    it('gets no guidance from a starter that has none', async () => {
      const starter = await create({ type: 'starter', title: 'Bare' });

      const note = await create({ type: 'note', title: 'From bare', starter: starter.slug });

      expect(note.frontmatter).not.toHaveProperty('enhance-instruction');
      expect(note.frontmatter.tags).toEqual([]);
      expect(note.body).toBe('');
    });

    it.each(['My own words', ''])('keeps a body sent with the request: "%s"', async (body) => {
      await writeStarter();

      const note = await create({ type: 'note', title: 'Queue outage', starter: STARTER, body });

      expect(note.body).toBe(body);
      expect(note.frontmatter['enhance-instruction']).toBe(GUIDANCE);
    });

    it('is a one-time copy: changing either afterwards leaves the other alone', async () => {
      await writeStarter();
      const note = await create({ type: 'note', title: 'Queue outage', starter: STARTER });
      expect(await read(note.slug)).not.toContain(STARTER);
      const starterBefore = await read(STARTER);

      await http().put(`/api/entries/${note.slug}`).send({ frontmatter: {}, body: 'Filled in' }).expect(200);
      expect(await read(STARTER)).toBe(starterBefore);

      await http().put(`/api/entries/${STARTER}`).send({ frontmatter: {}, body: 'New outline' }).expect(200);
      const unchanged = await http().get(`/api/entries/${note.slug}`).expect(200);
      expect(unchanged.body.body).toBe('Filled in');
    });
  });

  describe('a refused creation', () => {
    const entryCount = async () =>
      (await fs.readdir(contentRoot, { recursive: true })).filter((file) => file.endsWith('.md')).length;

    async function expectRefused(dto: Record<string, unknown>, status: number) {
      const before = await entryCount();
      const res = await http().post('/api/entries').send({ title: 'Refused', ...dto }).expect(status);
      expect(await entryCount()).toBe(before);
      return res.body.message as string;
    }

    it.each(['event', 'starter', 'template', 'runbook'])('refuses a starter for type %s with 400', async (type) => {
      await writeStarter();

      expect(await expectRefused({ type, starter: STARTER }, 400)).toContain('Only a note');
    });

    it('refuses a slug that is not a starter with 400', async () => {
      const other = await create({ type: 'note', title: 'Not a starter' });

      expect(await expectRefused({ type: 'note', starter: other.slug }, 400)).toContain('is not a starter');
    });

    it('refuses an archived starter with 400', async () => {
      await writeStarter();
      await http().post(`/api/entries/${STARTER}/archive`).expect(200);

      expect(await expectRefused({ type: 'note', starter: STARTER }, 400)).toContain('archived');
    });

    it.each(['2026-01-01T0000-gone', '', '..'])('refuses a slug that no file has with 404: "%s"', async (starter) => {
      await expectRefused({ type: 'note', starter }, 404);
    });

    it.each([42, ['a'], null])('refuses a starter that is not a slug with 400: %j', async (starter) => {
      await expectRefused({ type: 'note', starter }, 400);
    });
  });

  it('is listed, searched, filtered, snapshotted, archived and deleted as other artifacts are', async () => {
    const { slug } = await create({ type: 'starter', title: 'Retro outline', body: 'Pelican section' });

    const listed = (await http().get('/api/entries').expect(200)).body as EntrySummaryDto[];
    expect(listed.map((e) => e.slug)).toContain(slug);

    const found = (await http().get('/api/search?q=pelican&type=starter').expect(200)).body as SearchResponseDto;
    expect(found.items.map((e) => e.slug)).toEqual([slug]);

    const facets = (await http().get('/api/facets').expect(200)).body as FacetsDto;
    // This one, and the two a new diary is seeded with.
    expect(facets.types).toContainEqual({ value: 'starter', count: 3 });

    await http().post(`/api/entries/${slug}/snapshots`).send({ title: 'First cut' }).expect(201);

    await http().post(`/api/entries/${slug}/archive`).expect(200);
    const unarchived = (await http().get('/api/search?type=starter').expect(200)).body as SearchResponseDto;
    expect(unarchived.items.map((e) => e.slug)).not.toContain(slug);

    await http().delete(`/api/entries/${slug}`).expect(204);
    await http().get(`/api/entries/${slug}`).expect(404);
  });
});
