import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import supertest from 'supertest';
import * as os from 'os';
import * as fs from 'fs/promises';
import * as path from 'path';
import { AppModule } from '../app.module';
import { configureApp } from '../configure-app';

describe('PUT /api/entries/:slug/guidance', () => {
  let contentRoot: string;
  let app: INestApplication;

  const SLUG = '2026-10-03T1100-incident';
  const BODY = '## What happened\n\nThe queue restarted.   \n\n\nTwice.\n';

  beforeEach(async () => {
    contentRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'work-diary-guidance-'));
    process.env.WORK_DIARY_ROOT = contentRoot;
    const moduleFixture = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = configureApp(moduleFixture.createNestApplication());
    await app.init();
  });

  afterEach(async () => {
    await app.close();
    await fs.rm(contentRoot, { recursive: true, force: true });
    delete process.env.WORK_DIARY_ROOT;
  });

  const http = () => supertest(app.getHttpServer());
  const fileOf = (slug: string) => path.join(contentRoot, slug.slice(0, 4), slug.slice(5, 7), `${slug}.md`);
  const read = () => fs.readFile(fileOf(SLUG), 'utf-8');

  const file = (frontmatter: string[], eol = '\n') => ['---', ...frontmatter, '---', BODY].join('\n').replace(/\n/g, eol);

  async function write(frontmatter: string[], eol?: string): Promise<void> {
    await fs.mkdir(path.dirname(fileOf(SLUG)), { recursive: true });
    await fs.writeFile(fileOf(SLUG), file(frontmatter, eol), 'utf-8');
  }

  const put = (guidance: unknown, slug = SLUG) => http().put(`/api/entries/${slug}/guidance`).send({ guidance });
  const stored = async () => (await http().get(`/api/entries/${SLUG}`).expect(200)).body.frontmatter['enhance-instruction'];

  // Hand-written: a comment and odd quoting that a rewrite would lose.
  const HEAD = ['# filed by hand', 'type: note', 'title: "Incident"'];
  const TAIL = ['tags: [ops]'];

  it.each(['note', 'starter'])('sets the field on a %s, leaving every other byte of the file', async (type) => {
    const head = ['# filed by hand', `type: ${type}`, 'title: "Incident"', ...TAIL];
    await write(head);

    const res = await put('Keep it blameless.').expect(200);

    expect(res.body.frontmatter['enhance-instruction']).toBe('Keep it blameless.');
    expect(await read()).toBe(file([...head, 'enhance-instruction: "Keep it blameless."']));
  });

  it('writes guidance of several lines as a block, and replaces it where it was', async () => {
    await write([...HEAD, 'enhance-instruction: old', ...TAIL]);

    await put('An incident review: keep it blameless.\n\n- Say "what", not who # really').expect(200);

    expect(await read()).toBe(
      file([...HEAD, 'enhance-instruction: |-', '  An incident review: keep it blameless.', '', '  - Say "what", not who # really', ...TAIL]),
    );
    expect(await stored()).toBe('An incident review: keep it blameless.\n\n- Say "what", not who # really');

    await put('Short.').expect(200);
    expect(await read()).toBe(file([...HEAD, 'enhance-instruction: "Short."', ...TAIL]));
  });

  it.each(['', '  \n\t '])('removes the field when saved empty: %j', async (empty) => {
    await write([...HEAD, 'enhance-instruction: >', '  folded by', '  hand', ...TAIL]);

    const res = await put(empty).expect(200);

    expect(res.body.frontmatter).not.toHaveProperty('enhance-instruction');
    expect(await read()).toBe(file([...HEAD, ...TAIL]));
  });

  it.each(['New.', 'New,\nin two lines.'])('keeps a comment indented under the old value: %j', async (text) => {
    await write([...HEAD, 'enhance-instruction: old', '  # ask the guild', ...TAIL]);

    await put(text).expect(200);

    expect(await read()).toContain('\n  # ask the guild\ntags: [ops]\n');
    expect(await stored()).toBe(text);
  });

  it('keeps Windows line endings', async () => {
    await write(HEAD, '\r\n');

    await put('One\r\nTwo').expect(200);

    expect(await read()).toBe(file([...HEAD, 'enhance-instruction: |-', '  One', '  Two'], '\r\n'));
  });

  it.each(['  indented first line\nthen not', 'a\ttab\n and a separator', "- 'quoted': [yes]", '42', 'true'])(
    'reads back as the text that was saved: %j',
    async (text) => {
      await write(HEAD);

      await put(text).expect(200);

      expect(await stored()).toBe(text.trim());
      expect((await http().get(`/api/entries/${SLUG}`)).body.body).toBe(BODY.trim());
    },
  );

  it('does not touch the file when nothing would change', async () => {
    await write([...HEAD, 'enhance-instruction: >-', '  Same']);
    const before = await read();

    await put('Same\n').expect(200);

    expect(await read()).toBe(before);
  });

  it.each(['event', 'adr', 'plan', 'template', 'snapshot', 'runbook'])('refuses type %s with 400', async (type) => {
    await write([`type: ${type}`, 'title: Incident']);
    const before = await read();

    await put('Guide').expect(400);

    expect(await read()).toBe(before);
  });

  it.each(['note', 'starter'])('refuses an archived %s with 409', async (type) => {
    await write([`type: ${type}`, 'title: Incident', 'archived: true']);
    const before = await read();

    await put('Guide').expect(409);

    expect(await read()).toBe(before);
  });

  it.each([undefined, null, 42, ['a']])('refuses guidance that is not text with 400: %j', async (guidance) => {
    await write([...HEAD, 'enhance-instruction: Old']);
    const before = await read();

    await put(guidance).expect(400);

    expect(await read()).toBe(before);
  });

  it('returns 404 for a slug that no entry has', async () => {
    await put('Guide', '2026-01-01T0000-gone').expect(404);
  });
});
