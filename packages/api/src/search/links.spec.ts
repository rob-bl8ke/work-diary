import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import supertest from 'supertest';
import * as os from 'os';
import * as fs from 'fs/promises';
import * as path from 'path';
import type { EntryLinksDto } from '@work-diary/shared';
import { AppModule } from '../app.module';
import { configureApp } from '../configure-app';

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

  async function writeEntry(slug: string, frontmatter: string[], body = 'body'): Promise<void> {
    const file = path.join(contentRoot, slug.slice(0, 4), slug.slice(5, 7), `${slug}.md`);
    await fs.mkdir(path.dirname(file), { recursive: true });
    const date = `${slug.slice(0, 10)}T${slug.slice(11, 13)}:${slug.slice(13, 15)}`;
    await fs.writeFile(file, ['---', `id: ${slug}`, `date: '${date}'`, ...frontmatter, '---', '', body, ''].join('\n'));
  }

  async function startApp(): Promise<void> {
    const moduleFixture = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = configureApp(moduleFixture.createNestApplication());
    await app.init();
  }

  async function linksOf(slug: string): Promise<EntryLinksDto> {
    const res = await supertest(app.getHttpServer()).get(`/api/entries/${slug}/links`).expect(200);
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

  describe('linking an artifact from the event side', () => {
    const fileOf = (slug: string) => path.join(contentRoot, slug.slice(0, 4), slug.slice(5, 7), `${slug}.md`);
    const cite = (artifact: string, event: string) =>
      supertest(app.getHttpServer()).post(`/api/entries/${artifact}/source-events`).send({ slug: event });

    it('marks which referrers cite the entry and which only link to it from their body', async () => {
      await writeEntry(EVENT_A, ['type: event', 'title: First event']);
      await writeEntry(ADR, ['type: adr', 'title: Decided', `source-events: [${EVENT_A}]`]);
      await writeEntry(NOTE, ['type: note', 'title: A note'], `See [it](../../2026/10/${EVENT_A}.md).`);
      await startApp();

      const { referencedIn } = await linksOf(EVENT_A);
      expect(referencedIn.map((r) => [r.slug, r.cites])).toEqual([
        [NOTE, false],
        [ADR, true],
      ]);
    });

    it('cites and uncites the event in the artifact, never writing the event file', async () => {
      await writeEntry(EVENT_A, ['type: event', 'title: First event']);
      await writeEntry(NOTE, ['type: note', 'title: A note'], `See [it](../../2026/10/${EVENT_A}.md).`);
      await startApp();
      const before = await fs.readFile(fileOf(EVENT_A), 'utf-8');
      const { mtimeMs } = await fs.stat(fileOf(EVENT_A));

      await cite(NOTE, EVENT_A).expect(201);
      expect((await linksOf(EVENT_A)).referencedIn).toEqual([expect.objectContaining({ slug: NOTE, cites: true })]);
      expect((await linksOf(NOTE)).sourceEvents).toEqual([expect.objectContaining({ slug: EVENT_A, found: true })]);

      await supertest(app.getHttpServer()).delete(`/api/entries/${NOTE}/source-events/${EVENT_A}`).expect(200);
      expect((await linksOf(EVENT_A)).referencedIn).toEqual([expect.objectContaining({ slug: NOTE, cites: false })]);
      expect((await linksOf(NOTE)).sourceEvents).toEqual([]);

      expect(await fs.readFile(fileOf(EVENT_A), 'utf-8')).toBe(before);
      expect((await fs.stat(fileOf(EVENT_A))).mtimeMs).toBe(mtimeMs);
    });
  });

  it('responds 404 for a slug with no entry', async () => {
    await startApp();
    await supertest(app.getHttpServer()).get('/api/entries/2026-01-01T0000-nope/links').expect(404);
  });

  it('returns empty lists when there are no links either way', async () => {
    await writeEntry(EVENT_A, ['type: event', 'title: First event']);
    await writeEntry(NOTE, ['type: note', 'title: A note']);
    await startApp();

    expect(await linksOf(EVENT_A)).toEqual({ sourceEvents: [], referencedIn: [], brokenLinks: [] });
    expect(await linksOf(NOTE)).toEqual({ sourceEvents: [], referencedIn: [], brokenLinks: [] });
  });
});
