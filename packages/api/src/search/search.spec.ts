import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import supertest from 'supertest';
import Database from 'better-sqlite3';
import * as os from 'os';
import * as fs from 'fs/promises';
import * as path from 'path';
import {
  SNIPPET_MATCH_END,
  SNIPPET_MATCH_START,
  type SearchResponseDto,
  type SearchResultDto,
} from '@work-diary/shared';
import { AppModule } from '../app.module';
import { configureApp } from '../configure-app';

describe('Search index (HTTP)', () => {
  let contentRoot: string;
  let running: INestApplication[];

  beforeEach(async () => {
    contentRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'work-diary-search-'));
    process.env.WORK_DIARY_ROOT = contentRoot;
    running = [];
  });

  afterEach(async () => {
    await Promise.all(running.map((app) => app.close()));
    await fs.rm(contentRoot, { recursive: true, force: true });
    delete process.env.WORK_DIARY_ROOT;
  });

  async function startApp(): Promise<INestApplication> {
    const moduleFixture = await Test.createTestingModule({ imports: [AppModule] }).compile();
    const app = configureApp(moduleFixture.createNestApplication());
    await app.init();
    running.push(app);
    return app;
  }

  /** Writes a file the way an external editor would, relative to the content root. */
  async function writeVaultFile(relative: string, content: string): Promise<void> {
    const file = path.join(contentRoot, relative);
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, content, 'utf-8');
  }

  function markdown(frontmatter: string[], body = ''): string {
    return ['---', ...frontmatter, '---', '', body, ''].join('\n');
  }

  /** Writes an entry dated `date` to its YYYY/MM/ folder. */
  async function writeEntry(
    slug: string,
    date: string,
    options: { frontmatter?: string[]; body?: string } = {},
  ): Promise<void> {
    await writeVaultFile(
      `${slug.slice(0, 4)}/${slug.slice(5, 7)}/${slug}.md`,
      markdown(
        [`id: ${slug}`, `date: '${date}'`, ...(options.frontmatter ?? ['type: event', `title: ${slug}`])],
        options.body,
      ),
    );
  }

  async function listSlugs(app: INestApplication): Promise<string[]> {
    const res = await supertest(app.getHttpServer()).get('/api/entries').expect(200);
    return res.body.map((entry: { slug: string }) => entry.slug);
  }

  async function search(app: INestApplication, q: string): Promise<SearchResultDto[]> {
    const res = await supertest(app.getHttpServer()).get('/api/search').query({ q }).expect(200);
    return res.body.items;
  }

  async function searchSlugs(app: INestApplication, q: string): Promise<string[]> {
    return (await search(app, q)).map((result) => result.slug);
  }

  describe('GET /api/search', () => {
    it.each([
      ['title', ['title: Hello there'], ''],
      ['tags', ['title: Plain', 'tags: [greeting, hello]'], ''],
      ['body', ['title: Plain'], 'We said hello to the new team.'],
    ])('finds a term in the %s', async (_field, frontmatter, body) => {
      await writeEntry('2025-01-01T0800-match', '2025-01-01T08:00', { frontmatter, body });
      await writeEntry('2025-01-02T0800-other', '2025-01-02T08:00', { body: 'Nothing relevant.' });

      const app = await startApp();

      expect(await searchSlugs(app, 'hello')).toEqual(['2025-01-01T0800-match']);
    });

    it('keeps a service field left in a hand-written file only as custom frontmatter', async () => {
      await writeEntry('2025-01-01T0800-match', '2025-01-01T08:00', { frontmatter: ['title: Plain', 'service: hello-api'] });

      const app = await startApp();

      expect(await searchSlugs(app, 'hello')).toEqual([]);
      const { body: listed } = await supertest(app.getHttpServer()).get('/api/entries').expect(200);
      expect(listed[0]).not.toHaveProperty('service');
      const { body: entry } = await supertest(app.getHttpServer()).get('/api/entries/2025-01-01T0800-match').expect(200);
      expect(entry.frontmatter.service).toBe('hello-api');
    });

    it('ranks the most relevant entry first, ahead of newer ones', async () => {
      const filler = 'unrelated words about deployment pipelines and release trains '.repeat(20);
      await writeEntry('2025-01-01T0800-strong', '2025-01-01T08:00', {
        body: 'hello hello hello',
      });
      await writeEntry('2025-06-01T0800-weak', '2025-06-01T08:00', {
        body: `${filler} hello ${filler}`,
      });

      const app = await startApp();

      expect(await searchSlugs(app, 'hello')).toEqual([
        '2025-01-01T0800-strong',
        '2025-06-01T0800-weak',
      ]);
    });

    it('returns each result with its summary and the matching part of a long body', async () => {
      const filler = 'unrelated words about deployment pipelines and release trains '.repeat(20);
      await writeEntry('2025-01-01T0800-long', '2025-01-01T08:00', {
        frontmatter: ['type: note', 'title: Long note', 'tags: [ops]'],
        body: `${filler} the outage began after the certificate expired ${filler}`,
      });

      const app = await startApp();
      const [result] = await search(app, 'certificate');

      expect(result).toMatchObject({
        slug: '2025-01-01T0800-long',
        date: '2025-01-01T08:00',
        type: 'note',
        title: 'Long note',
        tags: ['ops'],
      });
      expect(result.snippet).toContain(`the ${SNIPPET_MATCH_START}certificate${SNIPPET_MATCH_END} expired`);
      expect(result.snippet.length).toBeLessThan(300);
    });

    it('marks every matched word in the snippet', async () => {
      await writeEntry('2025-01-01T0800-marks', '2025-01-01T08:00', {
        body: 'the consumer will retry with backoff',
      });

      const app = await startApp();
      const [result] = await search(app, 'retry consumer');

      expect(result.snippet).toBe(
        `the ${SNIPPET_MATCH_START}consumer${SNIPPET_MATCH_END} will ${SNIPPET_MATCH_START}retry${SNIPPET_MATCH_END} with backoff`,
      );
    });

    it('requires every word of a multi-word query', async () => {
      await writeEntry('2025-01-01T0800-both', '2025-01-01T08:00', {
        body: 'retry the consumer with backoff',
      });
      await writeEntry('2025-01-02T0800-one', '2025-01-02T08:00', { body: 'retry the build' });

      const app = await startApp();

      expect(await searchSlugs(app, 'retry consumer')).toEqual(['2025-01-01T0800-both']);
    });

    it('matches the start of a word, so a partly typed term finds it', async () => {
      await writeEntry('2025-01-01T0800-k', '2025-01-01T08:00', { body: 'Moved to Kubernetes.' });

      const app = await startApp();

      expect(await searchSlugs(app, 'kube')).toEqual(['2025-01-01T0800-k']);
    });

    it.each([
      ['hyphenated terms', 'orders-api'],
      ['an unbalanced quote', '"orders'],
      ['operator characters', 'orders* (api:'],
      ['a NUL character', 'orders\u0000'],
    ])('treats %s as plain text rather than query syntax', async (_case, q) => {
      await writeEntry('2025-01-01T0800-o', '2025-01-01T08:00', { body: 'Deployed orders-api.' });

      const app = await startApp();

      expect(await searchSlugs(app, q)).toEqual(['2025-01-01T0800-o']);
    });

    it('does not treat AND, OR or NOT as operators', async () => {
      await writeEntry('2025-01-01T0800-o', '2025-01-01T08:00', { body: 'Deployed orders.' });

      const app = await startApp();

      expect(await searchSlugs(app, 'orders OR missing')).toEqual([]);
    });

    it.each(['/api/search', '/api/search?q=', '/api/search?q=%20%20', '/api/search?q=-%22*', '/api/search?q=a&q=b'])(
      'returns no results for %s, which has neither search text nor filters',
      async (url) => {
        await writeEntry('2025-01-01T0800-a', '2025-01-01T08:00', { body: 'a b c' });

        const app = await startApp();
        const res = await supertest(app.getHttpServer()).get(url).expect(200);

        expect(res.body).toEqual({ items: [], total: 0 });
      },
    );
  });

  describe('GET /api/search with filters', () => {
    async function find(app: INestApplication, query: Record<string, string | string[]>): Promise<SearchResponseDto> {
      const res = await supertest(app.getHttpServer()).get('/api/search').query(query).expect(200);
      return res.body;
    }
    const slugsOf = (response: SearchResponseDto) => response.items.map((item) => item.slug);

    it('returns the entries of a type alone, newest first and without snippets', async () => {
      await writeEntry('2025-01-01T0800-old-note', '2025-01-01T08:00', { frontmatter: ['type: note', 'title: Old'] });
      await writeEntry('2025-03-01T0800-new-note', '2025-03-01T08:00', { frontmatter: ['type: note', 'title: New'] });
      await writeEntry('2025-02-01T0800-event', '2025-02-01T08:00');

      const app = await startApp();
      const found = await find(app, { type: 'note' });

      expect(slugsOf(found)).toEqual(['2025-03-01T0800-new-note', '2025-01-01T0800-old-note']);
      expect(found.total).toBe(2);
      expect(found.items[0]).toMatchObject({ title: 'New', type: 'note', snippet: '' });
    });

    it('matches any of the tags asked for, under their normalised name', async () => {
      await writeEntry('2025-01-01T0800-written', '2025-01-01T08:00', { frontmatter: ['type: note', 'title: A', 'tags: [Front End]'] });
      await writeEntry('2025-01-02T0800-ops', '2025-01-02T08:00', { frontmatter: ['type: note', 'title: B', 'tags: [ops, kafka]'] });
      await writeEntry('2025-01-03T0800-none', '2025-01-03T08:00', { frontmatter: ['type: note', 'title: C', 'tags: [perf]'] });

      const app = await startApp();

      expect(slugsOf(await find(app, { tags: ['front-end', 'kafka'] }))).toEqual([
        '2025-01-02T0800-ops',
        '2025-01-01T0800-written',
      ]);
    });

    it('has no service filter: a service parameter is ignored', async () => {
      await writeEntry('2025-01-01T0800-one', '2025-01-01T08:00', { frontmatter: ['type: note', 'title: A', 'service: billing'] });
      await writeEntry('2025-01-02T0800-other', '2025-01-02T08:00', { frontmatter: ['type: note', 'title: B'] });

      const app = await startApp();

      expect(slugsOf(await find(app, { service: 'billing' }))).toEqual([]);
      expect(slugsOf(await find(app, { type: 'note', service: 'billing' }))).toEqual([
        '2025-01-02T0800-other',
        '2025-01-01T0800-one',
      ]);
    });

    it('keeps entries dated within the range, both days included', async () => {
      await writeEntry('2025-01-31T2300-before', '2025-01-31T23:00');
      await writeEntry('2025-02-01T0000-first', '2025-02-01T00:00');
      await writeEntry('2025-02-28T2359-last', '2025-02-28T23:59');
      await writeEntry('2025-03-01T0000-after', '2025-03-01T00:00');
      await writeVaultFile('undated.md', markdown(['type: event', 'title: Undated']));

      const app = await startApp();

      expect(slugsOf(await find(app, { from: '2025-02-01', to: '2025-02-28' }))).toEqual([
        '2025-02-28T2359-last',
        '2025-02-01T0000-first',
      ]);
      expect(slugsOf(await find(app, { from: '2025-02-15' }))).toEqual(['2025-03-01T0000-after', '2025-02-28T2359-last']);
    });

    it('returns at most 200 entries, with how many matched in all', async () => {
      for (let day = 1; day <= 250; day++) {
        const date = new Date(Date.UTC(2025, 0, day));
        const ymd = date.toISOString().slice(0, 10);
        await writeEntry(`${ymd}T0800-entry`, `${ymd}T08:00`, { frontmatter: ['type: note', 'title: Capped'] });
      }

      const app = await startApp();
      const byFilter = await find(app, { type: 'note' });
      const byText = await find(app, { q: 'capped' });

      expect(byFilter.items).toHaveLength(200);
      expect(byFilter.total).toBe(250);
      expect(byFilter.items[0]!.slug).toBe('2025-09-07T0800-entry');
      expect(byText.items).toHaveLength(200);
      expect(byText.total).toBe(250);
      // Writing and indexing 250 files can outlast the default 5s while other spec files run.
    }, 20_000);

    it('never finds a snapshot, even when its type is asked for', async () => {
      await writeEntry('2025-01-01T0800-adr', '2025-01-01T08:00', { frontmatter: ['type: adr', 'title: Live'] });
      await writeEntry('2025-01-02T0800-snap', '2025-01-02T08:00', {
        frontmatter: ['type: snapshot', 'title: Frozen', 'snapshot-of: 2025-01-01T0800-adr'],
      });

      const app = await startApp();

      expect(slugsOf(await find(app, { from: '2025-01-01' }))).toEqual(['2025-01-01T0800-adr']);
      expect(slugsOf(await find(app, { type: ['adr', 'snapshot'] }))).toEqual(['2025-01-01T0800-adr']);
      expect(await find(app, { q: 'frozen' })).toEqual({ items: [], total: 0 });
    });

    it('leaves out events and snapshots when only artifacts are asked for', async () => {
      const entry = async (slug: string, type: string) =>
        writeEntry(slug, `${slug.slice(0, 10)}T08:00`, { frontmatter: [`type: ${type}`, 'title: Retry'] });
      await entry('2025-01-01T0800-adr', 'adr');
      await entry('2025-01-02T0800-custom', 'runbook');
      await entry('2025-01-03T0800-event', 'event');
      await writeEntry('2025-01-04T0800-snap', '2025-01-04T08:00', {
        frontmatter: ['type: snapshot', 'title: Retry', 'snapshot-of: 2025-01-01T0800-adr'],
      });

      const app = await startApp();

      const res = await supertest(app.getHttpServer())
        .get('/api/search')
        .query({ q: 'retry', only: 'artifacts' })
        .expect(200);
      expect(slugsOf(res.body).sort()).toEqual(['2025-01-01T0800-adr', '2025-01-02T0800-custom']);
      expect(res.body.total).toBe(2);
    });

    it.each(['adr', 'plan'])('lists, finds and filters a hand-written file of the retired %s type', async (type) => {
      const slug = '2025-01-01T0800-by-hand';
      await writeEntry(slug, '2025-01-01T08:00', { frontmatter: [`type: ${type}`, 'title: Retry'] });

      const app = await startApp();

      const listed = await supertest(app.getHttpServer()).get('/api/entries').expect(200);
      expect(listed.body).toMatchObject([{ slug, type }]);
      expect(slugsOf(await find(app, { q: 'retry' }))).toEqual([slug]);
      expect(slugsOf(await find(app, { type }))).toEqual([slug]);
      const facets = await supertest(app.getHttpServer()).get('/api/facets').expect(200);
      expect(facets.body.types).toEqual([{ value: type, count: 1 }]);
    });

    it('ignores a date bound that is not a YYYY-MM-DD day', async () => {
      await writeEntry('2025-01-01T0800-note', '2025-01-01T08:00', { frontmatter: ['type: note', 'title: A'] });

      const app = await startApp();

      expect(await find(app, { from: 'last week' })).toEqual({ items: [], total: 0 });
      expect(slugsOf(await find(app, { type: 'note', from: 'last week', to: '2024-13-99x' }))).toEqual([
        '2025-01-01T0800-note',
      ]);
    });

    it('combines search text with filters, ranked by relevance', async () => {
      const filler = 'unrelated words about deployment pipelines and release trains '.repeat(20);
      await writeEntry('2025-01-01T0800-strong', '2025-01-01T08:00', {
        frontmatter: ['type: adr', 'title: A', 'tags: [ops]'],
        body: 'retry retry retry',
      });
      await writeEntry('2025-06-01T0800-weak', '2025-06-01T08:00', {
        frontmatter: ['type: adr', 'title: B', 'tags: [ops]'],
        body: `${filler} retry ${filler}`,
      });
      await writeEntry('2025-07-01T0800-wrong-tag', '2025-07-01T08:00', {
        frontmatter: ['type: adr', 'title: C', 'tags: [perf]'],
        body: 'retry retry retry',
      });
      await writeEntry('2025-08-01T0800-wrong-type', '2025-08-01T08:00', {
        frontmatter: ['type: note', 'title: D', 'tags: [ops]'],
        body: 'retry retry retry',
      });
      await writeEntry('2025-09-01T0800-no-match', '2025-09-01T08:00', { frontmatter: ['type: adr', 'title: E', 'tags: [ops]'] });

      const app = await startApp();
      const found = await find(app, { q: 'retry', type: 'adr', tags: 'ops' });

      expect(slugsOf(found)).toEqual(['2025-01-01T0800-strong', '2025-06-01T0800-weak']);
      expect(found.total).toBe(2);
      expect(found.items[0]!.snippet).toContain(`${SNIPPET_MATCH_START}retry${SNIPPET_MATCH_END}`);
    });
  });

  /** Nothing serves links over HTTP yet, so these read the table from the database file. */
  function readLinks(): { artifact_slug: string; event_slug: string }[] {
    const db = new Database(path.join(contentRoot, '.work-diary', 'index.db'), { readonly: true });
    try {
      return db
        .prepare(
          "SELECT source_slug AS artifact_slug, target_slug AS event_slug FROM refs WHERE kind = 'source-event' ORDER BY artifact_slug, event_slug",
        )
        .all() as { artifact_slug: string; event_slug: string }[];
    } finally {
      db.close();
    }
  }

  const link = (artifact_slug: string, event_slug: string) => ({ artifact_slug, event_slug });

  describe('links table', () => {
    it('is populated from the source-events of every artifact present at startup', async () => {
      await writeVaultFile('adr.md', markdown(['type: adr', 'source-events: [event-a, event-b]']));
      await writeVaultFile('plan.md', markdown(['type: plan', 'source-events: [event-a]']));
      await writeVaultFile('note.md', markdown(['type: note', 'source-events:', '  - event-c']));
      await writeVaultFile('custom.md', markdown(['type: runbook', 'source-events: [event-d]']));
      await writeVaultFile('empty.md', markdown(['type: adr', 'source-events: []']));

      await startApp();

      expect(readLinks()).toEqual([
        link('adr', 'event-a'),
        link('adr', 'event-b'),
        link('custom', 'event-d'),
        link('note', 'event-c'),
        link('plan', 'event-a'),
      ]);
    });

    it('records a repeated slug once', async () => {
      await writeVaultFile('adr.md', markdown(['type: adr', 'source-events: [event-a, event-a]']));

      await startApp();

      expect(readLinks()).toEqual([link('adr', 'event-a')]);
    });

    it('takes no links from events or snapshots, which are not live artifacts', async () => {
      await writeVaultFile('event.md', markdown(['type: event', 'source-events: [event-a]']));
      await writeVaultFile('snap.md', markdown(['type: snapshot', 'source-events: [event-a]']));

      await startApp();

      expect(readLinks()).toEqual([]);
    });
  });

  describe('changes made through the API', () => {
    async function createAdr(app: INestApplication): Promise<string> {
      const res = await supertest(app.getHttpServer())
        .post('/api/entries')
        .send({
          type: 'adr',
          title: 'Adopt outbox',
          body: 'Publish reliably.',
          'source-events': ['event-a'],
        })
        .expect(201);
      return res.body.slug;
    }

    it('indexes a created entry', async () => {
      const app = await startApp();

      const slug = await createAdr(app);

      expect(await listSlugs(app)).toContain(slug);
      expect(await searchSlugs(app, 'reliably')).toEqual([slug]);
      expect(readLinks()).toContainEqual(link(slug, 'event-a'));
    });

    it('replaces the indexed content of an updated entry', async () => {
      const app = await startApp();
      const slug = await createAdr(app);

      await supertest(app.getHttpServer())
        .put(`/api/entries/${slug}`)
        .send({ frontmatter: { 'source-events': ['event-b'] }, body: 'Deliver eventually.' })
        .expect(200);

      expect(await searchSlugs(app, 'reliably')).toEqual([]);
      expect(await searchSlugs(app, 'eventually')).toEqual([slug]);
      expect((await listSlugs(app)).filter((s) => s === slug)).toHaveLength(1);
      expect(readLinks().filter((l) => l.artifact_slug === slug)).toEqual([link(slug, 'event-b')]);
    });

    it('removes a deleted entry from the list, search and links', async () => {
      const app = await startApp();
      const slug = await createAdr(app);

      await supertest(app.getHttpServer()).delete(`/api/entries/${slug}`).expect(204);

      expect(await listSlugs(app)).not.toContain(slug);
      expect(await searchSlugs(app, 'reliably')).toEqual([]);
      expect(readLinks().filter((l) => l.artifact_slug === slug)).toEqual([]);
    });
  });

  describe('database', () => {
    it('is created at .work-diary/index.db on first start', async () => {
      await startApp();

      const stat = await fs.stat(path.join(contentRoot, '.work-diary', 'index.db'));
      expect(stat.isFile()).toBe(true);
    });
  });

  describe('GET /api/entries', () => {
    it('returns every entry present at startup, newest date first', async () => {
      await writeEntry('2025-03-10T0900-middle', '2025-03-10T09:00');
      await writeEntry('2024-12-31T2359-oldest', '2024-12-31T23:59');
      await writeEntry('2025-03-10T1700-newest', '2025-03-10T17:00');

      const app = await startApp();

      expect(await listSlugs(app)).toEqual([
        '2025-03-10T1700-newest',
        '2025-03-10T0900-middle',
        '2024-12-31T2359-oldest',
      ]);
    });

    it('describes each entry with its frontmatter', async () => {
      await writeEntry('2025-01-02T0800-adopt-kafka', '2025-01-02T08:00', {
        frontmatter: [
          'type: adr',
          'title: Adopt Kafka',
          'tags: [architecture, kafka]',
          'author: rob',
        ],
        body: 'The body stays out of the list.',
      });

      const app = await startApp();
      const res = await supertest(app.getHttpServer()).get('/api/entries').expect(200);

      expect(res.body).toEqual([
        {
          slug: '2025-01-02T0800-adopt-kafka',
          date: '2025-01-02T08:00',
          type: 'adr',
          title: 'Adopt Kafka',
          tags: ['architecture', 'kafka'],
          author: 'rob',
          archived: false,
        },
      ]);
    });

    it('indexes markdown anywhere in the vault, skipping dot-directories and node_modules', async () => {
      await writeEntry('2025-01-02T0800-real', '2025-01-02T08:00');
      await writeVaultFile('notes/deep/loose.md', 'no frontmatter');
      await writeVaultFile('.github/hidden.md', 'not an entry');
      await writeVaultFile('node_modules/pkg/readme.md', 'not an entry');
      await writeVaultFile('2025/01/image.txt', 'not markdown');

      const app = await startApp();

      expect(await listSlugs(app)).toEqual(['2025-01-02T0800-real', 'loose']);
    });

    it('falls back to the filename for a file without frontmatter', async () => {
      await writeVaultFile('2025/06/2025-06-07T0815-bare-file.md', 'Just text.');

      const app = await startApp();
      const res = await supertest(app.getHttpServer()).get('/api/entries').expect(200);

      expect(res.body).toEqual([
        {
          slug: '2025-06-07T0815-bare-file',
          date: '2025-06-07T08:15',
          type: '',
          title: '2025-06-07T0815-bare-file',
          tags: [],
          author: '',
          archived: false,
        },
      ]);
    });

    it('orders unquoted YAML dates alongside quoted ones', async () => {
      await writeVaultFile('a.md', markdown(['date: 2025-05-02']));
      await writeVaultFile('b.md', markdown(["date: '2025-05-01T10:00'"]));
      await writeVaultFile('c.md', markdown(['date: 2025-05-03T10:00:00']));

      const app = await startApp();
      const res = await supertest(app.getHttpServer()).get('/api/entries').expect(200);

      expect(res.body.map((e: { date: string }) => e.date)).toEqual([
        '2025-05-03T10:00',
        '2025-05-02T00:00',
        '2025-05-01T10:00',
      ]);
    });

    it('orders hand-written date strings by time, not by how they are punctuated', async () => {
      await writeVaultFile('a.md', markdown(["date: '2025-05-03 23:00'"]));
      await writeVaultFile('b.md', markdown(["date: '2025-05-03T09:00:30'"]));
      await writeVaultFile('c.md', markdown(["date: '2025-05-02'"]));
      // Not a recognised format, so these have no usable date and sort last.
      await writeVaultFile('d.md', markdown(['date: May 3, 2020']));
      await writeVaultFile('e.md', markdown(['date: 3/5/2020']));

      const app = await startApp();
      const res = await supertest(app.getHttpServer()).get('/api/entries').expect(200);

      expect(res.body.map((e: { date: string }) => e.date)).toEqual([
        '2025-05-03T23:00',
        '2025-05-03T09:00',
        '2025-05-02T00:00',
        '',
        '',
      ]);
    });

    it('starts up and still indexes a file whose frontmatter cannot be parsed', async () => {
      await writeVaultFile('broken.md', '---\ntitle: [unclosed\n---\nStill here');
      await writeEntry('2025-01-02T0800-fine', '2025-01-02T08:00');

      const app = await startApp();

      expect(await listSlugs(app)).toEqual(['2025-01-02T0800-fine', 'broken']);
    });

    it('never executes JavaScript frontmatter', async () => {
      const marker = '__workDiaryExecuted';
      await writeVaultFile('evil.md', `---js\n{ title: (globalThis.${marker} = 'ran') }\n---\nbody`);

      const app = await startApp();

      expect((globalThis as Record<string, unknown>)[marker]).toBeUndefined();
      expect(await listSlugs(app)).toEqual(['evil']);
    });

    it('includes the entries seeded on first run', async () => {
      const app = await startApp();

      expect(await listSlugs(app)).toHaveLength(4);
    });

    it('drops entries whose files were removed since the previous start', async () => {
      await writeEntry('2025-01-01T0800-kept', '2025-01-01T08:00');
      await writeEntry('2025-01-02T0800-removed', '2025-01-02T08:00');
      await (await startApp()).close();
      running = [];
      await fs.rm(path.join(contentRoot, '2025', '01', '2025-01-02T0800-removed.md'));

      const app = await startApp();

      expect(await listSlugs(app)).toEqual(['2025-01-01T0800-kept']);
    });
  });
});
