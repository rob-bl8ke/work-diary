import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import supertest from 'supertest';
import * as http from 'http';
import type { AddressInfo } from 'net';
import * as os from 'os';
import * as fs from 'fs/promises';
import * as path from 'path';
import { AppModule } from '../app.module';
import { configureApp } from '../configure-app';

const SOURCE = '@startuml\nAlice -> Bob: héllo\n@enduml';
const SVG = '<svg xmlns="http://www.w3.org/2000/svg"><text>drawn</text></svg>';

type Reply = (res: http.ServerResponse) => void;

const drawn: Reply = (res) => {
  res.writeHead(200, { 'Content-Type': 'image/svg+xml', 'Cache-Control': 'public, max-age=432000' });
  res.end(SVG);
};

/** A stand-in for the PlantUML server, which records what reaches it. */
async function standIn() {
  const received: { method?: string; url?: string; contentType?: string; body: string }[] = [];
  const behaviour = { reply: drawn };
  const server = http.createServer(async (req, res) => {
    let body = '';
    req.setEncoding('utf-8');
    for await (const chunk of req) body += chunk;
    received.push({ method: req.method, url: req.url, contentType: req.headers['content-type'], body });
    behaviour.reply(res);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  const close = async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  };
  return { url: `http://127.0.0.1:${port}`, port, received, behaviour, close };
}

describe('POST /api/plantuml/svg', () => {
  let contentRoot: string;
  let app: INestApplication;
  let plantuml: Awaited<ReturnType<typeof standIn>>;
  let originalEnv: NodeJS.ProcessEnv;

  beforeEach(async () => {
    contentRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'work-diary-plantuml-'));
    originalEnv = { ...process.env };
    // A developer's own settings must not reach the tests.
    for (const name of Object.keys(process.env)) {
      if (name.startsWith('WORK_DIARY_')) delete process.env[name];
    }
    process.env.WORK_DIARY_ROOT = contentRoot;
    plantuml = await standIn();
    process.env.WORK_DIARY_PLANTUML_URL = plantuml.url;
    const fixture = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = configureApp(fixture.createNestApplication());
    await app.init();
  });

  afterEach(async () => {
    await app.close();
    await plantuml.close();
    process.env = originalEnv;
    await fs.rm(contentRoot, { recursive: true, force: true });
  });

  const post = () => supertest(app.getHttpServer()).post('/api/plantuml/svg');
  const render = async (source = SOURCE) => (await post().send({ source }).expect(200)).body;

  it('posts the source as plain text to the SVG address and returns the picture', async () => {
    expect(await render()).toEqual({ outcome: 'rendered', svg: SVG });
    expect(plantuml.received).toEqual([
      { method: 'POST', url: '/svg', contentType: 'text/plain; charset=utf-8', body: SOURCE },
    ]);
  });

  it.each(['/plantuml', '/plantuml/'])('keeps the configured path %s', async (base) => {
    process.env.WORK_DIARY_PLANTUML_URL = plantuml.url + base;

    await render();

    expect(plantuml.received[0].url).toBe('/plantuml/svg');
  });

  it('marks its answers as not to be stored, whatever the server says', async () => {
    const res = await post().send({ source: SOURCE }).expect(200);

    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.headers).not.toHaveProperty('access-control-allow-origin');
  });

  it.each(['text/plain', 'application/x-www-form-urlencoded'])('accepts no %s request', async (type) => {
    const res = await post().set('Content-Type', type).send('source=x').expect(415);

    expect(res.headers['cache-control']).toBe('no-store');
    expect(plantuml.received).toEqual([]);
  });

  it.each([{}, { source: 7 }])('refuses %j, which holds no source', async (body) => {
    await post().send(body).expect(400);
    expect(plantuml.received).toEqual([]);
  });

  // The server counts from zero, after adding the @startuml line a source may leave out.
  it.each([
    ['a source with its own @startuml', SOURCE, 3],
    ['a mind map', '@startmindmap\n* a\nnonsense\n@endmindmap', 3],
    ['a source without one', 'Alice -> Bob\nnonsense', 2],
  ])("gives the server's error and the line of %s", async (_case, source, line) => {
    plantuml.behaviour.reply = (res) => {
      res.writeHead(400, {
        'Content-Type': 'image/svg+xml',
        'X-PlantUML-Diagram-Error': 'Syntax Error?',
        'X-PlantUML-Diagram-Error-Line': '2',
      });
      res.end(SVG);
    };

    expect(await render(source)).toEqual({ outcome: 'rejected', message: 'Syntax Error?', line });
  });

  it('reports a rejection that gives no reason', async () => {
    plantuml.behaviour.reply = (res) => res.writeHead(400).end();

    expect(await render()).toEqual({ outcome: 'rejected', message: 'The server gave no reason.' });
  });

  it('reports that no server is configured', async () => {
    delete process.env.WORK_DIARY_PLANTUML_URL;

    expect(await render()).toEqual({ outcome: 'unconfigured' });
  });

  it('reports a server that accepts no connection as unavailable', async () => {
    await plantuml.close();

    expect(await render()).toEqual({ outcome: 'unavailable' });
  });

  it.each<[string, Reply]>([
    ['never answers', () => {}],
    ['never finishes its answer', (res) => res.writeHead(200, { 'Content-Type': 'image/svg+xml' }).write('<svg')],
  ])('reports a server that %s as unavailable once the time is up', async (_case, reply) => {
    process.env.WORK_DIARY_PLANTUML_TIMEOUT_MS = '100';
    plantuml.behaviour.reply = reply;

    expect(await render()).toEqual({ outcome: 'unavailable' });
  });

  it('reports a server that drops the connection as unavailable', async () => {
    plantuml.behaviour.reply = (res) => res.destroy();

    expect(await render()).toEqual({ outcome: 'unavailable' });
  });

  it('reports https against a plain server as a configuration problem', async () => {
    process.env.WORK_DIARY_PLANTUML_URL = plantuml.url.replace('http:', 'https:');

    expect(await render()).toMatchObject({ outcome: 'misconfigured', message: expect.stringContaining('failed') });
  });

  it('reports an answer that is not HTTP as a configuration problem', async () => {
    plantuml.behaviour.reply = (res) => res.socket!.end('SSH-2.0-OpenSSH\r\n\r\n');

    expect(await render()).toMatchObject({ outcome: 'misconfigured', message: expect.stringContaining('failed') });
  });

  it('marks a request that cannot be parsed as not to be stored too', async () => {
    const res = await post().set('Content-Type', 'application/json').send('{').expect(400);

    expect(res.headers['cache-control']).toBe('no-store');
  });

  it('follows no redirect', async () => {
    plantuml.behaviour.reply = (res) => res.writeHead(307, { Location: '/elsewhere' }).end();

    expect(await render()).toEqual({ outcome: 'misconfigured', message: 'The server answered HTTP 307.' });
    expect(plantuml.received).toHaveLength(1);
  });

  it.each([404, 500])('reports HTTP %i as a configuration or server problem', async (status) => {
    plantuml.behaviour.reply = (res) => res.writeHead(status).end();

    expect(await render()).toEqual({ outcome: 'misconfigured', message: `The server answered HTTP ${status}.` });
  });

  it('reports an answer that is no SVG as a configuration or server problem', async () => {
    plantuml.behaviour.reply = (res) => res.writeHead(200, { 'Content-Type': 'text/html' }).end('<p>Hello</p>');

    expect(await render()).toEqual({ outcome: 'misconfigured', message: 'The server did not answer with a picture.' });
  });

  // Each address would reach the stand-in were it used, or else leaves this machine.
  it.each([
    (port: number) => `http://0.0.0.0:${port}`,
    () => 'http://plantuml.example.com',
    () => 'http://192.168.1.20:8080',
    () => 'http://127.0.0.1.example.com',
  ])('sends nothing to a server that is not on this machine (%#)', async (address) => {
    process.env.WORK_DIARY_PLANTUML_URL = address(plantuml.port);

    expect(await render()).toEqual({
      outcome: 'misconfigured',
      message: 'WORK_DIARY_PLANTUML_URL must name a server on this machine, such as http://127.0.0.1:9090.',
    });
    expect(plantuml.received).toEqual([]);
  });

  it.each(['nonsense', 'ftp://127.0.0.1', 'http://user:secret@127.0.0.1', 'http://localhost@example.com'])(
    'reports %s as no usable address',
    async (url) => {
      process.env.WORK_DIARY_PLANTUML_URL = url;

      expect(await render()).toEqual({
        outcome: 'misconfigured',
        message: 'WORK_DIARY_PLANTUML_URL must be an http or https address with no username or password.',
      });
      expect(plantuml.received).toEqual([]);
    },
  );

  it.each(['localhost', '127.0.0.1', '[::1]'])('accepts %s as this machine', async (host) => {
    // Nothing listens on port 1, so an accepted address is one that was tried.
    process.env.WORK_DIARY_PLANTUML_URL = `http://${host}:1`;

    expect(await render()).not.toMatchObject({ message: expect.stringContaining('on this machine') });
  });
});
