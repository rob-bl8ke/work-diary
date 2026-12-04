import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import supertest from 'supertest';
import * as os from 'os';
import * as fs from 'fs/promises';
import * as path from 'path';
import { AppModule } from '../app.module';
import { configureApp } from '../configure-app';

describe('Appending a source event (HTTP)', () => {
  let contentRoot: string;
  let app: INestApplication;

  const ADR = '2026-10-03T1100-decided';
  const EVENT_A = '2026-10-01T0900-first-event';
  const EVENT_B = '2026-10-02T1000-second-event';

  beforeEach(async () => {
    contentRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'work-diary-srcev-'));
    process.env.WORK_DIARY_ROOT = contentRoot;
  });

  afterEach(async () => {
    await app?.close();
    await fs.rm(contentRoot, { recursive: true, force: true });
    delete process.env.WORK_DIARY_ROOT;
  });

  const fileOf = (slug: string) => path.join(contentRoot, slug.slice(0, 4), slug.slice(5, 7), `${slug}.md`);

  async function writeRaw(slug: string, raw: string): Promise<void> {
    await fs.mkdir(path.dirname(fileOf(slug)), { recursive: true });
    await fs.writeFile(fileOf(slug), raw);
  }

  async function startApp(): Promise<void> {
    const moduleFixture = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = configureApp(moduleFixture.createNestApplication());
    await app.init();
  }

  const append = (slug: string, source: string) =>
    supertest(app.getHttpServer()).post(`/api/entries/${slug}/source-events`).send({ slug: source });

  const adrRaw = (sourceEvents: string[]) =>
    [
      '---',
      `id: ${ADR}`,
      "date: '2026-10-03T11:00'",
      'type: adr',
      'title: Decided',
      'tags:',
      '  - a',
      '  - b',
      "service: ''",
      "author: ''",
      'status: accepted',
      ...(sourceEvents.length ? ['source-events:', ...sourceEvents.map((s) => `  - ${s}`)] : []),
      '---',
      '',
      '# Heading',
      '',
      'Body   with  odd spacing',
      '',
      '    indented code',
      '',
      '',
    ].join('\n');

  it('appends the slug to source-events, leaving other frontmatter and the body verbatim', async () => {
    await writeRaw(ADR, adrRaw([EVENT_A]));
    await startApp();

    const res = await append(ADR, EVENT_B).expect(201);
    expect(res.body.frontmatter['source-events']).toEqual([EVENT_A, EVENT_B]);

    const written = await fs.readFile(fileOf(ADR), 'utf-8');
    expect(written).toBe(adrRaw([EVENT_A, EVENT_B]));
  });

  it('creates source-events when the artifact has none', async () => {
    await writeRaw(ADR, adrRaw([]));
    await startApp();

    await append(ADR, EVENT_A).expect(201);
    expect(await fs.readFile(fileOf(ADR), 'utf-8')).toBe(adrRaw([EVENT_A]));
  });

  it('is a no-op when the slug is already present', async () => {
    await writeRaw(ADR, adrRaw([EVENT_A]));
    await startApp();

    const res = await append(ADR, EVENT_A).expect(201);
    expect(res.body.frontmatter['source-events']).toEqual([EVENT_A]);
    expect(await fs.readFile(fileOf(ADR), 'utf-8')).toBe(adrRaw([EVENT_A]));
  });

  it('keeps comments, quoting and flow styles elsewhere in the frontmatter byte-for-byte', async () => {
    const raw = ['---', '# my note', `id: ${ADR}`, 'type: adr', 'title: "Hi"', 'tags: [a, b]', '---', '', 'Body', ''].join('\n');
    await writeRaw(ADR, raw);
    await startApp();

    await append(ADR, EVENT_A).expect(201);
    const expected = raw.replace('tags: [a, b]\n', `tags: [a, b]\nsource-events:\n  - ${EVENT_A}\n`);
    expect(await fs.readFile(fileOf(ADR), 'utf-8')).toBe(expected);
  });

  it('refuses to add source events to an event', async () => {
    await writeRaw(EVENT_B, ['---', `id: ${EVENT_B}`, 'type: event', 'title: E', '---', '', 'x', ''].join('\n'));
    await startApp();
    await append(EVENT_B, EVENT_A).expect(400);
  });

  const NOTE = '2026-10-04T1200-a-note';
  const noteRaw = `---
id: ${NOTE}
type: note
title: N
---

x
`;

  it('refuses to cite an entry that is not an event, changing nothing', async () => {
    await writeRaw(ADR, adrRaw([]));
    await writeRaw(NOTE, noteRaw);
    await startApp();

    await append(ADR, NOTE).expect(400);
    await append(ADR, ADR).expect(400);
    expect(await fs.readFile(fileOf(ADR), 'utf-8')).toBe(adrRaw([]));
  });

  it('shows a non-event already cited on disk, and lets it be removed', async () => {
    await writeRaw(ADR, adrRaw([NOTE]));
    await writeRaw(NOTE, noteRaw);
    await startApp();

    const { body } = await supertest(app.getHttpServer()).get(`/api/entries/${ADR}/links`).expect(200);
    expect(body.sourceEvents).toEqual([expect.objectContaining({ slug: NOTE, found: true, title: 'N' })]);
    await supertest(app.getHttpServer()).delete(`/api/entries/${ADR}/source-events/${NOTE}`).expect(200);
    expect(await fs.readFile(fileOf(ADR), 'utf-8')).toBe(adrRaw([]));
  });

  describe('removing a source event', () => {
    const remove = (slug: string, source: string) =>
      supertest(app.getHttpServer()).delete(`/api/entries/${slug}/source-events/${source}`);

    it('removes just that slug, leaving everything else verbatim', async () => {
      await writeRaw(ADR, adrRaw([EVENT_A, EVENT_B]));
      await startApp();

      const res = await remove(ADR, EVENT_A).expect(200);
      expect(res.body.frontmatter['source-events']).toEqual([EVENT_B]);
      expect(await fs.readFile(fileOf(ADR), 'utf-8')).toBe(adrRaw([EVENT_B]));
    });

    it('drops the field when the last slug goes', async () => {
      await writeRaw(ADR, adrRaw([EVENT_A]));
      await startApp();

      await remove(ADR, EVENT_A).expect(200);
      expect(await fs.readFile(fileOf(ADR), 'utf-8')).toBe(adrRaw([]));
    });

    it('is a no-op when the slug is not cited, and 404s for an unknown artifact', async () => {
      await writeRaw(ADR, adrRaw([EVENT_A]));
      await startApp();

      await remove(ADR, EVENT_B).expect(200);
      expect(await fs.readFile(fileOf(ADR), 'utf-8')).toBe(adrRaw([EVENT_A]));
      await remove('2026-01-01T0000-nope', EVENT_A).expect(404);
    });

    it('also handles a flow-style list', async () => {
      const raw = ['---', `id: ${ADR}`, 'type: adr', 'title: T', `source-events: [${EVENT_A}, ${EVENT_B}]`, '---', '', 'Body', ''].join('\n');
      await writeRaw(ADR, raw);
      await startApp();

      const res = await remove(ADR, EVENT_A).expect(200);
      expect(res.body.frontmatter['source-events']).toEqual([EVENT_B]);
    });
  });

  describe('a hand-written source-events holding one slug rather than a list', () => {
    const raw = ['---', `id: ${ADR}`, 'type: adr', 'title: T', `source-events: ${EVENT_A}`, '---', '', 'Body', ''].join('\n');

    it('keeps that citation when another is added', async () => {
      await writeRaw(ADR, raw);
      await startApp();

      const res = await append(ADR, EVENT_B).expect(201);
      expect(res.body.frontmatter['source-events']).toEqual([EVENT_A, EVENT_B]);
    });

    it('can be removed', async () => {
      await writeRaw(ADR, raw);
      await startApp();

      await supertest(app.getHttpServer()).delete(`/api/entries/${ADR}/source-events/${EVENT_A}`).expect(200);
      expect(await fs.readFile(fileOf(ADR), 'utf-8')).not.toContain(EVENT_A);
    });
  });

  it('404s for an unknown artifact and 400s for a missing slug', async () => {
    await writeRaw(ADR, adrRaw([]));
    await startApp();

    await append('2026-01-01T0000-nope', EVENT_A).expect(404);
    await supertest(app.getHttpServer()).post(`/api/entries/${ADR}/source-events`).send({}).expect(400);
  });
});
