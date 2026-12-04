import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import supertest from 'supertest';
import * as os from 'os';
import * as fs from 'fs/promises';
import * as path from 'path';
import type { EntryLinksDto } from '@work-diary/shared';
import { AppModule } from '../app.module';
import { configureApp } from '../configure-app';

describe('Links in document bodies (HTTP)', () => {
  let contentRoot: string;
  let app: INestApplication;

  const TARGET = '2026-10-02T1430-decided-on-react';
  const NOTE = '2026-11-04T1200-a-note';
  const EVENT = '2025-12-01T0900-an-event';
  const GONE = '2026-01-01T0000-deleted';
  const LINK = `[Decided on React](../../2026/10/${TARGET}.md)`;

  beforeEach(async () => {
    contentRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'work-diary-body-links-'));
    process.env.WORK_DIARY_ROOT = contentRoot;
  });

  afterEach(async () => {
    await app?.close();
    await fs.rm(contentRoot, { recursive: true, force: true });
    delete process.env.WORK_DIARY_ROOT;
  });

  const fileOf = (slug: string) => path.join(contentRoot, slug.slice(0, 4), slug.slice(5, 7), `${slug}.md`);

  async function writeEntry(slug: string, type: string, body: string, extra: string[] = []): Promise<void> {
    await fs.mkdir(path.dirname(fileOf(slug)), { recursive: true });
    const date = `${slug.slice(0, 10)}T${slug.slice(11, 13)}:${slug.slice(13, 15)}`;
    const lines = ['---', `id: ${slug}`, `date: '${date}'`, `type: ${type}`, `title: ${slug}`, ...extra, '---', '', body, ''];
    await fs.writeFile(fileOf(slug), lines.join('\n'));
  }

  async function startApp(): Promise<void> {
    const moduleFixture = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = configureApp(moduleFixture.createNestApplication());
    await app.init();
  }

  async function linksOf(slug: string): Promise<EntryLinksDto> {
    const res = await supertest(app.getHttpServer()).get(`/api/entries/${slug}/links`).expect(200);
    return res.body as EntryLinksDto;
  }

  const referrers = async (slug: string) => (await linksOf(slug)).referencedIn.map((e) => e.slug);

  it('lists artifacts and events that link to an entry, newest first', async () => {
    await writeEntry(TARGET, 'adr', 'body');
    await writeEntry(NOTE, 'note', `See ${LINK}.`);
    await writeEntry(EVENT, 'event', `See ${LINK}.`);
    await startApp();

    expect(await referrers(TARGET)).toEqual([NOTE, EVENT]);
  });

  it.each([
    ['a same-folder path', `[x](${TARGET}.md)`],
    ['a fragment', `[x](../../2026/10/${TARGET}.md#decision)`],
    ['a reference-style link', `[x][ref]\n\n[ref]: ../../2026/10/${TARGET}.md`],
    ['a link in a table', `| a |\n| - |\n| ${LINK} |`],
    ['a link in a list item', `- one\n\n    ${LINK}`],
    ['an indented footnote paragraph', `Text[^1]\n\n[^1]: Note.\n\n    ${LINK}`],
  ])('counts %s', async (_name, body) => {
    await writeEntry(TARGET, 'adr', 'body');
    await writeEntry(NOTE, 'note', body);
    await startApp();

    expect(await referrers(TARGET)).toEqual([NOTE]);
  });

  it.each([
    ['a code span', `\`${LINK}\``],
    ['a fenced code block', `\`\`\`\n${LINK}\n\`\`\``],
    ['an indented code block', `Text

    ${LINK}`],
    ['an HTML comment', `<!-- ${LINK} -->`],
    ['an image', `!${LINK}`],
    ['a web address', `[x](https://example.com/${TARGET}.md)`],
    ['a path from the root', `[x](/2026/10/${TARGET}.md)`],
    ['an unused definition', `[ref]: ../../2026/10/${TARGET}.md`],
  ])('does not count %s', async (_name, body) => {
    await writeEntry(TARGET, 'adr', 'body');
    await writeEntry(NOTE, 'note', body);
    await startApp();

    expect(await referrers(TARGET)).toEqual([]);
  });

  it('does not count links in snapshots, or self-links', async () => {
    await writeEntry(TARGET, 'adr', `Me: ${LINK}`);
    await writeEntry(NOTE, 'snapshot', LINK, [`snapshot-of: ${TARGET}`]);
    await startApp();

    expect(await referrers(TARGET)).toEqual([]);
  });

  it('lists a document that both cites and links an event once', async () => {
    await writeEntry(EVENT, 'event', 'body');
    await writeEntry(NOTE, 'note', `[a](../../2025/12/${EVENT}.md) [b](../../2025/12/${EVENT}.md)`, [`source-events: [${EVENT}]`]);
    await startApp();

    expect(await referrers(EVENT)).toEqual([NOTE]);
  });

  it('does not make a body link a source event', async () => {
    await writeEntry(EVENT, 'event', 'body');
    await writeEntry(NOTE, 'note', `[a](../../2025/12/${EVENT}.md)`);
    await startApp();

    expect((await linksOf(NOTE)).sourceEvents).toEqual([]);
  });

  it('follows links added and removed outside the app', async () => {
    await writeEntry(TARGET, 'adr', 'body');
    await writeEntry(NOTE, 'note', 'nothing yet');
    await startApp();

    await writeEntry(NOTE, 'note', LINK);
    await vi.waitFor(async () => expect(await referrers(TARGET)).toEqual([NOTE]));
    // The watcher folds together changes to one file made within 50ms.
    await new Promise((resolve) => setTimeout(resolve, 100));
    await writeEntry(NOTE, 'note', 'removed again');
    await vi.waitFor(async () => expect(await referrers(TARGET)).toEqual([]));
  });

  it('reports the linked documents that do not exist, once each', async () => {
    await writeEntry(TARGET, 'adr', 'body');
    const missing = `[gone](../../2026/01/${GONE}.md)`;
    await writeEntry(NOTE, 'note', `${LINK} ${missing} ${missing} \`[c](2026-01-01T0000-in-code.md)\``);
    await writeEntry(EVENT, 'snapshot', missing, [`snapshot-of: ${NOTE}`]);
    await startApp();

    expect((await linksOf(NOTE)).brokenLinks).toEqual([GONE]);
    expect((await linksOf(EVENT)).brokenLinks).toEqual([GONE]);
    expect((await linksOf(TARGET)).brokenLinks).toEqual([]);
  });
});
