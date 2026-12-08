import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { Test, type TestingModule } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import supertest from 'supertest';
import * as os from 'os';
import * as fs from 'fs/promises';
import * as path from 'path';
import { AppModule } from '../app.module';
import { configureApp } from '../configure-app';

describe('EntriesController (HTTP)', () => {
  let app: INestApplication;
  let contentRoot: string;

  beforeAll(async () => {
    contentRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'work-diary-test-'));
    process.env.WORK_DIARY_ROOT = contentRoot;

    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = configureApp(moduleFixture.createNestApplication());
    await app.init();
  });

  afterAll(async () => {
    await app.close();
    await fs.rm(contentRoot, { recursive: true, force: true });
    delete process.env.WORK_DIARY_ROOT;
  });

  // ── POST /api/entries ─────────────────────────────────────────────────────────

  describe('POST /api/entries', () => {
    it('writes a .md file to the correct YYYY/MM/ path under the content root', async () => {
      const res = await supertest(app.getHttpServer())
        .post('/api/entries')
        .send({ type: 'event', title: 'Team standup', author: 'rob' })
        .expect(201);

      const { slug, frontmatter, body } = res.body;

      expect(slug).toMatch(/^\d{4}-\d{2}-\d{2}T\d{4}-team-standup$/);
      expect(frontmatter).toMatchObject({ type: 'event', title: 'Team standup', author: 'rob' });
      expect(body).toBe('');

      const year = slug.substring(0, 4);
      const month = slug.substring(5, 7);
      const filePath = path.join(contentRoot, year, month, `${slug}.md`);
      const raw = await fs.readFile(filePath, 'utf-8');
      expect(raw).toContain('title: Team standup');
      expect(raw).toContain('type: event');
    });

    it('ignores a service value', async () => {
      const res = await supertest(app.getHttpServer())
        .post('/api/entries')
        .send({ type: 'note', title: 'Orders', service: 'orders-api' })
        .expect(201);

      expect(res.body.frontmatter).not.toHaveProperty('service');
      const { slug } = res.body;
      const raw = await fs.readFile(path.join(contentRoot, slug.slice(0, 4), slug.slice(5, 7), `${slug}.md`), 'utf-8');
      expect(raw).not.toContain('service:');

      const read = await supertest(app.getHttpServer()).get(`/api/entries/${slug}`).expect(200);
      expect(read.body.frontmatter).not.toHaveProperty('service');
    });

    it('ignores the fields of the retired adr and plan types', async () => {
      const retired = {
        'decision-date': '2026-11-30',
        'superseded-by': '2026-10-03T1100-newer',
        'related-adrs': ['2026-10-03T1100-older'],
      };
      const res = await supertest(app.getHttpServer())
        .post('/api/entries')
        .send({ type: 'note', title: 'Decided', status: 'accepted', ...retired })
        .expect(201);

      const read = await supertest(app.getHttpServer()).get(`/api/entries/${res.body.slug}`).expect(200);
      expect(read.body.frontmatter.status).toBe('accepted');
      for (const field of Object.keys(retired)) expect(read.body.frontmatter).not.toHaveProperty(field);
    });

    it('writes the body content when provided', async () => {
      const res = await supertest(app.getHttpServer())
        .post('/api/entries')
        .send({ type: 'note', title: 'Quick note', body: 'Remember this.' })
        .expect(201);

      expect(res.body.body).toBe('Remember this.');

      const { slug } = res.body;
      const year = slug.substring(0, 4);
      const month = slug.substring(5, 7);
      const raw = await fs.readFile(path.join(contentRoot, year, month, `${slug}.md`), 'utf-8');
      expect(raw).toContain('Remember this.');
    });
  });

  // ── GET /api/entries/:slug ────────────────────────────────────────────────────

  describe('GET /api/entries/:slug', () => {
    it('returns frontmatter and body of an existing file', async () => {
      const created = await supertest(app.getHttpServer())
        .post('/api/entries')
        .send({ type: 'note', title: 'Architecture notes', body: 'Some content here' })
        .expect(201);

      const { slug } = created.body;

      const res = await supertest(app.getHttpServer())
        .get(`/api/entries/${slug}`)
        .expect(200);

      expect(res.body).toMatchObject({
        slug,
        frontmatter: { type: 'note', title: 'Architecture notes' },
        body: 'Some content here',
      });
    });

    it('returns 404 for a non-existent slug', async () => {
      await supertest(app.getHttpServer())
        .get('/api/entries/2026-01-01T1200-nonexistent-entry')
        .expect(404);
    });
  });

  // ── PUT /api/entries/:slug ────────────────────────────────────────────────────

  describe('PUT /api/entries/:slug', () => {
    it('updates the content of an existing file', async () => {
      const created = await supertest(app.getHttpServer())
        .post('/api/entries')
        .send({ type: 'note', title: 'Draft note', body: 'Initial content' })
        .expect(201);

      const { slug } = created.body;

      const res = await supertest(app.getHttpServer())
        .put(`/api/entries/${slug}`)
        .send({ frontmatter: { title: 'Updated note' }, body: 'Updated content' })
        .expect(200);

      expect(res.body).toMatchObject({
        slug,
        frontmatter: { title: 'Updated note' },
        body: 'Updated content',
      });
    });

    it('keeps the slug and filename when the title changes, and lists and finds the new title', async () => {
      const http = () => supertest(app.getHttpServer());
      const created = await http().post('/api/entries').send({ type: 'note', title: 'Original heading' }).expect(201);
      const { slug } = created.body;

      await http().put(`/api/entries/${slug}`).send({ frontmatter: { title: 'Zebra crossing' }, body: 'x' }).expect(200);

      const folder = path.join(contentRoot, slug.substring(0, 4), slug.substring(5, 7));
      expect(await fs.readFile(path.join(folder, `${slug}.md`), 'utf-8')).toContain('title: Zebra crossing');
      expect((await fs.readdir(folder)).filter((f) => f.includes('zebra'))).toEqual([]);
      const found = await http().get('/api/search?q=zebra').expect(200);
      expect(found.body.items).toMatchObject([{ slug, title: 'Zebra crossing' }]);
      const listed = await http().get('/api/entries').expect(200);
      expect(listed.body).toContainEqual(expect.objectContaining({ slug, title: 'Zebra crossing' }));
    });

    it('returns 404 when updating a non-existent slug', async () => {
      await supertest(app.getHttpServer())
        .put('/api/entries/2026-01-01T1200-does-not-exist')
        .send({ frontmatter: {}, body: '' })
        .expect(404);
    });
  });

  // ── DELETE /api/entries/:slug ─────────────────────────────────────────────────

  describe('DELETE /api/entries/:slug', () => {
    it('removes an existing file and subsequent GET returns 404', async () => {
      const created = await supertest(app.getHttpServer())
        .post('/api/entries')
        .send({ type: 'event', title: 'Entry to delete' })
        .expect(201);

      const { slug } = created.body;

      await supertest(app.getHttpServer())
        .delete(`/api/entries/${slug}`)
        .expect(204);

      await supertest(app.getHttpServer())
        .get(`/api/entries/${slug}`)
        .expect(404);
    });

    it('returns 404 when deleting a non-existent slug', async () => {
      await supertest(app.getHttpServer())
        .delete('/api/entries/2026-01-01T1200-ghost-entry')
        .expect(404);
    });
  });
});
