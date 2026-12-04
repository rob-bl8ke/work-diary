import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import supertest from 'supertest';
import * as os from 'os';
import * as fs from 'fs/promises';
import * as path from 'path';
import type { EntryResponseDto, EntrySummaryDto, FacetsDto, SearchResponseDto } from '@work-diary/shared';
import { AppModule } from '../app.module';
import { configureApp } from '../configure-app';

describe('Archiving (HTTP)', () => {
  let contentRoot: string;
  let app: INestApplication;

  const ADR = '2026-10-03T1100-decided';
  const OTHER = '2026-10-04T1100-other';

  beforeEach(async () => {
    contentRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'work-diary-archive-'));
    process.env.WORK_DIARY_ROOT = contentRoot;
  });

  afterEach(async () => {
    await app?.close();
    await fs.rm(contentRoot, { recursive: true, force: true });
    delete process.env.WORK_DIARY_ROOT;
  });

  const fileOf = (slug: string) => path.join(contentRoot, slug.slice(0, 4), slug.slice(5, 7), `${slug}.md`);
  const read = (slug: string) => fs.readFile(fileOf(slug), 'utf-8');

  async function writeRaw(slug: string, raw: string): Promise<void> {
    await fs.mkdir(path.dirname(fileOf(slug)), { recursive: true });
    await fs.writeFile(fileOf(slug), raw);
  }

  async function startApp(): Promise<void> {
    const moduleFixture = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = configureApp(moduleFixture.createNestApplication());
    await app.init();
  }

  const http = () => supertest(app.getHttpServer());
  const archive = (slug: string) => http().post(`/api/entries/${slug}/archive`);
  const unarchive = (slug: string) => http().post(`/api/entries/${slug}/unarchive`);

  const BODY = ['', '# Heading', '', 'Body   with  odd spacing', '', '    indented code', '', ''];

  const raw = (extra: string[] = [], type = 'adr', slug = ADR) =>
    [
      '---',
      `id: ${slug}`,
      "date: '2026-10-03T11:00'",
      `type: ${type}`,
      'title: "Decided"  # why this is quoted',
      'status: accepted',
      'tags: [kafka]',
      ...extra,
      "author: ''",
      '---',
      ...BODY,
    ].join('\n');

  /** The same file with `archived: true` as its last field. */
  const rawArchived = () => raw().replace("author: ''\n", "author: ''\narchived: true\n");

  it('archives an artifact, adding only the archived field to its file', async () => {
    await writeRaw(ADR, raw());
    await startApp();

    const res = await archive(ADR).expect(200);

    expect(res.body.archived).toBe(true);
    expect(res.body.frontmatter).toMatchObject({ archived: true, status: 'accepted' });
    expect(await read(ADR)).toBe(rawArchived());
  });

  it('unarchives by removing the field, leaving the file as it was', async () => {
    await writeRaw(ADR, raw());
    await startApp();
    await archive(ADR).expect(200);

    const res = await unarchive(ADR).expect(200);

    expect(res.body.archived).toBe(false);
    expect(res.body.frontmatter).not.toHaveProperty('archived');
    expect(res.body.frontmatter.status).toBe('accepted');
    expect(await read(ADR)).toBe(raw());
  });

  it('changes nothing when asked for the state the artifact is already in', async () => {
    const written = raw(['archived: true  # done with']);
    await writeRaw(ADR, written);
    await writeRaw(OTHER, raw([], 'note', OTHER));
    await startApp();

    expect((await archive(ADR).expect(200)).body.archived).toBe(true);
    expect((await unarchive(OTHER).expect(200)).body.archived).toBe(false);

    expect(await read(ADR)).toBe(written);
    expect(await read(OTHER)).toBe(raw([], 'note', OTHER));
  });

  it('replaces a hand-written archived field rather than adding a second', async () => {
    await writeRaw(ADR, raw(['archived: false']));
    await startApp();

    await archive(ADR).expect(200);

    expect(await read(ADR)).toBe(raw(['archived: true']));
  });

  it('writes the whole frontmatter again where the field cannot be edited in place', async () => {
    await writeRaw(ADR, raw(['"archived": false']));
    await startApp();

    await archive(ADR).expect(200);

    const res = await http().get(`/api/entries/${ADR}`).expect(200);
    expect(res.body.frontmatter).toMatchObject({ archived: true, status: 'accepted', title: 'Decided', tags: ['kafka'] });
  });

  it.each(['event', 'snapshot'])('refuses to archive or unarchive a %s', async (type) => {
    const written = raw([], type);
    await writeRaw(ADR, written);
    await startApp();

    await archive(ADR).expect(400);
    await unarchive(ADR).expect(400);

    expect(await read(ADR)).toBe(written);
  });

  it.each(['event', 'snapshot'])('does not count a %s as archived, whatever its file says', async (type) => {
    await writeRaw(ADR, raw(['archived: true'], type));
    await startApp();

    expect((await http().get(`/api/entries/${ADR}`).expect(200)).body.archived).toBe(false);
  });

  it('answers 404 for an entry that does not exist', async () => {
    await startApp();

    await archive(ADR).expect(404);
    await unarchive(ADR).expect(404);
  });

  it('leaves the snapshots as they are, and takes new ones unarchived', async () => {
    await writeRaw(ADR, raw());
    await startApp();
    const before: EntryResponseDto = (await http().post(`/api/entries/${ADR}/snapshots`).send({ title: 'v1' }).expect(201)).body;
    const frozen = await read(before.slug);

    await archive(ADR).expect(200);

    expect(await read(before.slug)).toBe(frozen);
    const after: EntryResponseDto = (await http().post(`/api/entries/${ADR}/snapshots`).send({ title: 'v2' }).expect(201)).body;
    expect(after.archived).toBe(false);
    expect(after.frontmatter).not.toHaveProperty('archived');
    expect((await http().get(`/api/entries/${ADR}/snapshots`).expect(200)).body).toHaveLength(2);
  });

  describe('what lists an archived artifact', () => {
    const slugs = (items: EntrySummaryDto[]) => items.map((item) => item.slug);
    const list = async (query = ''): Promise<EntrySummaryDto[]> => (await http().get(`/api/entries${query}`).expect(200)).body;
    const search = async (query: string): Promise<SearchResponseDto> => (await http().get(`/api/search?${query}`).expect(200)).body;

    beforeEach(async () => {
      await writeRaw(ADR, raw());
      await writeRaw(OTHER, raw([], 'note', OTHER).replace('tags: [kafka]', 'tags: [ops]'));
      await startApp();
      await archive(ADR).expect(200);
    });

    it('leaves it out of the list unless asked to include it', async () => {
      expect(slugs(await list())).toEqual([OTHER]);

      const all = await list('?archived=include');
      expect(all.map((item) => [item.slug, item.archived])).toEqual([
        [OTHER, false],
        [ADR, true],
      ]);
    });

    it.each(['q=decided', 'type=adr&type=note'])('leaves it out of a search (%s) unless asked to include it', async (query) => {
      const without = await search(query);
      expect(slugs(without.items)).toEqual([OTHER]);
      expect(without.total).toBe(1);

      const all = await search(`${query}&archived=include`);
      expect(slugs(all.items).sort()).toEqual([ADR, OTHER]);
      expect(all.items.find((item) => item.slug === ADR)!.archived).toBe(true);
      expect(all.total).toBe(2);
    });

    it('does not take asking for archived artifacts as something to search for', async () => {
      expect(await search('archived=include')).toEqual({ items: [], total: 0 });
    });

    it('leaves it out of the link picker search for artifacts', async () => {
      expect(slugs((await search('q=decided&only=artifacts')).items)).toEqual([OTHER]);
    });

    it('never counts its tags or type', async () => {
      const facets: FacetsDto = (await http().get('/api/facets?archived=include').expect(200)).body;

      expect(facets).toEqual({ tags: [{ value: 'ops', count: 1 }], types: [{ value: 'note', count: 1 }] });
    });

    it('still opens it, and lists it once unarchived', async () => {
      expect((await http().get(`/api/entries/${ADR}`).expect(200)).body.archived).toBe(true);

      await unarchive(ADR).expect(200);

      expect(slugs(await list())).toEqual([OTHER, ADR]);
    });
  });

  describe('while an artifact is archived', () => {
    const EVENT = '2026-10-01T0900-saw-it';
    const ANOTHER = '2026-10-01T1000-saw-more';
    const written = () => raw(['source-events:', `  - ${EVENT}`]);

    const writes: [string, () => supertest.Test][] = [
      ['saving the body', () => http().put(`/api/entries/${ADR}`).send({ frontmatter: {}, body: 'Changed.' })],
      ['changing the tags', () => http().put(`/api/entries/${ADR}/tags`).send({ tags: ['ops'] })],
      ['adding a source event', () => http().post(`/api/entries/${ADR}/source-events`).send({ slug: ANOTHER })],
      ['removing a source event', () => http().delete(`/api/entries/${ADR}/source-events/${EVENT}`)],
    ];

    beforeEach(async () => {
      await writeRaw(EVENT, raw([], 'event', EVENT));
      await writeRaw(ANOTHER, raw([], 'event', ANOTHER));
      await writeRaw(ADR, written());
      await startApp();
    });

    it.each(writes)('answers 409 to %s, leaving the file as it is', async (_name, write) => {
      await archive(ADR).expect(200);
      const frozen = await read(ADR);

      await write().expect(409);

      expect(await read(ADR)).toBe(frozen);
    });

    it.each(writes)('allows %s again once unarchived', async (_name, write) => {
      await archive(ADR).expect(200);
      await unarchive(ADR).expect(200);

      const res = await write();

      expect(res.status).toBeLessThan(300);
      expect(await read(ADR)).not.toBe(written());
    });

    const noChanges: typeof writes = [
      ['changing the tags to those it has', () => http().put(`/api/entries/${ADR}/tags`).send({ tags: ['kafka'] })],
      ['citing an event it cites', () => http().post(`/api/entries/${ADR}/source-events`).send({ slug: EVENT })],
      ['unarchiving by saving', () => http().put(`/api/entries/${ADR}`).send({ frontmatter: { archived: false }, body: 'Changed.' })],
    ];

    it.each(noChanges)('answers 409 even to %s', async (_name, write) => {
      await archive(ADR).expect(200);

      await write().expect(409);
    });

    it('refuses to restore a snapshot into it, taking no backup', async () => {
      const snapshot: EntryResponseDto = (await http().post(`/api/entries/${ADR}/snapshots`).send({ title: 'v1' }).expect(201)).body;
      await archive(ADR).expect(200);
      const frozen = await read(ADR);

      await http().post(`/api/entries/${snapshot.slug}/restore`).expect(409);

      expect(await read(ADR)).toBe(frozen);
      expect((await http().get(`/api/entries/${ADR}/snapshots`).expect(200)).body).toHaveLength(1);
    });
  });

  it('still shows an archived artifact among the references to an entry', async () => {
    const EVENT = '2026-10-01T0900-saw-it';
    await writeRaw(EVENT, raw([], 'event', EVENT));
    await writeRaw(ADR, raw(['source-events:', `  - ${EVENT}`]));
    await startApp();
    await archive(ADR).expect(200);

    const res = await http().get(`/api/entries/${EVENT}/links`).expect(200);

    expect(res.body.referencedIn).toMatchObject([{ slug: ADR, archived: true, cites: true }]);
  });
});
