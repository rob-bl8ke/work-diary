import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import supertest from 'supertest';
import * as os from 'os';
import * as fs from 'fs/promises';
import * as path from 'path';
import type { EntryLinksDto } from '@work-diary/shared';
import { AppModule } from '../app.module';

describe('Entry links (HTTP)', () => {
  let contentRoot: string;
  let app: INestApplication;

  beforeEach(async () => {
    contentRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'work-diary-links-'));
    process.env.WORK_DIARY_ROOT = contentRoot;
  });

  afterEach(async () => {
    await app?.close();
    await fs.rm(contentRoot, { recursive: true, force: true });
    delete process.env.WORK_DIARY_ROOT;
  });

  async function writeEntry(slug: string, frontmatter: string[]): Promise<void> {
    const file = path.join(contentRoot, slug.slice(0, 4), slug.slice(5, 7), `${slug}.md`);
    await fs.mkdir(path.dirname(file), { recursive: true });
    const date = `${slug.slice(0, 10)}T${slug.slice(11, 13)}:${slug.slice(13, 15)}`;
    await fs.writeFile(file, ['---', `id: ${slug}`, `date: '${date}'`, ...frontmatter, '---', '', 'body', ''].join('\n'));
  }

  async function startApp(): Promise<void> {
    const moduleFixture = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleFixture.createNestApplication();
    await app.init();
  }

  async function linksOf(slug: string): Promise<EntryLinksDto> {
    const res = await supertest(app.getHttpServer()).get(`/entries/${slug}/links`).expect(200);
    return res.body as EntryLinksDto;
  }

  const EVENT_A = '2026-10-01T0900-first-event';
  const EVENT_B = '2026-10-02T1000-second-event';
  const ADR = '2026-10-03T1100-decided';
  const NOTE = '2026-10-04T1200-a-note';

  it('lists the events an artifact cites, in frontmatter order, with title and date', async () => {
    await writeEntry(EVENT_A, ['type: event', 'title: First event']);
    await writeEntry(EVENT_B, ['type: event', 'title: Second event']);
    await writeEntry(ADR, ['type: adr', 'title: Decided', `source-events: [${EVENT_B}, ${EVENT_A}]`]);
    await startApp();

    const { sourceEvents } = await linksOf(ADR);
    expect(sourceEvents).toEqual([
      { slug: EVENT_B, found: true, title: 'Second event', date: '2026-10-02T10:00' },
      { slug: EVENT_A, found: true, title: 'First event', date: '2026-10-01T09:00' },
    ]);
  });

  it('marks a slug whose file is gone as not found', async () => {
    await writeEntry(EVENT_A, ['type: event', 'title: First event']);
    await writeEntry(ADR, ['type: adr', 'title: Decided', `source-events: [${EVENT_A}, 2026-01-01T0000-deleted]`]);
    await startApp();

    const { sourceEvents } = await linksOf(ADR);
    expect(sourceEvents).toEqual([
      expect.objectContaining({ slug: EVENT_A, found: true }),
      { slug: '2026-01-01T0000-deleted', found: false },
    ]);
  });

  it('lists the artifacts that cite an event', async () => {
    await writeEntry(EVENT_A, ['type: event', 'title: First event']);
    await writeEntry(ADR, ['type: adr', 'title: Decided', `source-events: [${EVENT_A}]`]);
    await writeEntry(NOTE, ['type: note', 'title: A note', `source-events: [${EVENT_A}]`]);
    await writeEntry(EVENT_B, ['type: event', 'title: Second event']);
    await startApp();

    const { referencedIn, sourceEvents } = await linksOf(EVENT_A);
    expect(referencedIn.map((a) => a.slug)).toEqual([NOTE, ADR]);
    expect(referencedIn[0]).toMatchObject({ title: 'A note', type: 'note' });
    expect(sourceEvents).toEqual([]);
  });

  it('lists a cited slug that is not an event, so it can be seen and unlinked', async () => {
    await writeEntry(EVENT_A, ['type: event', 'title: First event']);
    await writeEntry(NOTE, ['type: note', 'title: A note']);
    await writeEntry(ADR, ['type: adr', 'title: Decided', `source-events: [${NOTE}, ${EVENT_A}]`]);
    await startApp();

    const { sourceEvents } = await linksOf(ADR);
    expect(sourceEvents.map((e) => e.slug)).toEqual([NOTE, EVENT_A]);
  });

  it('responds 404 for a slug with no entry', async () => {
    await startApp();
    await supertest(app.getHttpServer()).get('/entries/2026-01-01T0000-nope/links').expect(404);
  });

  it('returns empty lists when there are no links either way', async () => {
    await writeEntry(EVENT_A, ['type: event', 'title: First event']);
    await writeEntry(NOTE, ['type: note', 'title: A note']);
    await startApp();

    expect(await linksOf(EVENT_A)).toEqual({ sourceEvents: [], referencedIn: [], brokenLinks: [] });
    expect(await linksOf(NOTE)).toEqual({ sourceEvents: [], referencedIn: [], brokenLinks: [] });
  });
});
