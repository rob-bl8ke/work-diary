import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import supertest from 'supertest';
import * as os from 'os';
import * as fs from 'fs/promises';
import * as path from 'path';
import { AppModule } from '../app.module';
import { configureApp } from '../configure-app';

const MARKER = '__workDiaryExecuted';

/** Frontmatter that sets a global if anything evaluates it. */
const javascriptDocument = (language: string) =>
  `---${language}\n{ title: (globalThis.${MARKER} = 'ran') }\n---\nafter`;

const executed = () => (globalThis as Record<string, unknown>)[MARKER] !== undefined;

describe('JavaScript frontmatter (HTTP)', () => {
  let contentRoot: string;
  let app: INestApplication;

  beforeEach(async () => {
    contentRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'work-diary-safety-'));
    process.env.WORK_DIARY_ROOT = contentRoot;
    delete (globalThis as Record<string, unknown>)[MARKER];
    const moduleFixture = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = configureApp(moduleFixture.createNestApplication());
    await app.init();
  });

  afterEach(async () => {
    await app.close();
    await fs.rm(contentRoot, { recursive: true, force: true });
    delete process.env.WORK_DIARY_ROOT;
  });

  async function createNote(body: string): Promise<string> {
    const res = await supertest(app.getHttpServer())
      .post('/api/entries')
      .send({ type: 'note', title: 'Safety', body })
      .expect(201);
    return res.body.slug;
  }

  async function expectStoredAsText(slug: string, body: string): Promise<void> {
    const res = await supertest(app.getHttpServer()).get(`/api/entries/${slug}`).expect(200);
    expect(res.body.body).toBe(body);
    expect(res.body.frontmatter.title).toBe('Safety');
    expect(executed()).toBe(false);
  }

  it.each(['js', 'javascript', 'JS'])(
    'stores a POST body opening with ---%s as text without running it',
    async (language) => {
      const body = javascriptDocument(language);

      const slug = await createNote(body);

      await expectStoredAsText(slug, body);
    },
  );

  it('stores a PUT body opening with ---js as text without running it', async () => {
    const slug = await createNote('harmless');
    const body = javascriptDocument('js');

    await supertest(app.getHttpServer())
      .put(`/api/entries/${slug}`)
      .send({ frontmatter: {}, body })
      .expect(200);

    await expectStoredAsText(slug, body);
  });

  it('keeps a body that has its own YAML block out of the real frontmatter', async () => {
    const body = '---\ntitle: Smuggled\n---\nafter';

    const slug = await createNote(body);

    await expectStoredAsText(slug, body);
  });

  it.each(['get', 'put'] as const)(
    'does not run a file on disk when it is the target of a %s',
    async (method) => {
      const slug = '2025-01-01T0800-planted';
      await fs.mkdir(path.join(contentRoot, '2025', '01'), { recursive: true });
      await fs.writeFile(
        path.join(contentRoot, '2025', '01', `${slug}.md`),
        javascriptDocument('js'),
      );

      const res = await supertest(app.getHttpServer())
        [method](`/api/entries/${slug}`)
        .send(method === 'put' ? { frontmatter: {}, body: 'replaced' } : undefined);

      expect(res.status).toBeGreaterThanOrEqual(400);
      expect(executed()).toBe(false);
    },
  );
});
