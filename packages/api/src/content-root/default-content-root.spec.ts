import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { Test } from '@nestjs/testing';
import supertest from 'supertest';
import * as os from 'os';
import * as fs from 'fs/promises';
import * as path from 'path';
import { AppModule } from '../app.module';
import { configureApp } from '../configure-app';

describe('Content root when no path is configured', () => {
  let launchDir: string;
  let packageDir: string;
  let originalEnv: NodeJS.ProcessEnv;

  beforeEach(async () => {
    launchDir = await fs.mkdtemp(path.join(os.tmpdir(), 'work-diary-launch-'));
    packageDir = await fs.mkdtemp(path.join(os.tmpdir(), 'work-diary-package-'));
    originalEnv = { ...process.env };
    delete process.env.WORK_DIARY_ROOT;
    // `npm start` runs the API with its working directory set to the API package.
    vi.spyOn(process, 'cwd').mockReturnValue(packageDir);
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    process.env = originalEnv;
    await fs.rm(launchDir, { recursive: true, force: true });
    await fs.rm(packageDir, { recursive: true, force: true });
  });

  /** Starts the app, creates an entry, and reports which of the two directories received files. */
  async function createEntry(): Promise<{ inLaunchDir: boolean; inPackageDir: boolean }> {
    const moduleFixture = await Test.createTestingModule({ imports: [AppModule] }).compile();
    const app = configureApp(moduleFixture.createNestApplication());
    await app.init();
    try {
      const res = await supertest(app.getHttpServer())
        .post('/api/entries')
        .send({ type: 'note', title: 'Where am I' })
        .expect(201);

      const { slug } = res.body;
      const relative = path.join(slug.substring(0, 4), slug.substring(5, 7), `${slug}.md`);
      const has = (dir: string) =>
        fs.access(path.join(dir, relative)).then(
          () => true,
          () => false,
        );
      return { inLaunchDir: await has(launchDir), inPackageDir: await has(packageDir) };
    } finally {
      await app.close();
    }
  }

  it('uses the folder npm was started from, not the API package folder', async () => {
    process.env.INIT_CWD = launchDir;

    expect(await createEntry()).toEqual({ inLaunchDir: true, inPackageDir: false });
    await expect(fs.readdir(packageDir)).resolves.toEqual([]);
  });

  it('uses the working directory when not started through npm', async () => {
    delete process.env.INIT_CWD;

    expect(await createEntry()).toEqual({ inLaunchDir: false, inPackageDir: true });
  });
});
