import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import supertest from 'supertest';
import * as os from 'os';
import * as fs from 'fs/promises';
import * as path from 'path';
import { AppModule } from '../app.module';
import { configureApp } from '../configure-app';

describe('Snapshots (HTTP)', () => {
  let contentRoot: string;
  let app: INestApplication;

  const ADR = '2026-10-03T1100-decided';
  const BODY = '## Context\n\nWhy we chose it.\n\n## Decision\n\nUse it.';

  beforeEach(async () => {
    contentRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'work-diary-snap-'));
    process.env.WORK_DIARY_ROOT = contentRoot;
    const fixture = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = configureApp(fixture.createNestApplication());
    await app.init();
  });

  afterEach(async () => {
    await app?.close();
    await fs.rm(contentRoot, { recursive: true, force: true });
    delete process.env.WORK_DIARY_ROOT;
  });

  const http = () => supertest(app.getHttpServer());
  const fileOf = (slug: string) => path.join(contentRoot, slug.slice(0, 4), slug.slice(5, 7), `${slug}.md`);

  async function seedAdr(body = BODY): Promise<void> {
    await fs.mkdir(path.dirname(fileOf(ADR)), { recursive: true });
    await fs.writeFile(
      fileOf(ADR),
      ['---', `id: ${ADR}`, "date: '2026-10-03T11:00'", 'type: adr', 'title: Decided', 'tags: [a]', "author: ''", 'status: accepted', '---', '', body, ''].join('\n'),
    );
  }

  const save = (title: string, slug = ADR) => http().post(`/api/entries/${slug}/snapshots`).send({ title });

  describe('saving', () => {
    it('writes a snapshot file with the frozen body and an Annotations section', async () => {
      await seedAdr();
      const res = await save('Pre-launch baseline').expect(201);

      expect(res.body.frontmatter).toMatchObject({
        type: 'snapshot',
        title: 'Pre-launch baseline',
        'snapshot-of': ADR,
        tags: ['a'],
      });
      expect(res.body.frontmatter['snapshot-date']).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(res.body.body).toBe(`${BODY}\n\n## Annotations`);
      expect(res.body.slug).toMatch(/^\d{4}-\d{2}-\d{2}T\d{4}-pre-launch-baseline/);

      const onDisk = await fs.readFile(fileOf(res.body.slug), 'utf-8');
      expect(onDisk).toContain('type: snapshot');
      expect(onDisk).toContain(`snapshot-of: ${ADR}`);
    });

    it('does not collide when two snapshots share a title and minute', async () => {
      await seedAdr();
      const a = await save('Same').expect(201);
      const b = await save('Same').expect(201);
      expect(b.body.slug).not.toBe(a.body.slug);
    });

    it('400s without a title, 404s for an unknown artifact, 400s for events and snapshots', async () => {
      await seedAdr();
      await save('  ').expect(400);
      await save('x', '2026-01-01T0000-nope').expect(404);
      const snap = await save('A snapshot').expect(201);
      await save('of a snapshot', snap.body.slug).expect(400);
      const event = await http().post('/api/entries').send({ type: 'event', title: 'An event' }).expect(201);
      await save('of an event', event.body.slug).expect(400);
    });
  });

  describe('version history', () => {
    it('lists the artifact’s snapshots newest first, and only its own', async () => {
      await seedAdr();
      const first = await save('First').expect(201);
      // Backdate so ordering is by date, not by call order.
      const raw = await fs.readFile(fileOf(first.body.slug), 'utf-8');
      await fs.writeFile(fileOf(first.body.slug), raw.replace(/date: .*\n/, "date: '2026-01-01T10:00'\n"));
      // The watcher re-indexes the edit asynchronously.
      await vi.waitFor(async () => {
        const history = await http().get(`/api/entries/${ADR}/snapshots`).expect(200);
        expect(history.body.find((e: { slug: string }) => e.slug === first.body.slug).date).toBe('2026-01-01T10:00');
      });
      const second = await save('Second').expect(201);

      const other = await http().post('/api/entries').send({ type: 'note', title: 'Other' }).expect(201);
      await save('Other snap', other.body.slug).expect(201);

      const res = await http().get(`/api/entries/${ADR}/snapshots`).expect(200);
      expect(res.body.map((s: { title: string }) => s.title)).toEqual(['Second', 'First']);
      expect(res.body[0].slug).toBe(second.body.slug);
    });

    it('404s for an unknown artifact', async () => {
      await http().get('/api/entries/2026-01-01T0000-nope/snapshots').expect(404);
    });
  });

  describe('visibility', () => {
    it('never lists a snapshot or finds it in search, even when asked to', async () => {
      await seedAdr();
      const snap = await save('Hidden baseline').expect(201);

      for (const query of [{}, { include: 'snapshots' }]) {
        const list = await http().get('/api/entries').query(query).expect(200);
        // First-run seed entries are listed too.
        expect(list.body.map((e: { slug: string }) => e.slug)).toContain(ADR);
        expect(list.body.map((e: { type: string }) => e.type)).not.toContain('snapshot');
        const search = await http().get('/api/search').query({ q: 'chose', ...query }).expect(200);
        expect(search.body.items.map((e: { slug: string }) => e.slug)).toEqual([ADR]);
        expect(search.body.total).toBe(1);
      }
      const byType = await http().get('/api/search').query({ type: 'snapshot' }).expect(200);
      expect(byType.body).toEqual({ items: [], total: 0 });

      const opened = await http().get(`/api/entries/${snap.body.slug}`).expect(200);
      expect(opened.body.frontmatter).toMatchObject({ type: 'snapshot', tags: ['a'] });
    });

    it('indexes a snapshot with no tags, so a tag only it carries matches nothing', async () => {
      await seedAdr();
      const snap = await save('Tagged baseline').expect(201);
      await http().put(`/api/entries/${ADR}/tags`).send({ tags: ['b'] }).expect(200);

      const history = await http().get(`/api/entries/${ADR}/snapshots`).expect(200);
      expect(history.body).toMatchObject([{ slug: snap.body.slug, tags: [] }]);
      const facets = await http().get('/api/facets').expect(200);
      const inUse = facets.body.tags.map((tag: { value: string }) => tag.value);
      expect(inUse).toContain('b');
      expect(inUse).not.toContain('a');
      const byTag = await http().get('/api/search').query({ tags: 'a' }).expect(200);
      expect(byTag.body).toEqual({ items: [], total: 0 });
    });
  });

  describe('editing a snapshot', () => {
    const put = (slug: string, body: string, frontmatter: object = {}) =>
      http().put(`/api/entries/${slug}`).send({ frontmatter, body });

    it('accepts changes to the Annotations section', async () => {
      await seedAdr();
      const snap = await save('Baseline').expect(201);
      const res = await put(snap.body.slug, `${BODY}

## Annotations

Why this mattered.`).expect(200);
      expect(res.body.body).toBe(`${BODY}

## Annotations

Why this mattered.`);
    });

    it('refuses to change the frozen body, or to drop the Annotations heading, leaving the file as it was', async () => {
      await seedAdr();
      const snap = await save('Baseline').expect(201);
      const before = await fs.readFile(fileOf(snap.body.slug), 'utf-8');

      await put(snap.body.slug, `Tampered.

## Annotations

note`).expect(400);
      await put(snap.body.slug, BODY).expect(400);
      expect(await fs.readFile(fileOf(snap.body.slug), 'utf-8')).toBe(before);
    });

    it('refuses to change which artifact it is of, its type, or its snapshot date', async () => {
      await seedAdr();
      const snap = await save('Baseline').expect(201);
      for (const frontmatter of [{ 'snapshot-of': 'elsewhere' }, { type: 'note' }, { 'snapshot-date': '2000-01-01' }]) {
        await put(snap.body.slug, snap.body.body, frontmatter).expect(400);
      }
    });

    it('still lets the snapshot title change', async () => {
      await seedAdr();
      const snap = await save('Baseline').expect(201);
      await put(snap.body.slug, snap.body.body, { title: 'Renamed' }).expect(200);
    });
  });

  describe('restoring', () => {
    it('backs up the live artifact first, then overwrites it with the frozen body', async () => {
      await seedAdr();
      const snap = await save('Baseline').expect(201);
      // The snapshot's annotations must not leak into the restored artifact.
      await http()
        .put(`/api/entries/${snap.body.slug}`)
        .send({ frontmatter: {}, body: `${snap.body.body}\n\nWhy this mattered.` })
        .expect(200);
      await http().put(`/api/entries/${ADR}`).send({ frontmatter: {}, body: 'Totally rewritten.' }).expect(200);

      const res = await http().post(`/api/entries/${snap.body.slug}/restore`).expect(201);
      expect(res.body.slug).toBe(ADR);
      expect(res.body.body).toBe(BODY);

      const live = await http().get(`/api/entries/${ADR}`).expect(200);
      expect(live.body.body).toBe(BODY);
      expect(live.body.frontmatter).toMatchObject({ type: 'adr', id: ADR, status: 'accepted' });

      const history = await http().get(`/api/entries/${ADR}/snapshots`).expect(200);
      const backup = history.body.find((s: { title: string }) => s.title.startsWith('Pre-restore backup'));
      expect(backup.title).toMatch(/^Pre-restore backup \d{4}-\d{2}-\d{2} \d{2}:\d{2}$/);
      const backupEntry = await http().get(`/api/entries/${backup.slug}`).expect(200);
      expect(backupEntry.body.body).toBe('Totally rewritten.\n\n## Annotations');
    });

    it('restores tags from the snapshot, keeping the artifact title', async () => {
      await seedAdr();
      const snap = await save('Baseline').expect(201);
      await http().put(`/api/entries/${ADR}`).send({ frontmatter: { title: 'Renamed', tags: ['z'] }, body: 'x' }).expect(200);

      await http().post(`/api/entries/${snap.body.slug}/restore`).expect(201);
      const live = await http().get(`/api/entries/${ADR}`).expect(200);
      expect(live.body.frontmatter).toMatchObject({ title: 'Renamed', tags: ['a'] });
    });

    it('changes nothing when the source artifact is gone, and rejects non-snapshots', async () => {
      await seedAdr();
      const snap = await save('Baseline').expect(201);
      await fs.rm(fileOf(ADR));
      await http().post(`/api/entries/${snap.body.slug}/restore`).expect(404);
      const files = await fs.readdir(contentRoot, { recursive: true });
      expect(files.filter((file) => file.includes('pre-restore'))).toEqual([]);
      const note = await http().post('/api/entries').send({ type: 'note', title: 'N' }).expect(201);
      await http().post(`/api/entries/${note.body.slug}/restore`).expect(400);
    });
  });
});
