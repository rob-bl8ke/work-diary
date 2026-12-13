import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import supertest from 'supertest';
import * as os from 'os';
import * as fs from 'fs/promises';
import * as path from 'path';
import { AppModule } from '../app.module';
import { configureApp } from '../configure-app';

const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex');
const OTHER_PNG = Buffer.from('89504e470d0a1a0a0000000d49444154', 'hex');

/** Documents of months long past, so that whatever is made now lands in another one. */
const NOTE = '2020-01-02T0900-decided';
const SNAPSHOT = '2020-02-03T0900-baseline';
const STARTER = '2020-03-04T0900-incident-review';

describe('the images of a copied body', () => {
  let contentRoot: string;
  let app: INestApplication;

  beforeEach(async () => {
    contentRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'work-diary-copies-'));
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
  const folderOf = (slug: string) => path.join(contentRoot, slug.slice(0, 4), slug.slice(5, 7));
  const assetOf = (slug: string, name: string) => path.join(folderOf(slug), 'assets', name);
  const assetsOf = async (slug: string) => (await fs.readdir(path.join(folderOf(slug), 'assets')).catch(() => [])).sort();

  async function seed(slug: string, body: string, fields: string[] = ['type: note']): Promise<void> {
    await fs.mkdir(folderOf(slug), { recursive: true });
    await fs.writeFile(
      path.join(folderOf(slug), `${slug}.md`),
      ['---', `id: ${slug}`, 'title: Seeded', ...fields, '---', '', body, ''].join('\n'),
    );
  }

  async function image(slug: string, name: string, content: Buffer = PNG): Promise<void> {
    await fs.mkdir(path.dirname(assetOf(slug, name)), { recursive: true });
    await fs.writeFile(assetOf(slug, name), content);
  }

  /** Each way of copying a body: given what it links, makes the copy and says what was written. */
  const ways = [
    {
      way: 'saving a snapshot',
      source: NOTE,
      async copy(body: string) {
        await seed(NOTE, body);
        const res = await http().post(`/api/entries/${NOTE}/snapshots`).send({ title: 'Baseline' }).expect(201);
        return { slug: res.body.slug as string, body: (res.body.body as string).replace(/\n\n## Annotations$/, '') };
      },
      /** Where the copy will land, known before it is made. */
      target: () => thisMonthPrefix(),
    },
    {
      way: 'restoring a snapshot',
      source: SNAPSHOT,
      async copy(body: string) {
        await seed(NOTE, 'Since rewritten.');
        await seed(SNAPSHOT, `${body}\n\n## Annotations`, ['type: snapshot', `snapshot-of: ${NOTE}`, 'tags: []']);
        const res = await http().post(`/api/entries/${SNAPSHOT}/restore`).expect(201);
        return { slug: res.body.slug as string, body: res.body.body as string };
      },
      target: () => NOTE,
    },
    {
      way: 'creating a note from a starter',
      source: STARTER,
      async copy(body: string) {
        await seed(STARTER, body, ['type: starter']);
        const res = await http().post('/api/entries').send({ type: 'note', title: 'Outage', starter: STARTER }).expect(201);
        return { slug: res.body.slug as string, body: res.body.body as string };
      },
      target: () => thisMonthPrefix(),
    },
  ];

  /** The start of a slug of the current month, which picks the folder new documents are written to. */
  function thisMonthPrefix(): string {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  }

  describe.each(ways)('$way', ({ source, copy, target }) => {
    it('copies the images the body links, leaving the links as written', async () => {
      await image(source, 'shot.png');
      await image(source, 'flow chart.png', OTHER_PNG);
      await image(source, 'unused.png');
      const body = [
        '![A shot](./assets/shot.png "The shot")',
        '![Flow][flow] and [full size](assets\\shot.png)',
        '[flow]: ./assets/flow%20chart.png',
      ].join('\n\n');

      const made = await copy(body);

      expect(made.body).toBe(body);
      expect(await assetsOf(made.slug)).toEqual(['flow chart.png', 'shot.png']);
      expect(await fs.readFile(assetOf(made.slug, 'shot.png'))).toEqual(PNG);
      expect(await fs.readFile(assetOf(made.slug, 'flow chart.png'))).toEqual(OTHER_PNG);
      expect(await assetsOf(source)).toEqual(['flow chart.png', 'shot.png', 'unused.png']);
    });

    it('reuses an identical file already there', async () => {
      await image(source, 'shot.png');
      await image(target(), 'shot.png');

      const made = await copy('![A shot](./assets/shot.png)');

      expect(made.body).toBe('![A shot](./assets/shot.png)');
      expect(await assetsOf(made.slug)).toEqual(['shot.png']);
    });

    it('renames rather than overwrites a different file of the name, and rewrites only those links', async () => {
      await image(source, 'shot.png');
      await image(source, 'other.png');
      await image(target(), 'shot.png', OTHER_PNG);

      const made = await copy(
        [
          '![shot.png](./assets/shot.png "./assets/shot.png") ![kept](./assets/other.png)',
          '> [![again](assets/shot.png)](./assets/shot.png)',
          '[ref]: <./assets/shot.png> "shot"',
          'Not a link: `![](./assets/shot.png)`',
        ].join('\n\n'),
      );

      expect(made.body).toBe(
        [
          '![shot.png](./assets/shot-2.png "./assets/shot.png") ![kept](./assets/other.png)',
          '> [![again](./assets/shot-2.png)](./assets/shot-2.png)',
          '[ref]: <./assets/shot-2.png> "shot"',
          'Not a link: `![](./assets/shot.png)`',
        ].join('\n\n'),
      );
      expect(await fs.readFile(assetOf(made.slug, 'shot.png'))).toEqual(OTHER_PNG);
      expect(await fs.readFile(assetOf(made.slug, 'shot-2.png'))).toEqual(PNG);
    });

    it('leaves the link to a missing image broken and still succeeds', async () => {
      await image(source, 'here.png');
      await fs.mkdir(assetOf(source, 'folder.png'), { recursive: true });
      const body = '![gone](./assets/gone.png) ![folder](./assets/folder.png) ![here](./assets/here.png)';

      const made = await copy(body);

      expect(made.body).toBe(body);
      expect(await assetsOf(made.slug)).toEqual(['here.png']);
    });
  });
});
