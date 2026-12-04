import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { Test } from '@nestjs/testing';
import supertest from 'supertest';
import * as os from 'os';
import * as fs from 'fs/promises';
import * as path from 'path';
import { AppModule } from '../app.module';
import { configureApp } from '../configure-app';
import { loadEnv } from './load-env';

describe('Configured content root', () => {
  let projectDir: string;
  let packageDir: string;
  let originalEnv: NodeJS.ProcessEnv;
  let originalArgv: string[];

  beforeEach(async () => {
    projectDir = await fs.mkdtemp(path.join(os.tmpdir(), 'work-diary-project-'));
    packageDir = path.join(projectDir, 'packages', 'api');
    await fs.mkdir(packageDir, { recursive: true });
    originalEnv = { ...process.env };
    originalArgv = process.argv;
    delete process.env.WORK_DIARY_ROOT;
    delete process.env.INIT_CWD;
    // `npm start` and the "Debug API" launch config both run in the API package folder.
    vi.spyOn(process, 'cwd').mockReturnValue(packageDir);
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    process.env = originalEnv;
    process.argv = originalArgv;
    await fs.rm(projectDir, { recursive: true, force: true });
  });

  /** Starts the app, creates an entry, and expects it and the index below `root`. */
  async function expectVaultAt(root: string): Promise<void> {
    const moduleFixture = await Test.createTestingModule({ imports: [AppModule] }).compile();
    const app = configureApp(moduleFixture.createNestApplication());
    await app.init();
    try {
      const res = await supertest(app.getHttpServer())
        .post('/api/entries')
        .send({ type: 'note', title: 'Where am I' })
        .expect(201);

      const { slug } = res.body;
      const file = path.join(root, slug.slice(0, 4), slug.slice(5, 7), `${slug}.md`);
      await expect(fs.access(file)).resolves.toBeUndefined();
      await expect(fs.access(path.join(root, '.work-diary', 'index.db'))).resolves.toBeUndefined();
      await expect(fs.readdir(packageDir)).resolves.toEqual([]);
    } finally {
      await app.close();
    }
  }

  const relativeRoot = path.join('_work-diary', 'content');

  it('resolves a relative WORK_DIARY_ROOT from the folder npm was started from', async () => {
    process.env.INIT_CWD = projectDir;
    process.env.WORK_DIARY_ROOT = relativeRoot;

    await expectVaultAt(path.join(projectDir, relativeRoot));
  });

  it('resolves a relative --root from the folder npm was started from', async () => {
    process.env.INIT_CWD = projectDir;
    process.argv = [...originalArgv, '--root', relativeRoot];

    await expectVaultAt(path.join(projectDir, relativeRoot));
  });

  describe('through a .env file', () => {
    async function writeEnvFile(...lines: string[]): Promise<string> {
      const file = path.join(projectDir, '.env');
      await fs.writeFile(file, lines.join('\r\n'), 'utf-8');
      return file;
    }

    // No INIT_CWD, as under the debugger: only the file's own location can anchor the path.
    it('resolves a relative WORK_DIARY_ROOT from the folder holding the file', async () => {
      loadEnv(await writeEnvFile('# comment', `WORK_DIARY_ROOT=${relativeRoot}`));

      await expectVaultAt(path.join(projectDir, relativeRoot));
    });

    it('does not override a variable that is already set', async () => {
      process.env.WORK_DIARY_ROOT = path.join(projectDir, 'from-shell');

      loadEnv(await writeEnvFile('WORK_DIARY_ROOT=from-file'));

      await expectVaultAt(path.join(projectDir, 'from-shell'));
    });

    it('ignores an empty WORK_DIARY_ROOT', async () => {
      loadEnv(await writeEnvFile('WORK_DIARY_ROOT='));

      expect(process.env.WORK_DIARY_ROOT).toBeUndefined();
    });

    it('does nothing when there is no file', () => {
      expect(() => loadEnv(path.join(projectDir, 'missing.env'))).not.toThrow();
    });
  });
});
