import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import supertest from 'supertest';
import * as os from 'os';
import * as fs from 'fs/promises';
import * as path from 'path';
import type { FacetsDto } from '@work-diary/shared';
import { AppModule } from '../app.module';
import { configureApp } from '../configure-app';

describe('Facets (HTTP)', () => {
  let contentRoot: string;
  let app: INestApplication;

  beforeEach(async () => {
    contentRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'work-diary-facets-'));
    process.env.WORK_DIARY_ROOT = contentRoot;
  });

  afterEach(async () => {
    await app?.close();
    await fs.rm(contentRoot, { recursive: true, force: true });
    delete process.env.WORK_DIARY_ROOT;
  });

  const fileOf = (slug: string) => path.join(contentRoot, slug.slice(0, 4), slug.slice(5, 7), `${slug}.md`);

  async function writeEntry(slug: string, fields: string[]): Promise<void> {
    await fs.mkdir(path.dirname(fileOf(slug)), { recursive: true });
    const date = `${slug.slice(0, 10)}T${slug.slice(11, 13)}:${slug.slice(13, 15)}`;
    await fs.writeFile(fileOf(slug), ['---', `id: ${slug}`, `date: '${date}'`, `title: ${slug}`, ...fields, '---', '', ''].join('\n'));
  }

  async function startApp(): Promise<void> {
    const moduleFixture = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = configureApp(moduleFixture.createNestApplication());
    await app.init();
  }

  const getFacets = async (): Promise<FacetsDto> =>
    (await supertest(app.getHttpServer()).get('/api/facets').expect(200)).body;

  it('counts the entries carrying each tag and type, most used first', async () => {
    await writeEntry('2026-10-01T0900-one', ['type: adr', 'tags: [frontend, testing]']);
    await writeEntry('2026-10-02T0900-two', ['type: note', 'tags: [testing]']);
    await writeEntry('2026-10-03T0900-three', ['type: note']);
    await startApp();

    expect(await getFacets()).toEqual({
      tags: [
        { value: 'testing', count: 2 },
        { value: 'frontend', count: 1 },
      ],
      types: [
        { value: 'note', count: 2 },
        { value: 'adr', count: 1 },
      ],
    } satisfies FacetsDto);
  });

  it('has no services list, even when a file still has a service field', async () => {
    await writeEntry('2026-10-01T0900-one', ['type: note', 'service: my-api']);
    await startApp();

    expect(Object.keys(await getFacets()).sort()).toEqual(['tags', 'types']);
  });

  it('reports tags under their normalised name, counting an entry once', async () => {
    await writeEntry('2026-10-01T0900-one', ['type: note', "tags: ['Front End', front-end]"]);
    await writeEntry('2026-10-02T0900-two', ['type: note', 'tags: [front-end, 2026]']);
    await startApp();

    expect((await getFacets()).tags).toEqual([
      { value: 'front-end', count: 2 },
      { value: '2026', count: 1 },
    ]);
  });

  it('breaks a tie in count alphabetically', async () => {
    await writeEntry('2026-10-01T0900-one', ['type: note', 'tags: [zebra, apple, mango]']);
    await startApp();

    expect((await getFacets()).tags.map((tag) => tag.value)).toEqual(['apple', 'mango', 'zebra']);
  });

  it('counts a newly created template, and the type filter finds only templates', async () => {
    await writeEntry('2026-10-01T0900-one', ['type: note']);
    await startApp();
    const http = () => supertest(app.getHttpServer());

    const { body: created } = await http().post('/api/entries').send({ type: 'template', title: 'Release steps' }).expect(201);

    expect(await fs.readFile(fileOf(created.slug), 'utf-8')).toContain('type: template');
    expect((await getFacets()).types).toContainEqual({ value: 'template', count: 1 });
    const { body: found } = await http().get('/api/search').query({ type: 'template' }).expect(200);
    expect(found.items.map((item: { slug: string }) => item.slug)).toEqual([created.slug]);
  });

  it('leaves snapshots out, along with a tag only a snapshot carries', async () => {
    await writeEntry('2026-10-01T0900-live', ['type: adr', 'tags: [frontend]']);
    await writeEntry('2026-10-02T0900-frozen', [
      'type: snapshot',
      'snapshot-of: 2026-10-01T0900-live',
      'tags: [frontend, old]',
    ]);
    await startApp();

    expect(await getFacets()).toEqual({
      tags: [{ value: 'frontend', count: 1 }],
      types: [{ value: 'adr', count: 1 }],
    } satisfies FacetsDto);
  });

  it('follows a change to an entry', async () => {
    await writeEntry('2026-10-01T0900-one', ['type: note', 'tags: [a]']);
    await startApp();

    await supertest(app.getHttpServer()).put('/api/entries/2026-10-01T0900-one/tags').send({ tags: ['a', 'b'] }).expect(200);

    expect((await getFacets()).tags).toEqual([
      { value: 'a', count: 1 },
      { value: 'b', count: 1 },
    ]);
  });
});
