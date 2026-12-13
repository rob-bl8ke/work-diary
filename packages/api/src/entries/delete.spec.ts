import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import supertest from 'supertest';
import Database from 'better-sqlite3';
import * as os from 'os';
import * as fs from 'fs/promises';
import * as path from 'path';
import { linkPath, type DeleteCheckDto, type EntryLinksDto } from '@work-diary/shared';
import { AppModule } from '../app.module';
import { configureApp } from '../configure-app';

describe('Deleting an entry (HTTP)', () => {
  let contentRoot: string;
  let app: INestApplication;

  const EVENT = '2026-10-01T0900-saw-it';
  const ADR = '2026-10-03T1100-decided';
  const OTHER = '2026-10-04T1200-other';
  const SNAP = '2026-10-05T0900-v1';
  const SNAP_2 = '2026-10-06T0900-v2';
  const OTHER_SNAP = '2026-10-07T0900-others';

  beforeEach(async () => {
    contentRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'work-diary-delete-'));
    process.env.WORK_DIARY_ROOT = contentRoot;
  });

  afterEach(async () => {
    await app?.close();
    await fs.rm(contentRoot, { recursive: true, force: true });
    delete process.env.WORK_DIARY_ROOT;
  });

  const fileOf = (slug: string) => path.join(contentRoot, slug.slice(0, 4), slug.slice(5, 7), `${slug}.md`);
  const exists = (slug: string) =>
    fs.access(fileOf(slug)).then(
      () => true,
      () => false,
    );

  async function writeEntry(slug: string, type: string, extra: string[] = [], body = 'body'): Promise<void> {
    await fs.mkdir(path.dirname(fileOf(slug)), { recursive: true });
    const lines = ['---', `id: ${slug}`, `title: ${slug}`, `type: ${type}`, ...extra, '---', '', body, ''];
    await fs.writeFile(fileOf(slug), lines.join('\n'));
  }

  const snapshotOf = (slug: string, source: string, extra: string[] = [], body = 'body') =>
    writeEntry(slug, 'snapshot', [`snapshot-of: ${source}`, ...extra], body);

  async function startApp(): Promise<void> {
    const moduleFixture = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = configureApp(moduleFixture.createNestApplication());
    await app.init();
  }

  const http = () => supertest(app.getHttpServer());
  const remove = (slug: string) => http().delete(`/api/entries/${slug}`);

  async function check(slug: string): Promise<DeleteCheckDto> {
    return (await http().get(`/api/entries/${slug}/delete-check`).expect(200)).body as DeleteCheckDto;
  }

  const referrersOf = async (slug: string) => (await check(slug)).referrers.map((referrer) => referrer.slug);

  /** How many rows each table of the index holds for the entry with this slug. */
  function indexedRows(slug: string): number[] {
    const db = new Database(path.join(contentRoot, '.work-diary', 'index.db'), { readonly: true });
    try {
      return ['entries WHERE slug', 'refs WHERE source_slug', 'body_links WHERE source_slug'].map(
        (from) => db.prepare(`SELECT COUNT(*) FROM ${from} = ?`).pluck().get(slug) as number,
      );
    } finally {
      db.close();
    }
  }

  const link = (slug: string) => `See [it](${linkPath(slug)}).`;

  /** Each way an entry can refer to ADR, as the file of OTHER. */
  const references: [string, () => Promise<void>][] = [
    ['a source event of an artifact', () => writeEntry(OTHER, 'note', [`source-events: [${ADR}]`])],
    ['a source event of an event', () => writeEntry(OTHER, 'event', [`source-events: [${ADR}]`])],
    ['a body link from an artifact', () => writeEntry(OTHER, 'note', [], link(ADR))],
    ['a body link from an event', () => writeEntry(OTHER, 'event', [], link(ADR))],
    ['an archived artifact', () => writeEntry(OTHER, 'note', ['archived: true'], link(ADR))],
  ];

  describe.each(references)('with %s referring to it', (_name, refer) => {
    beforeEach(async () => {
      await writeEntry(ADR, 'adr');
      await snapshotOf(SNAP, ADR);
      await refer();
      await startApp();
    });

    it('lists the referrer in the delete check', async () => {
      expect(await check(ADR)).toMatchObject({ referrers: [{ slug: OTHER, title: OTHER }], snapshotCount: 1 });
    });

    it('answers 409 with the referrers, deleting nothing', async () => {
      const res = await remove(ADR).expect(409);

      expect(res.body.referrers).toMatchObject([{ slug: OTHER, title: OTHER }]);
      expect(await exists(ADR)).toBe(true);
      expect(await exists(SNAP)).toBe(true);
    });
  });

  it('lists a referrer once, however many ways it refers, newest first', async () => {
    await writeEntry(ADR, 'adr');
    await writeEntry(EVENT, 'event', [], link(ADR));
    await writeEntry(OTHER, 'note', [`source-events: [${ADR}]`], link(ADR));
    await startApp();

    expect(await referrersOf(ADR)).toEqual([OTHER, EVENT]);
  });

  it('is not blocked by the fields of the retired adr and plan types', async () => {
    await writeEntry(ADR, 'note');
    await writeEntry(OTHER, 'adr', [`related-adrs: [${ADR}]`, `superseded-by: ${ADR}`]);
    await startApp();

    expect(await referrersOf(ADR)).toEqual([]);
    await remove(ADR).expect(204);
  });

  it('blocks deleting an event that an artifact cites', async () => {
    await writeEntry(EVENT, 'event');
    await writeEntry(ADR, 'adr', [`source-events: [${EVENT}]`]);
    await startApp();

    await remove(EVENT).expect(409);
    expect(await exists(EVENT)).toBe(true);
  });

  it('is not blocked by what the entry says of itself or what its own snapshots say', async () => {
    await writeEntry(ADR, 'adr', [`source-events: [${ADR}]`], link(ADR));
    await snapshotOf(SNAP, ADR, [`source-events: [${ADR}]`], link(ADR));
    await startApp();

    expect(await check(ADR)).toEqual({ referrers: [], snapshotCount: 1, imageCount: 0 });
    await remove(ADR).expect(204);
  });

  it("is not blocked by a link from another artifact's snapshot, which becomes broken", async () => {
    await writeEntry(ADR, 'adr');
    await writeEntry(OTHER, 'note');
    await snapshotOf(SNAP, OTHER, [`source-events: [${ADR}]`], link(ADR));
    await startApp();

    expect(await referrersOf(ADR)).toEqual([]);
    await remove(ADR).expect(204);

    const links = (await http().get(`/api/entries/${SNAP}/links`).expect(200)).body as EntryLinksDto;
    expect(links.brokenLinks).toEqual([ADR]);
  });

  it('deletes an artifact with all its snapshots, leaving none in the index', async () => {
    await writeEntry(ADR, 'adr', [], link(OTHER));
    await snapshotOf(SNAP, ADR, [], link(OTHER));
    await snapshotOf(SNAP_2, ADR);
    await writeEntry(OTHER, 'note');
    await snapshotOf(OTHER_SNAP, OTHER);
    await startApp();
    expect((await check(ADR)).snapshotCount).toBe(2);

    await remove(ADR).expect(204);

    for (const slug of [ADR, SNAP, SNAP_2]) {
      expect(await exists(slug)).toBe(false);
      expect(indexedRows(slug)).toEqual([0, 0, 0]);
    }
    expect(await exists(OTHER)).toBe(true);
    expect(await exists(OTHER_SNAP)).toBe(true);
  });

  it('deletes a single snapshot, leaving its artifact and the other snapshots', async () => {
    await writeEntry(ADR, 'adr', [], link(OTHER));
    await snapshotOf(SNAP, ADR, [], link(OTHER));
    await snapshotOf(SNAP_2, ADR, [], link(OTHER));
    await writeEntry(OTHER, 'note');
    await startApp();
    expect(await check(SNAP)).toEqual({ referrers: [], snapshotCount: 0, imageCount: 0 });

    await remove(SNAP).expect(204);

    expect(await exists(SNAP)).toBe(false);
    expect(indexedRows(SNAP)).toEqual([0, 0, 0]);
    for (const slug of [ADR, SNAP_2]) {
      expect(await exists(slug)).toBe(true);
      expect(indexedRows(slug)).toEqual([1, 0, 1]);
    }
    const listed = (await http().get(`/api/entries/${ADR}/snapshots`).expect(200)).body as { slug: string }[];
    expect(listed.map((snapshot) => snapshot.slug)).toEqual([SNAP_2]);
  });

  it('keeps a snapshot that a live entry links to', async () => {
    await writeEntry(ADR, 'adr', [], link(SNAP));
    await snapshotOf(SNAP, ADR);
    await startApp();

    const res = await remove(SNAP).expect(409);

    expect(res.body.referrers).toMatchObject([{ slug: ADR }]);
    expect(await exists(SNAP)).toBe(true);
  });

  it('deletes an archived artifact', async () => {
    await writeEntry(ADR, 'adr', ['archived: true']);
    await startApp();

    await remove(ADR).expect(204);

    expect(await exists(ADR)).toBe(false);
  });

  it('refuses once a reference has appeared since the check', async () => {
    await writeEntry(ADR, 'adr');
    await startApp();
    expect(await referrersOf(ADR)).toEqual([]);

    const made = await http()
      .post('/api/entries')
      .send({ type: 'note', title: 'Late', body: link(ADR) })
      .expect(201);

    const res = await remove(ADR).expect(409);
    expect(res.body.referrers).toMatchObject([{ slug: made.body.slug }]);
  });

  it('answers 404 to checking an entry that does not exist', async () => {
    await startApp();

    await http().get(`/api/entries/${ADR}/delete-check`).expect(404);
  });

  it('answers 404 to deleting an entry that does not exist, leaving snapshots that name it', async () => {
    await snapshotOf(SNAP, ADR);
    await startApp();

    await remove(ADR).expect(404);

    expect(await exists(SNAP)).toBe(true);
  });
});
