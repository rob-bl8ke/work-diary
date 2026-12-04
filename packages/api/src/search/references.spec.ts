import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import supertest from 'supertest';
import Database from 'better-sqlite3';
import * as os from 'os';
import * as fs from 'fs/promises';
import * as path from 'path';
import type { EntryLinksDto } from '@work-diary/shared';
import { AppModule } from '../app.module';
import { configureApp } from '../configure-app';

const WITHIN_A_SECOND = 1000;

describe('Indexing references between entries', () => {
  let contentRoot: string;
  let app: INestApplication;

  const EVENT = '2026-10-01T0900-first-event';
  const OLD_ADR = '2026-10-02T1000-old-decision';
  const NEW_ADR = '2026-10-03T1100-new-decision';
  const OTHER_ADR = '2026-10-04T1200-other-decision';

  beforeEach(async () => {
    contentRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'work-diary-refs-'));
    process.env.WORK_DIARY_ROOT = contentRoot;
  });

  afterEach(async () => {
    await app?.close();
    await fs.rm(contentRoot, { recursive: true, force: true });
    delete process.env.WORK_DIARY_ROOT;
  });

  const fileOf = (slug: string) => path.join(contentRoot, slug.slice(0, 4), slug.slice(5, 7), `${slug}.md`);

  async function writeEntry(slug: string, frontmatter: string[]): Promise<void> {
    await fs.mkdir(path.dirname(fileOf(slug)), { recursive: true });
    await fs.writeFile(fileOf(slug), ['---', `id: ${slug}`, ...frontmatter, '---', '', 'body', ''].join('\n'));
  }

  async function startApp(): Promise<void> {
    const moduleFixture = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = configureApp(moduleFixture.createNestApplication());
    await app.init();
  }

  /** The indexed references made by the entry with this slug. */
  function referencesFrom(slug: string): { kind: string; target: string }[] {
    const db = new Database(path.join(contentRoot, '.work-diary', 'index.db'), { readonly: true });
    try {
      return db
        .prepare(
          'SELECT kind, target_slug AS target FROM refs WHERE source_slug = ? ORDER BY kind, target_slug',
        )
        .all(slug) as { kind: string; target: string }[];
    } finally {
      db.close();
    }
  }

  async function linksOf(slug: string): Promise<EntryLinksDto> {
    const res = await supertest(app.getHttpServer()).get(`/api/entries/${slug}/links`).expect(200);
    return res.body as EntryLinksDto;
  }

  /** Polls until `check` passes, failing if it has not within a second. */
  async function eventually(check: () => void): Promise<void> {
    const deadline = Date.now() + WITHIN_A_SECOND;
    for (;;) {
      try {
        check();
        return;
      } catch (err) {
        if (Date.now() > deadline) throw err;
        await new Promise((r) => setTimeout(r, 25));
      }
    }
  }

  it('records each related ADR', async () => {
    await writeEntry(NEW_ADR, ['type: adr', `related-adrs: [${OLD_ADR}, ${OTHER_ADR}]`]);
    await startApp();

    expect(referencesFrom(NEW_ADR)).toEqual([
      { kind: 'related-adr', target: OLD_ADR },
      { kind: 'related-adr', target: OTHER_ADR },
    ]);
  });

  it('records what an entry is superseded by', async () => {
    await writeEntry(OLD_ADR, ['type: adr', `superseded-by: ${NEW_ADR}`]);
    await startApp();

    expect(referencesFrom(OLD_ADR)).toEqual([{ kind: 'superseded-by', target: NEW_ADR }]);
  });

  it('records nothing for the empty fields a new ADR starts with', async () => {
    await writeEntry(OLD_ADR, ['type: adr', "superseded-by: ''", 'related-adrs: []']);
    await startApp();

    expect(referencesFrom(OLD_ADR)).toEqual([]);
  });

  it('tells apart the kinds of reference to the same entry', async () => {
    await writeEntry(EVENT, ['type: event']);
    await writeEntry(OLD_ADR, [
      'type: adr',
      `source-events: [${EVENT}]`,
      `related-adrs: [${NEW_ADR}]`,
      `superseded-by: ${NEW_ADR}`,
    ]);
    await startApp();

    expect(referencesFrom(OLD_ADR)).toEqual([
      { kind: 'related-adr', target: NEW_ADR },
      { kind: 'source-event', target: EVENT },
      { kind: 'superseded-by', target: NEW_ADR },
    ]);
  });

  it('records the source events of an event apart from citations', async () => {
    await writeEntry(EVENT, [
      'type: event',
      `source-events: [${EVENT}]`,
      `related-adrs: [${OLD_ADR}]`,
      `superseded-by: ${NEW_ADR}`,
    ]);
    await startApp();

    expect(referencesFrom(EVENT)).toEqual([
      { kind: 'related-adr', target: OLD_ADR },
      { kind: 'source-event-of-event', target: EVENT },
      { kind: 'superseded-by', target: NEW_ADR },
    ]);
  });

  it('records no frontmatter references for a snapshot, a frozen copy', async () => {
    const snapshot = '2026-10-05T1300-frozen';
    await writeEntry(snapshot, [
      'type: snapshot',
      `snapshot-of: ${OLD_ADR}`,
      `source-events: [${EVENT}]`,
      `related-adrs: [${NEW_ADR}]`,
      `superseded-by: ${NEW_ADR}`,
    ]);
    await startApp();

    expect(referencesFrom(snapshot)).toEqual([]);
  });

  it("keeps an event's `source-events` out of both traceability views", async () => {
    await writeEntry(OLD_ADR, ['type: adr']);
    await writeEntry(EVENT, ['type: event', `source-events: [${OLD_ADR}]`]);
    await startApp();

    expect((await linksOf(EVENT)).sourceEvents).toEqual([]);
    expect((await linksOf(OLD_ADR)).referencedIn).toEqual([]);
  });

  it('keeps related ADRs and superseded-by out of source events and backlinks', async () => {
    await writeEntry(NEW_ADR, ['type: adr']);
    await writeEntry(OLD_ADR, ['type: adr', `related-adrs: [${NEW_ADR}]`, `superseded-by: ${NEW_ADR}`]);
    await startApp();

    expect((await linksOf(OLD_ADR)).sourceEvents).toEqual([]);
    expect((await linksOf(NEW_ADR)).referencedIn).toEqual([]);
  });

  it('follows edits to either field made outside the app, and their removal', async () => {
    await writeEntry(OLD_ADR, ['type: adr', `related-adrs: [${NEW_ADR}]`, `superseded-by: ${NEW_ADR}`]);
    await startApp();

    await writeEntry(OLD_ADR, ['type: adr', `related-adrs: [${OTHER_ADR}]`, `superseded-by: ${OTHER_ADR}`]);
    await eventually(() =>
      expect(referencesFrom(OLD_ADR)).toEqual([
        { kind: 'related-adr', target: OTHER_ADR },
        { kind: 'superseded-by', target: OTHER_ADR },
      ]),
    );

    await writeEntry(OLD_ADR, ['type: adr']);
    await eventually(() => expect(referencesFrom(OLD_ADR)).toEqual([]));
  });

  it('forgets the references of a deleted file', async () => {
    await writeEntry(OLD_ADR, ['type: adr', `related-adrs: [${NEW_ADR}]`, `superseded-by: ${NEW_ADR}`]);
    await startApp();

    await fs.rm(fileOf(OLD_ADR));

    await eventually(() => expect(referencesFrom(OLD_ADR)).toEqual([]));
  });
});
