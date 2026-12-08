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
  const OLD_NOTE = '2026-10-02T1000-old-decision';
  const NEW_NOTE = '2026-10-03T1100-new-decision';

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

  it('records nothing for `related-adrs` or `superseded-by`, which are no longer references', async () => {
    await writeEntry(OLD_NOTE, ['type: note', `related-adrs: [${NEW_NOTE}]`, `superseded-by: ${NEW_NOTE}`]);
    await startApp();

    expect(referencesFrom(OLD_NOTE)).toEqual([]);
  });

  it('records each source event', async () => {
    await writeEntry(OLD_NOTE, ['type: note', `source-events: [${EVENT}, ${NEW_NOTE}]`]);
    await startApp();

    expect(referencesFrom(OLD_NOTE)).toEqual([
      { kind: 'source-event', target: EVENT },
      { kind: 'source-event', target: NEW_NOTE },
    ]);
  });

  it('records the source events of an event apart from citations', async () => {
    await writeEntry(EVENT, ['type: event', `source-events: [${EVENT}]`]);
    await startApp();

    expect(referencesFrom(EVENT)).toEqual([{ kind: 'source-event-of-event', target: EVENT }]);
  });

  it('records no frontmatter references for a snapshot, a frozen copy', async () => {
    const snapshot = '2026-10-05T1300-frozen';
    await writeEntry(snapshot, ['type: snapshot', `snapshot-of: ${OLD_NOTE}`, `source-events: [${EVENT}]`]);
    await startApp();

    expect(referencesFrom(snapshot)).toEqual([]);
  });

  it("keeps an event's `source-events` out of both traceability views", async () => {
    await writeEntry(OLD_NOTE, ['type: note']);
    await writeEntry(EVENT, ['type: event', `source-events: [${OLD_NOTE}]`]);
    await startApp();

    expect((await linksOf(EVENT)).sourceEvents).toEqual([]);
    expect((await linksOf(OLD_NOTE)).referencedIn).toEqual([]);
  });

  it('follows edits made outside the app, and removals', async () => {
    await writeEntry(OLD_NOTE, ['type: note', `source-events: [${EVENT}]`]);
    await startApp();

    await writeEntry(OLD_NOTE, ['type: note', `source-events: [${NEW_NOTE}]`]);
    await eventually(() =>
      expect(referencesFrom(OLD_NOTE)).toEqual([{ kind: 'source-event', target: NEW_NOTE }]),
    );

    await writeEntry(OLD_NOTE, ['type: note']);
    await eventually(() => expect(referencesFrom(OLD_NOTE)).toEqual([]));
  });

  it('forgets the references of a deleted file', async () => {
    await writeEntry(OLD_NOTE, ['type: note', `source-events: [${EVENT}]`]);
    await startApp();

    await fs.rm(fileOf(OLD_NOTE));

    await eventually(() => expect(referencesFrom(OLD_NOTE)).toEqual([]));
  });
});
