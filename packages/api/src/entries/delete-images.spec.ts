import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import supertest from 'supertest';
import * as os from 'os';
import * as fs from 'fs/promises';
import * as path from 'path';
import { linkPath, type DeleteCheckDto } from '@work-diary/shared';
import { AppModule } from '../app.module';
import { configureApp } from '../configure-app';

const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex');

const NOTE = '2020-01-02T0900-decided';
const NEIGHBOUR = '2020-01-03T0900-neighbour';
/** Documents of other months. */
const LATER = '2020-02-03T0900-later';
const SNAPSHOT = '2020-02-04T0900-baseline';

describe('the images of a deleted document (HTTP)', () => {
  let contentRoot: string;
  let app: INestApplication;

  beforeEach(async () => {
    contentRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'work-diary-delete-images-'));
    process.env.WORK_DIARY_ROOT = contentRoot;
  });

  afterEach(async () => {
    await app?.close();
    await fs.rm(contentRoot, { recursive: true, force: true });
    delete process.env.WORK_DIARY_ROOT;
  });

  const folderOf = (slug: string) => path.join(contentRoot, slug.slice(0, 4), slug.slice(5, 7));
  const fileOf = (slug: string) => path.join(folderOf(slug), `${slug}.md`);
  const assetOf = (slug: string, name: string) => path.join(folderOf(slug), 'assets', name);
  const exists = (file: string) =>
    fs.access(file).then(
      () => true,
      () => false,
    );
  const has = (slug: string, name: string) => exists(assetOf(slug, name));

  async function seed(slug: string, body: string, fields: string[] = ['type: note']): Promise<void> {
    await fs.mkdir(folderOf(slug), { recursive: true });
    await fs.writeFile(fileOf(slug), ['---', `id: ${slug}`, `title: ${slug}`, ...fields, '---', '', body, ''].join('\n'));
  }

  const snapshot = (slug: string, source: string, body: string) =>
    seed(slug, body, ['type: snapshot', `snapshot-of: ${source}`]);

  async function image(slug: string, name: string, content: Buffer = PNG): Promise<void> {
    await fs.mkdir(path.dirname(assetOf(slug, name)), { recursive: true });
    await fs.writeFile(assetOf(slug, name), content);
  }

  async function startApp(): Promise<void> {
    const fixture = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = configureApp(fixture.createNestApplication());
    await app.init();
  }

  const http = () => supertest(app.getHttpServer());
  const remove = (slug: string) => http().delete(`/api/entries/${slug}`).expect(204);
  const imageCount = async (slug: string) =>
    ((await http().get(`/api/entries/${slug}/delete-check`).expect(200)).body as DeleteCheckDto).imageCount;

  it('are counted by the delete check and removed with it', async () => {
    await seed(NOTE, '![one](./assets/one.png)\n\n![two][ref] and ![again](assets\\one.png)\n\n[ref]: assets/two.png');
    await image(NOTE, 'one.png');
    await image(NOTE, 'two.png');
    await image(NOTE, 'never-linked.png');
    await startApp();

    expect(await imageCount(NOTE)).toBe(2);
    await remove(NOTE);

    expect(await has(NOTE, 'one.png')).toBe(false);
    expect(await has(NOTE, 'two.png')).toBe(false);
    expect(await has(NOTE, 'never-linked.png')).toBe(true);
  });

  it('include those of its snapshots, in whichever month they were taken', async () => {
    await seed(NOTE, '![now](./assets/now.png)');
    await snapshot(SNAPSHOT, NOTE, '![now](./assets/now.png) ![then](./assets/then.png)');
    await image(NOTE, 'now.png');
    await image(SNAPSHOT, 'now.png');
    await image(SNAPSHOT, 'then.png');
    await startApp();

    expect(await imageCount(NOTE)).toBe(3);
    await remove(NOTE);

    expect(await has(NOTE, 'now.png')).toBe(false);
    expect(await has(SNAPSHOT, 'now.png')).toBe(false);
    expect(await has(SNAPSHOT, 'then.png')).toBe(false);
  });

  it('leave those its artifact still links, when a snapshot alone is deleted', async () => {
    await seed(NOTE, '![kept](./assets/kept.png)');
    const sameMonth = '2020-01-04T0900-v1';
    await snapshot(sameMonth, NOTE, '![kept](./assets/kept.png) ![gone](./assets/gone.png)');
    await image(NOTE, 'kept.png');
    await image(NOTE, 'gone.png');
    await startApp();

    expect(await imageCount(sameMonth)).toBe(1);
    await remove(sameMonth);

    expect(await has(NOTE, 'kept.png')).toBe(true);
    expect(await has(NOTE, 'gone.png')).toBe(false);
  });

  it.each([
    ['another document of the month', NEIGHBOUR, '![x](./assets/my%20shot.png)'],
    ['a link without ./ and a backslash', NEIGHBOUR, '![x](<assets\\my shot.png>)'],
    ['a document of another month', LATER, '![x](../01/assets/my%20shot.png)'],
    ['a path through the year', LATER, '![x](<../../2020/01/assets/my shot.png>)'],
    ['a path from another month written encoded', LATER, '![x](..%2F01%2Fassets%2Fmy%20shot.png)'],
    ['a path from the diary root', NEIGHBOUR, 'Saved as 2020/01/assets/my%20shot.png'],
    ['an HTML tag', NEIGHBOUR, '<img src=assets/my%20shot.png>'],
    ['a mention of the bare name', LATER, 'The picture is my shot.png.'],
    ['a link in different capitals', NEIGHBOUR, '![x](./Assets/My%20Shot.PNG)'],
    ['a character reference', NEIGHBOUR, '![x](./assets/my&#32;shot.png)'],
  ])('keep one referred to by %s', async (_name, referrer, body) => {
    await seed(NOTE, '![x](<./assets/my shot.png>)');
    await seed(referrer, body);
    await image(NOTE, 'my shot.png');
    await startApp();

    expect(await imageCount(NOTE)).toBe(0);
    await remove(NOTE);

    expect(await has(NOTE, 'my shot.png')).toBe(true);
  });

  it.each([
    ['little', (text: Buffer) => text],
    ['big', (text: Buffer) => text.swap16()],
  ])('keep one referred to by a file saved as %s-endian UTF-16', async (_order, inOrder) => {
    await seed(NOTE, '![x](./assets/shot.png)');
    await fs.writeFile(path.join(folderOf(NOTE), 'by-hand.md'), inOrder(Buffer.from('\ufeff![x](./assets/shot.png)', 'utf16le')));
    await image(NOTE, 'shot.png');
    await startApp();

    await remove(NOTE);

    expect(await has(NOTE, 'shot.png')).toBe(true);
  });

  it("are not kept by another month's link to its own file of the same name", async () => {
    await seed(NOTE, '![x](./assets/shot.png)');
    await seed(LATER, `![x](./assets/shot.png) and [the note](${linkPath(NOTE).replace('.md', '-other.md')})`);
    await image(NOTE, 'shot.png');
    await image(LATER, 'shot.png');
    await startApp();

    await remove(NOTE);

    expect(await has(NOTE, 'shot.png')).toBe(false);
    expect(await has(LATER, 'shot.png')).toBe(true);
  });

  it('are not kept by a longer name that ends the same way', async () => {
    await seed(NOTE, '![x](./assets/shot.png)');
    await seed(NEIGHBOUR, '![x](./assets/old-shot.png)');
    await image(NOTE, 'shot.png');
    await image(NOTE, 'old-shot.png');
    await startApp();

    await remove(NOTE);

    expect(await has(NOTE, 'shot.png')).toBe(false);
    expect(await has(NOTE, 'old-shot.png')).toBe(true);
  });

  it('leave a linked file that is not an image, and pass over one that is missing', async () => {
    await seed(NOTE, '[spec](./assets/spec.pdf) ![x](./assets/missing.png)');
    await image(NOTE, 'spec.pdf', Buffer.from('%PDF-1.7'));
    await startApp();

    expect(await imageCount(NOTE)).toBe(0);
    await remove(NOTE);

    expect(await has(NOTE, 'spec.pdf')).toBe(true);
  });

  it('are all kept when the delete is refused', async () => {
    await seed(NOTE, '![x](./assets/shot.png)');
    await seed(NEIGHBOUR, `See [it](${linkPath(NOTE)}).`);
    await image(NOTE, 'shot.png');
    await startApp();

    expect(await imageCount(NOTE)).toBe(0);
    await http().delete(`/api/entries/${NOTE}`).expect(409);

    expect(await has(NOTE, 'shot.png')).toBe(true);
  });

  it('are removed even where the frontmatter cannot be parsed', async () => {
    await fs.mkdir(folderOf(NOTE), { recursive: true });
    await fs.writeFile(fileOf(NOTE), '---\ntitle: [unclosed\n---\n\n![x](./assets/shot.png)\n');
    await image(NOTE, 'shot.png');
    await startApp();

    await remove(NOTE);

    expect(await has(NOTE, 'shot.png')).toBe(false);
  });
});
