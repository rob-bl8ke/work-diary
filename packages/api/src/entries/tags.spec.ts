import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import supertest from 'supertest';
import * as os from 'os';
import * as fs from 'fs/promises';
import * as path from 'path';
import { AppModule } from '../app.module';
import { configureApp } from '../configure-app';

describe('Tags (HTTP)', () => {
  let contentRoot: string;
  let app: INestApplication;

  const NOTE = '2026-10-03T1100-decided';

  beforeEach(async () => {
    contentRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'work-diary-tags-'));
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
  const putTags = (slug: string, tags: unknown) => http().put(`/api/entries/${slug}/tags`).send({ tags });

  const BODY = ['', '# Heading', '', 'Body   with  odd spacing', '', '    indented code', '', ''];

  const raw = (tagLines: string[], type = 'note') =>
    [
      '---',
      `id: ${NOTE}`,
      "date: '2026-10-03T11:00'",
      `type: ${type}`,
      'title: "Decided"  # why this is quoted',
      ...tagLines,
      "service: ''",
      '---',
      ...BODY,
    ].join('\n');

  it('adds a tag, leaving the rest of the file as written', async () => {
    await writeRaw(NOTE, raw(['tags:', "  - 'Front End'", '  - b']));
    await startApp();

    const res = await putTags(NOTE, ['Front End', 'b', 'c']).expect(200);

    expect(res.body.frontmatter.tags).toEqual(['Front End', 'b', 'c']);
    expect(await read(NOTE)).toBe(raw(['tags:', "  - 'Front End'", '  - b', '  - c']));
  });

  it('removes a tag, and the last one leaves an empty list', async () => {
    await writeRaw(NOTE, raw(['tags:', '  - a', '  - b']));
    await startApp();

    await putTags(NOTE, ['b']).expect(200);
    expect(await read(NOTE)).toBe(raw(['tags:', '  - b']));

    await putTags(NOTE, []).expect(200);
    expect(await read(NOTE)).toBe(raw(['tags: []']));
  });

  it.each([
    ['an empty list', ['tags: []'], [], ['x'], ['tags:', '  - x']],
    ['a one-line list', ['tags: [a, b]'], ['a', 'b'], ['a', 'b', 'x'], ['tags: [a, b, x]']],
    ['no tags field', [], [], ['x'], undefined],
  ])('adds to %s', async (_name, before, existing, next, after) => {
    await writeRaw(NOTE, raw(before));
    await startApp();
    expect((await http().get(`/api/entries/${NOTE}`)).body.frontmatter.tags ?? []).toEqual(existing);

    await putTags(NOTE, next).expect(200);

    const expected = after ? raw(after) : raw([]).replace("service: ''\n", "service: ''\ntags:\n  - x\n");
    expect(await read(NOTE)).toBe(expected);
  });

  it('normalises new tags and ignores duplicates, without rewriting those already there', async () => {
    await writeRaw(NOTE, raw(['tags:', '  - Legacy Tag']));
    await startApp();

    const res = await putTags(NOTE, ['Legacy Tag', '  Front   End ', 'front-end', 'legacy tag', '  ', 'API']).expect(200);

    expect(res.body.frontmatter.tags).toEqual(['Legacy Tag', 'front-end', 'api']);
  });

  it('keeps tags that look like other YAML values as text', async () => {
    await writeRaw(NOTE, raw(['tags: []']));
    await startApp();

    await putTags(NOTE, ['2026', 'null', 'true', 'a: b', 'c#']).expect(200);

    const res = await http().get(`/api/entries/${NOTE}`).expect(200);
    expect(res.body.frontmatter.tags).toEqual(['2026', 'null', 'true', 'a:-b', 'c#']);
  });

  it('copes with a list it cannot edit line by line', async () => {
    await writeRaw(NOTE, raw(['tags:', '  - a', '  # a comment between items', '  - b']));
    await startApp();

    await putTags(NOTE, ['a', 'b', 'c']).expect(200);

    const res = await http().get(`/api/entries/${NOTE}`).expect(200);
    expect(res.body.frontmatter).toMatchObject({ title: 'Decided', tags: ['a', 'b', 'c'] });
    expect(res.body.body).toBe(BODY.join('\n').trim());
  });

  it.each([
    ['a block list', (extra: string[]) => ['tags:', "  - 'a'", '  - true', '  - 2026-01-01', ...extra.map((t) => `  - ${t}`)]],
    ['a one-line list', (extra: string[]) => [`tags: ['a', true, 2026-01-01${extra.map((t) => `, ${t}`).join('')}]`]],
  ])('keeps hand-written tags in %s that YAML does not read as text', async (_name, lines) => {
    await writeRaw(NOTE, raw(lines([])));
    await startApp();
    const shown: string[] = (await http().get(`/api/entries/${NOTE}`)).body.frontmatter.tags.map(String);

    await putTags(NOTE, [...shown, 'x']).expect(200);

    expect(await read(NOTE)).toBe(raw(lines(['x'])));
  });

  it('keeps such tags when the file has to be rewritten', async () => {
    await writeRaw(NOTE, raw(['tags:', '  - true', '  # a comment between items', '  - b']));
    await startApp();

    await putTags(NOTE, ['true', 'b', 'c']).expect(200);

    expect((await http().get(`/api/entries/${NOTE}`)).body.frontmatter.tags).toEqual([true, 'b', 'c']);
  });

  it('refuses to edit a tags field holding something that is not a tag, rather than drop it', async () => {
    const file = raw(['tags:', '  - a', '  - key: value']);
    await writeRaw(NOTE, file);
    await startApp();

    await putTags(NOTE, ['a', 'x']).expect(400);

    expect(await read(NOTE)).toBe(file);
  });

  it('reflects the change in the library and search', async () => {
    await writeRaw(NOTE, raw(['tags: []']));
    await startApp();

    await putTags(NOTE, ['observability']).expect(200);

    expect((await http().get('/api/entries')).body[0].tags).toEqual(['observability']);
    expect((await http().get('/api/search?q=observability')).body.items.map((r: { slug: string }) => r.slug)).toEqual([NOTE]);
  });

  it('allows tagging an event', async () => {
    await writeRaw(NOTE, raw(['tags: []'], 'event'));
    await startApp();
    await putTags(NOTE, ['x']).expect(200);
  });

  it('refuses to change the tags of a snapshot, by either route', async () => {
    const snapshot = raw(['tags:', '  - a'], 'snapshot');
    await writeRaw(NOTE, snapshot);
    await startApp();

    await putTags(NOTE, ['a', 'b']).expect(400);
    const { body } = await http().get(`/api/entries/${NOTE}`);
    await http().put(`/api/entries/${NOTE}`).send({ frontmatter: { tags: ['b'] }, body: body.body }).expect(400);

    expect(await read(NOTE)).toBe(snapshot);
  });

  it.each([[undefined], ['a'], [[1, 2]]])('refuses %j as a tag list', async (tags) => {
    await writeRaw(NOTE, raw(['tags: []']));
    await startApp();
    await putTags(NOTE, tags).expect(400);
  });

  it('answers 404 for an entry that does not exist', async () => {
    await startApp();
    await putTags('2026-10-03T1100-missing', ['a']).expect(404);
  });

  it('normalises the tags of a new entry', async () => {
    await startApp();
    const res = await http().post('/api/entries').send({ type: 'note', title: 'New', tags: ['Front End', 'front-end'] }).expect(201);
    expect(res.body.frontmatter.tags).toEqual(['front-end']);
  });
});
