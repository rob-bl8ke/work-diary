import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import supertest from 'supertest';
import * as os from 'os';
import * as fs from 'fs/promises';
import * as path from 'path';
import type { EntryResponseDto } from '@work-diary/shared';
import { AppModule } from '../app.module';
import { configureApp } from '../configure-app';

const EVENT_SLUG = /^\d{4}-\d{2}-\d{2}T\d{4}-started-using-work-diary$/;
const DECISION_SLUG = /^\d{4}-\d{2}-\d{2}T\d{4}-adr-use-work-diary-for-decision-tracking$/;
const ADR_STARTER_SLUG = /^\d{4}-\d{2}-\d{2}T\d{4}-adr$/;
const PLAN_STARTER_SLUG = /^\d{4}-\d{2}-\d{2}T\d{4}-plan$/;

// What Enhance instructs for the types the starters stand in for.
const ADR_GUIDANCE =
  'The artifact is an architecture decision record. Identify any of the required sections ## Context, ## Decision and ## Consequences that are missing, and add them. Write content for sections that are empty or thin. If there is no ## Alternatives Considered section and the evidence shows other options, add one.';
const PLAN_GUIDANCE =
  'The artifact is an implementation plan. Identify unstated assumptions, missing steps, unclear ownership and unaddressed risks, and work them into a revised plan, expanding or restructuring it where that helps.';

describe('Bootstrap (app startup)', () => {
  let contentRoot: string;
  let running: INestApplication[];

  beforeEach(async () => {
    contentRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'work-diary-bootstrap-'));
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

  async function markdownFiles(): Promise<string[]> {
    const files = (await fs.readdir(contentRoot, { recursive: true })) as string[];
    return files.filter((f) => f.endsWith('.md')).map((f) => f.split(path.sep).join('/')).sort();
  }

  /** Starts against the (empty) content root and returns the seeded entries as served by the API. */
  async function startAndFetchSeeds() {
    const app = await startApp();
    const slugs = (await markdownFiles()).map((f) => path.basename(f, '.md'));
    const fetchBySlug = async (pattern: RegExp): Promise<EntryResponseDto> => {
      const slug = slugs.find((s) => pattern.test(s));
      expect(slug).toBeDefined();
      const res = await supertest(app.getHttpServer()).get(`/api/entries/${slug}`).expect(200);
      return res.body;
    };
    return {
      app,
      event: await fetchBySlug(EVENT_SLUG),
      decision: await fetchBySlug(DECISION_SLUG),
      adrStarter: await fetchBySlug(ADR_STARTER_SLUG),
      planStarter: await fetchBySlug(PLAN_STARTER_SLUG),
    };
  }

  async function removeSeededEntries(): Promise<void> {
    for (const file of await markdownFiles()) {
      await fs.rm(path.join(contentRoot, file));
    }
  }

  async function gitignoreLines(dir = contentRoot): Promise<string[]> {
    const raw = await fs.readFile(path.join(dir, '.gitignore'), 'utf-8');
    return raw.split(/\r?\n/);
  }

  const occurrences = (lines: string[], line: string) => lines.filter((l) => l === line).length;

  describe('idempotency', () => {
    it('does not seed again on a subsequent start', async () => {
      await startApp();
      const seeded = await markdownFiles();

      await startApp();

      expect(await markdownFiles()).toEqual(seeded);
    });

    it('does not seed a vault that already has markdown in a nested folder', async () => {
      await fs.mkdir(path.join(contentRoot, '2025', '01'), { recursive: true });
      await fs.writeFile(path.join(contentRoot, '2025', '01', 'mine.md'), 'hello');

      await startApp();

      expect(await markdownFiles()).toEqual(['2025/01/mine.md']);
      await expect(fs.access(path.join(contentRoot, '.gitignore'))).rejects.toThrow();
    });

    it('ignores markdown inside dot-directories and node_modules when detecting an empty vault', async () => {
      for (const dir of ['.github', 'node_modules']) {
        await fs.mkdir(path.join(contentRoot, dir));
        await fs.writeFile(path.join(contentRoot, dir, 'readme.md'), 'not an entry');
      }

      await startApp();

      expect(await markdownFiles()).toHaveLength(6);
    });
  });

  describe('.gitignore protection', () => {
    it('creates .gitignore in the content root with .work-diary/ and .env', async () => {
      await startApp();

      const lines = await gitignoreLines();
      expect(lines).toContain('.work-diary/');
      expect(lines).toContain('.env');
    });

    it('appends only missing entries and keeps existing content', async () => {
      await fs.writeFile(path.join(contentRoot, '.gitignore'), 'node_modules\n.env');

      await startApp();

      const raw = await fs.readFile(path.join(contentRoot, '.gitignore'), 'utf-8');
      expect(raw.startsWith('node_modules\n.env\n')).toBe(true);
      const lines = await gitignoreLines();
      expect(occurrences(lines, '.env')).toBe(1);
      expect(occurrences(lines, '.work-diary/')).toBe(1);
    });

    it('does not count an indented line as protection, since git treats it differently', async () => {
      await fs.writeFile(path.join(contentRoot, '.gitignore'), '  .env\n');

      await startApp();

      expect(await gitignoreLines()).toContain('.env');
    });

    it('leaves a .gitignore that already has both entries untouched', async () => {
      const original = '.work-diary/\r\n.env\r\n';
      await fs.writeFile(path.join(contentRoot, '.gitignore'), original);

      await startApp();

      expect(await fs.readFile(path.join(contentRoot, '.gitignore'), 'utf-8')).toBe(original);
    });

    it('keeps CRLF line endings when appending', async () => {
      await fs.writeFile(path.join(contentRoot, '.gitignore'), 'node_modules\r\n');

      await startApp();

      const raw = await fs.readFile(path.join(contentRoot, '.gitignore'), 'utf-8');
      expect(raw).toContain('.work-diary/\r\n.env\r\n');
      expect(raw).not.toMatch(/(?<!\r)\n/);
    });

    it('does not duplicate entries when bootstrap runs twice', async () => {
      await startApp();
      await removeSeededEntries();

      await startApp();

      expect(await markdownFiles()).toHaveLength(4);
      const lines = await gitignoreLines();
      expect(occurrences(lines, '.work-diary/')).toBe(1);
      expect(occurrences(lines, '.env')).toBe(1);
    });

    describe('when the content root is a sub-folder', () => {
      let parent: string;

      beforeEach(async () => {
        parent = contentRoot;
        await fs.writeFile(path.join(parent, '.gitignore'), 'dist\n');
        contentRoot = path.join(parent, 'docs', 'diary');
        process.env.WORK_DIARY_ROOT = contentRoot;
      });

      afterEach(() => {
        contentRoot = parent;
      });

      it('appends to the nearest .gitignore within the same git repository', async () => {
        await fs.mkdir(path.join(parent, '.git'));

        await startApp();

        const lines = await gitignoreLines(parent);
        expect(lines).toContain('.work-diary/');
        expect(lines).toContain('.env');
        await expect(fs.access(path.join(contentRoot, '.gitignore'))).rejects.toThrow();
      });

      it('does not touch a .gitignore above the content root outside a git repository', async () => {
        await startApp();

        expect(await gitignoreLines(parent)).toEqual(['dist', '']);
        expect(await gitignoreLines()).toContain('.work-diary/');
      });
    });
  });

  describe('seeding', () => {
    it('creates an event, a decision note and two starters in an empty content root', async () => {
      const { event, decision, adrStarter, planStarter } = await startAndFetchSeeds();

      expect(await markdownFiles()).toHaveLength(4);
      expect(event.frontmatter.type).toBe('event');
      expect(decision.frontmatter.type).toBe('note');
      expect(adrStarter.frontmatter.type).toBe('starter');
      expect(planStarter.frontmatter.type).toBe('starter');
    });

    it('gives every entry valid base frontmatter dated at seeding time', async () => {
      const startedAt = new Date();
      startedAt.setSeconds(0, 0);

      const { event, decision, adrStarter, planStarter } = await startAndFetchSeeds();

      for (const { frontmatter, slug } of [event, decision, adrStarter, planStarter]) {
        expect(frontmatter.id).toBe(slug);
        expect(frontmatter.date).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/);
        expect(slug.startsWith(frontmatter.date.replace(':', ''))).toBe(true);
        expect(new Date(frontmatter.date).getTime()).toBeGreaterThanOrEqual(startedAt.getTime());
        expect(new Date(frontmatter.date).getTime()).toBeLessThanOrEqual(Date.now());
        expect(frontmatter).not.toHaveProperty('service');
        expect(frontmatter.author).toBe('');
      }
      expect(event.frontmatter.title).toBe('Started using work-diary');
      expect(event.frontmatter.tags).toEqual(['setup']);
      expect(event.body).toContain('Decided to start using work-diary');
    });

    it('seeds the example decision as a note tagged adr that cites the event', async () => {
      const { event, decision } = await startAndFetchSeeds();

      expect(decision.frontmatter).toMatchObject({
        title: 'ADR: Use work-diary to track architectural decisions',
        tags: ['adr', 'tooling', 'process'],
        'source-events': [event.slug],
      });
      for (const field of ['status', 'decision-date', 'superseded-by', 'enhance-instruction']) {
        expect(decision.frontmatter).not.toHaveProperty(field);
      }
      expect(decision.body).toContain('## Context');
      expect(decision.body).toContain('## Decision');
      expect(decision.body).toContain('## Consequences');
    });

    it('seeds ADR and Plan starters holding an outline, a tag and guidance', async () => {
      const { adrStarter, planStarter } = await startAndFetchSeeds();

      expect(adrStarter.frontmatter).toMatchObject({
        title: 'ADR',
        tags: ['adr'],
        'enhance-instruction': ADR_GUIDANCE,
      });
      expect(adrStarter.body).toBe('## Context\n\n## Decision\n\n## Consequences\n\n## Alternatives Considered');
      expect(planStarter.frontmatter).toMatchObject({
        title: 'Plan',
        tags: ['plan'],
        'enhance-instruction': PLAN_GUIDANCE,
      });
      expect(planStarter.body).toBe('## Goal\n\n## Steps\n\n## Risks');
    });

    it("gives a note created from the seeded ADR starter its headings, tag and guidance", async () => {
      const { app, adrStarter } = await startAndFetchSeeds();

      const { body: note } = await supertest(app.getHttpServer())
        .post('/api/entries')
        .send({ type: 'note', title: 'Use a queue', starter: adrStarter.slug })
        .expect(201);

      expect(note.body).toBe(adrStarter.body);
      expect(note.frontmatter.tags).toEqual(['adr']);
      expect(note.frontmatter['enhance-instruction']).toBe(ADR_GUIDANCE);
    });

    it('creates the content root when it does not exist', async () => {
      const parent = contentRoot;
      contentRoot = path.join(parent, 'new-vault');
      process.env.WORK_DIARY_ROOT = contentRoot;

      try {
        await startApp();

        expect(await markdownFiles()).toHaveLength(4);
      } finally {
        // Hand the temp directory back to afterEach so all of it is removed.
        contentRoot = parent;
      }
    });
  });
});
