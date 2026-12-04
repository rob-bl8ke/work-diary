import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { Test } from '@nestjs/testing';
import { NotFoundException, type INestApplication } from '@nestjs/common';
import supertest from 'supertest';
import * as os from 'os';
import * as fs from 'fs/promises';
import * as path from 'path';
import { AppModule } from '../app.module';
import { configureApp } from '../configure-app';
import { EntriesService } from './entries.service';

const SECRET = '---\ntitle: Secret\n---\nTOP SECRET\n';

// Used as a path, either slug names secret.md in the folder above the content root.
const ESCAPING_SLUGS = [
  ['forward slashes', 'xxxx-xx/../../../../secret'],
  // A separator only on Windows.
  ['backslashes', 'xxxx-xx\\..\\..\\..\\..\\secret'],
];

describe('Entry slugs cannot reach outside the content root', () => {
  let sandbox: string;
  let contentRoot: string;
  let outsideFile: string;
  let app: INestApplication;
  let originalRoot: string | undefined;

  beforeEach(async () => {
    sandbox = await fs.mkdtemp(path.join(os.tmpdir(), 'work-diary-slug-'));
    contentRoot = path.join(sandbox, 'vault');
    outsideFile = path.join(sandbox, 'secret.md');
    await fs.mkdir(contentRoot);
    await fs.writeFile(outsideFile, SECRET, 'utf-8');
    originalRoot = process.env.WORK_DIARY_ROOT;
    process.env.WORK_DIARY_ROOT = contentRoot;

    const moduleFixture = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = configureApp(moduleFixture.createNestApplication());
    await app.init();
  });

  afterEach(async () => {
    await app.close();
    if (originalRoot === undefined) delete process.env.WORK_DIARY_ROOT;
    else process.env.WORK_DIARY_ROOT = originalRoot;
    await fs.rm(sandbox, { recursive: true, force: true });
  });

  const urlFor = (slug: string) => `/api/entries/${encodeURIComponent(slug)}`;
  const outsideContent = () => fs.readFile(outsideFile, 'utf-8');

  describe.each(ESCAPING_SLUGS)('through %s', (_name, slug) => {
    it('GET returns 404 and none of the file', async () => {
      const res = await supertest(app.getHttpServer()).get(urlFor(slug));

      expect(res.text).not.toContain('TOP SECRET');
      expect(res.status).toBe(404);
    });

    it('PUT returns 404 and leaves the file as it was', async () => {
      const res = await supertest(app.getHttpServer())
        .put(urlFor(slug))
        .send({ frontmatter: {}, body: 'overwritten' });

      await expect(outsideContent()).resolves.toBe(SECRET);
      expect(res.status).toBe(404);
    });

    it('DELETE returns 404 and keeps the file', async () => {
      const res = await supertest(app.getHttpServer()).delete(urlFor(slug));

      await expect(outsideContent()).resolves.toBe(SECRET);
      expect(res.status).toBe(404);
    });

    it('delete-check returns 404', async () => {
      await supertest(app.getHttpServer()).get(`${urlFor(slug)}/delete-check`).expect(404);
    });

    it('readRaw reports the entry as not found', async () => {
      await expect(app.get(EntriesService).readRaw(slug)).rejects.toThrow(NotFoundException);
    });
  });

  it('GET returns 404 for a slug with a leading dot, even if such a file exists', async () => {
    // Where the slug ".hidden-note" resolves to if used as a path.
    const dir = path.join(contentRoot, '.hid', 'en');
    await fs.mkdir(dir, { recursive: true });
    await fs.writeFile(path.join(dir, '.hidden-note.md'), SECRET, 'utf-8');

    await supertest(app.getHttpServer()).get(urlFor('.hidden-note')).expect(404);
  });

  it('GET returns 404 for a slug containing NUL', async () => {
    await supertest(app.getHttpServer()).get('/api/entries/2026-01-01T1200-a%00b').expect(404);
  });

  it.each([
    '../../../../secret',
    '..\\..\\..\\..\\secret',
    '/etc/passwd',
    'C:\\secret',
    '..',
    'nul\0byte',
  ])('POST writes inside the content root for the title %j', async (title) => {
    const res = await supertest(app.getHttpServer())
      .post('/api/entries')
      // Slug and options are chosen by the server; extra fields must not change them.
      .send({ type: 'note', title, slug: '../escape', slugTitle: '../escape' })
      .expect(201);

    const { slug } = res.body;
    expect(slug).toMatch(/^\d{4}-\d{2}-\d{2}T\d{4}-[a-z0-9-]*$/);
    const file = path.join(contentRoot, slug.slice(0, 4), slug.slice(5, 7), `${slug}.md`);
    await expect(fs.access(file)).resolves.toBeUndefined();
    await expect(outsideContent()).resolves.toBe(SECRET);
    await expect(fs.readdir(sandbox)).resolves.toEqual(['secret.md', 'vault']);
  });
});
