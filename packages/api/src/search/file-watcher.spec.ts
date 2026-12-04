import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import supertest from 'supertest';
import Database from 'better-sqlite3';
import * as os from 'os';
import * as fs from 'fs/promises';
import * as path from 'path';
import { AppModule } from '../app.module';
import { configureApp } from '../configure-app';

const WITHIN_A_SECOND = 1000;

describe('File watcher live sync (HTTP)', () => {
  let contentRoot: string;
  let outside: string;
  let app: INestApplication;

  beforeEach(async () => {
    contentRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'work-diary-watch-'));
    outside = await fs.mkdtemp(path.join(os.tmpdir(), 'work-diary-outside-'));
    process.env.WORK_DIARY_ROOT = contentRoot;
    const moduleFixture = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = configureApp(moduleFixture.createNestApplication());
    await app.init();
  });

  afterEach(async () => {
    await app.close();
    await fs.rm(contentRoot, { recursive: true, force: true });
    await fs.rm(outside, { recursive: true, force: true });
    delete process.env.WORK_DIARY_ROOT;
  });

  function markdown(slug: string, body: string, extra: string[] = []): string {
    return ['---', `id: ${slug}`, "date: '2026-10-02'", 'type: note', `title: ${slug}`, ...extra, '---', '', body, ''].join('\n');
  }

  async function write(file: string, content: string): Promise<void> {
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, content, 'utf-8');
  }

  const entryFile = (slug: string) => path.join(contentRoot, '2026', '10', `${slug}.md`);

  async function searchSlugs(q: string): Promise<string[]> {
    const res = await supertest(app.getHttpServer()).get('/api/search').query({ q }).expect(200);
    return res.body.items.map((r: { slug: string }) => r.slug);
  }

  async function listSlugs(): Promise<string[]> {
    const res = await supertest(app.getHttpServer()).get('/api/entries').expect(200);
    return res.body.map((r: { slug: string }) => r.slug);
  }

  /** Only links of this spec's entries: first-run seeding adds some of its own. */
  function readLinks(): { artifact_slug: string; event_slug: string }[] {
    const db = new Database(path.join(contentRoot, '.work-diary', 'index.db'), { readonly: true });
    try {
      return db
        .prepare(
          `SELECT source_slug AS artifact_slug, target_slug AS event_slug FROM refs
           WHERE kind = 'source-event' AND source_slug LIKE '2026-10-02T0900-%'
           ORDER BY artifact_slug, event_slug`,
        )
        .all() as { artifact_slug: string; event_slug: string }[];
    } finally {
      db.close();
    }
  }

  /** Polls until `check` passes, failing if it has not within `ms`. */
  async function eventually(check: () => Promise<void> | void, ms = WITHIN_A_SECOND): Promise<void> {
    const deadline = Date.now() + ms;
    for (;;) {
      try {
        await check();
        return;
      } catch (err) {
        if (Date.now() > deadline) throw err;
        await new Promise((r) => setTimeout(r, 25));
      }
    }
  }

  it('indexes a .md file created outside the app within a second', async () => {
    await write(entryFile('2026-10-02T0900-created'), markdown('2026-10-02T0900-created', 'zebrafish'));

    await eventually(async () => {
      expect(await searchSlugs('zebrafish')).toEqual(['2026-10-02T0900-created']);
    });
  });

  it('updates indexed content when a file is edited outside the app', async () => {
    const slug = '2026-10-02T0900-edited';
    await write(entryFile(slug), markdown(slug, 'oldword'));
    await eventually(async () => expect(await searchSlugs('oldword')).toEqual([slug]));

    await write(entryFile(slug), markdown(slug, 'newword'));

    await eventually(async () => {
      expect(await searchSlugs('newword')).toEqual([slug]);
      expect(await searchSlugs('oldword')).toEqual([]);
    });
  });

  it('indexes the last of two edits made in quick succession', async () => {
    const slug = '2026-10-02T0900-twice';
    await write(entryFile(slug), markdown(slug, 'firstword'));
    await eventually(async () => expect(await searchSlugs('firstword')).toEqual([slug]));

    // The second edit follows as soon as the first is indexed, while the watcher is still
    // swallowing repeat events for the file.
    await write(entryFile(slug), markdown(slug, 'secondword'));
    await eventually(async () => expect(await searchSlugs('secondword')).toEqual([slug]));
    await write(entryFile(slug), markdown(slug, 'thirdword'));

    await eventually(async () => expect(await searchSlugs('thirdword')).toEqual([slug]));
  });

  it('removes a file deleted outside the app from the list and search', async () => {
    const slug = '2026-10-02T0900-doomed';
    await write(entryFile(slug), markdown(slug, 'ephemeral'));
    await eventually(async () => expect(await listSlugs()).toContain(slug));

    await fs.rm(entryFile(slug));

    await eventually(async () => {
      expect(await listSlugs()).not.toContain('2026-10-02T0900-doomed');
      expect(await searchSlugs('ephemeral')).toEqual([]);
    });
  });

  it('updates the indexed references when source-events change outside the app', async () => {
    const slug = '2026-10-02T0900-plan';
    await write(entryFile(slug), markdown(slug, 'plan', ['source-events: [ev-a]']));
    await eventually(() => expect(readLinks()).toEqual([{ artifact_slug: slug, event_slug: 'ev-a' }]));

    await write(entryFile(slug), markdown(slug, 'plan', ['source-events: [ev-b, ev-c]']));

    await eventually(() =>
      expect(readLinks()).toEqual([
        { artifact_slug: slug, event_slug: 'ev-b' },
        { artifact_slug: slug, event_slug: 'ev-c' },
      ]),
    );
  });

  it('ignores non-.md files and files outside the content root', async () => {
    await write(path.join(contentRoot, '2026', '10', 'notes.txt'), markdown('txt-entry', 'sentinelword'));
    await write(path.join(outside, 'elsewhere.md'), markdown('outside-entry', 'sentinelword'));
    // A sentinel proves the watcher has caught up before asserting the absences.
    await write(entryFile('2026-10-02T0900-sentinel'), markdown('2026-10-02T0900-sentinel', 'sentinelword'));

    await eventually(async () => expect(await listSlugs()).toContain('2026-10-02T0900-sentinel'));
    expect(await searchSlugs('sentinelword')).toEqual(['2026-10-02T0900-sentinel']);
    expect(await listSlugs()).not.toContain('txt-entry');
    expect(await listSlugs()).not.toContain('outside-entry');
  });
});
