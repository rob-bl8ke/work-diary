import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import supertest from 'supertest';
import * as os from 'os';
import * as fs from 'fs/promises';
import * as path from 'path';
import { AppModule } from './app.module';
import { configureApp } from './configure-app';

describe('API paths', () => {
  let contentRoot: string;
  let app: INestApplication;

  beforeAll(async () => {
    contentRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'work-diary-paths-'));
    process.env.WORK_DIARY_ROOT = contentRoot;
    const fixture = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = configureApp(fixture.createNestApplication());
    await app.init();
  });

  afterAll(async () => {
    await app.close();
    await fs.rm(contentRoot, { recursive: true, force: true });
    delete process.env.WORK_DIARY_ROOT;
  });

  const http = () => supertest(app.getHttpServer());

  it.each(['/entries', '/search', '/facets', '/ai/status'])('serves %s only under /api', async (route) => {
    await http().get(`/api${route}`).expect(200);
    await http().get(route).expect(404);
  });

  it('serves an entry and its sub-routes only under /api', async () => {
    const { body } = await http().post('/api/entries').send({ type: 'note', title: 'Where it lives' }).expect(201);

    for (const route of [`/entries/${body.slug}`, `/entries/${body.slug}/links`, `/entries/${body.slug}/snapshots`]) {
      await http().get(`/api${route}`).expect(200);
      await http().get(route).expect(404);
    }
    await http().post('/entries').send({ type: 'note', title: 'Old address' }).expect(404);
    await http().post(`/ai/enhance/${body.slug}`).expect(404);
  });
});
