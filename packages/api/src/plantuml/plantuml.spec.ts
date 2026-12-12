import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { Logger } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import supertest from 'supertest';
import dns from 'dns';
import * as http from 'http';
import type { AddressInfo } from 'net';
import * as os from 'os';
import * as fs from 'fs/promises';
import * as path from 'path';
import * as zlib from 'zlib';
import { AppModule } from '../app.module';
import { configureApp } from '../configure-app';

const SOURCE = '@startuml\nAlice -> Bob: héllo\n@enduml';
const SVG = '<svg xmlns="http://www.w3.org/2000/svg"><text>drawn</text></svg>';

type Reply = (res: http.ServerResponse) => void;

const drawn: Reply = (res) => {
  res.writeHead(200, { 'Content-Type': 'image/svg+xml', 'Cache-Control': 'public, max-age=432000' });
  res.end(SVG);
};

/** What the server at an encoded address is being asked to draw. */
function decoded(url: string): string {
  const plantUml = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz-_';
  const base64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  const text = [...url.split('/svg/')[1]].map((c) => base64[plantUml.indexOf(c)]).join('');
  return zlib.inflateRawSync(Buffer.from(text, 'base64')).toString('utf-8');
}

type Lookup = (
  host: string,
  options: { all?: boolean },
  done: (error: null, address: string | { address: string; family: number }[], family?: number) => void,
) => void;

/** Sends made-up and public names to this machine, where a stand-in answers for them. */
function resolveHere(...names: string[]) {
  // dns.lookup is overloaded; this is the one form of it that a connection calls.
  const lookup = dns.lookup.bind(dns) as unknown as Lookup;
  const standInFor: Lookup = (host, options, done) => {
    if (!names.includes(host)) return lookup(host, options, done);
    if (options.all) return done(null, [{ address: '127.0.0.1', family: 4 }]);
    done(null, '127.0.0.1', 4);
  };
  // No one type satisfies every overload the spy asks for.
  vi.spyOn(dns, 'lookup').mockImplementation(standInFor as unknown as typeof dns.lookup);
}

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
  let publicServer: Awaited<ReturnType<typeof standIn>>;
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
    // No test may reach the real public server.
    publicServer = await standIn();
    process.env.WORK_DIARY_PLANTUML_PUBLIC_URL = publicServer.url;
    const fixture = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = configureApp(fixture.createNestApplication());
    await app.init();
  });

  afterEach(async () => {
    await app.close();
    await plantuml.close();
    await publicServer.close();
    vi.restoreAllMocks();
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
    process.env.WORK_DIARY_PLANTUML_REMOTE = 'off';
    delete process.env.WORK_DIARY_PLANTUML_URL;

    expect(await render()).toEqual({ outcome: 'unconfigured' });
  });

  it('reports a server that accepts no connection as unavailable', async () => {
    process.env.WORK_DIARY_PLANTUML_REMOTE = 'off';
    await plantuml.close();

    expect(await render()).toEqual({ outcome: 'unavailable' });
  });

  it.each<[string, Reply]>([
    ['never answers', () => {}],
    ['never finishes its answer', (res) => res.writeHead(200, { 'Content-Type': 'image/svg+xml' }).write('<svg')],
  ])('reports a server that %s as unavailable once the time is up', async (_case, reply) => {
    process.env.WORK_DIARY_PLANTUML_REMOTE = 'off';
    process.env.WORK_DIARY_PLANTUML_TIMEOUT_MS = '100';
    plantuml.behaviour.reply = reply;

    expect(await render()).toEqual({ outcome: 'unavailable' });
  });

  it('reports a server that drops the connection as unavailable', async () => {
    process.env.WORK_DIARY_PLANTUML_REMOTE = 'off';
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

  it.each(['localhost', '127.0.0.1', '[::1]'])('accepts %s as this machine, needing no consent', async (host) => {
    // Nothing listens on port 1, so an accepted address is one that was tried.
    process.env.WORK_DIARY_PLANTUML_URL = `http://${host}:1`;
    process.env.WORK_DIARY_PLANTUML_REMOTE = 'off';

    expect(await render()).toEqual({ outcome: 'unavailable' });
  });

  it('refuses consent that is not text', async () => {
    await post().send({ source: SOURCE, consent: true }).expect(400);
    expect(plantuml.received).toEqual([]);
  });

  describe('with a server that is not on this machine', () => {
    const consented = async (consent: string, source = SOURCE) =>
      (await post().send({ source, consent }).expect(200)).body;
    /** The first stand-in, as a configured server elsewhere. */
    let elsewhere: string;

    beforeEach(() => {
      resolveHere('plantuml.internal', 'www.plantuml.com');
      elsewhere = `http://plantuml.internal:${plantuml.port}`;
    });

    const nothingSent = () => {
      expect(plantuml.received).toEqual([]);
      expect(publicServer.received).toEqual([]);
    };

    it.each([undefined, '', 'ask'])('sends it nothing without consent when the setting is %j', async (setting) => {
      if (setting !== undefined) process.env.WORK_DIARY_PLANTUML_REMOTE = setting;
      process.env.WORK_DIARY_PLANTUML_URL = elsewhere;

      expect(await render()).toEqual({ outcome: 'consent-needed', destination: elsewhere });
      nothingSent();
    });

    it('asks about the public server where none is configured', async () => {
      delete process.env.WORK_DIARY_PLANTUML_URL;

      expect(await render()).toEqual({ outcome: 'consent-needed', destination: publicServer.url });
      nothingSent();
    });

    it('takes plantuml.com for the public server unless another is named', async () => {
      delete process.env.WORK_DIARY_PLANTUML_URL;
      delete process.env.WORK_DIARY_PLANTUML_PUBLIC_URL;

      expect(await render()).toEqual({ outcome: 'consent-needed', destination: 'https://www.plantuml.com/plantuml' });
    });

    /** The second stand-in under plantuml.com's name, as the public server. */
    const plantUmlCom = () => {
      delete process.env.WORK_DIARY_PLANTUML_URL;
      const site = `http://www.plantuml.com:${publicServer.port}`;
      process.env.WORK_DIARY_PLANTUML_PUBLIC_URL = site;
      return site;
    };

    it('gives plantuml.com the source in the address, once consent names it', async () => {
      const site = plantUmlCom();

      expect(await consented(site, '@startuml\nAlice -> Bob: hello\n@enduml')).toEqual({
        outcome: 'rendered',
        svg: SVG,
        sentTo: site,
      });
      // As www.plantuml.com was seen to accept it.
      expect(publicServer.received).toMatchObject([
        { method: 'GET', url: '/svg/SoWkIImgAStDuNBCoKnELT2rKt3AJx9Io4ZDoSddSaZDIodDpG40', body: '' },
      ]);
    });

    it('keeps text outside ASCII in that address', async () => {
      process.env.WORK_DIARY_PLANTUML_REMOTE = 'auto';
      plantUmlCom();

      await render();

      expect(decoded(publicServer.received[0].url!)).toBe(SOURCE);
    });

    it('posts to a public server of your own, keeping the source out of the address', async () => {
      delete process.env.WORK_DIARY_PLANTUML_URL;

      await consented(publicServer.url);

      expect(publicServer.received).toMatchObject([{ method: 'POST', url: '/svg', body: SOURCE }]);
    });

    it('posts to a configured server as to a local one', async () => {
      process.env.WORK_DIARY_PLANTUML_URL = elsewhere;

      expect(await consented(elsewhere)).toEqual({ outcome: 'rendered', svg: SVG, sentTo: elsewhere });
      expect(plantuml.received).toMatchObject([{ method: 'POST', url: '/svg', body: SOURCE }]);
    });

    it('sends nothing for consent that names another destination', async () => {
      process.env.WORK_DIARY_PLANTUML_URL = elsewhere;

      expect(await consented('http://other.example.com')).toEqual({
        outcome: 'consent-needed',
        destination: elsewhere,
      });
      nothingSent();
    });

    it('sends without asking when the setting is auto', async () => {
      process.env.WORK_DIARY_PLANTUML_REMOTE = 'auto';
      process.env.WORK_DIARY_PLANTUML_URL = elsewhere;

      expect(await render()).toEqual({ outcome: 'rendered', svg: SVG, sentTo: elsewhere });
    });

    it.each(['off', 'never', 'AUTO'])('sends nothing, consent or not, when the setting is %s', async (setting) => {
      process.env.WORK_DIARY_PLANTUML_REMOTE = setting;
      process.env.WORK_DIARY_PLANTUML_URL = elsewhere;
      const refused = { outcome: 'misconfigured', message: expect.stringContaining('WORK_DIARY_PLANTUML_REMOTE') };

      expect(await render()).toEqual(refused);
      expect(await consented(elsewhere)).toEqual(refused);
      delete process.env.WORK_DIARY_PLANTUML_URL;
      expect(await consented(publicServer.url)).toEqual({ outcome: 'unconfigured' });
      nothingSent();
    });

    it('logs a setting it does not recognise', async () => {
      const warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => {});
      process.env.WORK_DIARY_PLANTUML_REMOTE = 'never';

      await render();

      expect(warn).toHaveBeenCalledWith(expect.stringContaining('never'));
    });

    describe('as the fallback', () => {
      beforeEach(() => plantuml.close());

      it('offers it when the local server is unavailable', async () => {
        expect(await render()).toEqual({
          outcome: 'consent-needed',
          destination: publicServer.url,
          configuredUnavailable: true,
        });
        expect(publicServer.received).toEqual([]);
      });

      it('uses it once consented to', async () => {
        expect(await consented(publicServer.url)).toMatchObject({ outcome: 'rendered', sentTo: publicServer.url });
      });

      it('uses it without asking when the setting is auto', async () => {
        process.env.WORK_DIARY_PLANTUML_REMOTE = 'auto';

        expect(await render()).toMatchObject({ outcome: 'rendered', sentTo: publicServer.url });
      });

      it('never uses it when the setting is off', async () => {
        process.env.WORK_DIARY_PLANTUML_REMOTE = 'off';

        expect(await consented(publicServer.url)).toEqual({ outcome: 'unavailable' });
        expect(publicServer.received).toEqual([]);
      });

      it('asks again after a configured server elsewhere proves unavailable', async () => {
        process.env.WORK_DIARY_PLANTUML_URL = elsewhere;

        // Consent to the configured server does not reach the public one.
        expect(await consented(elsewhere)).toEqual({
          outcome: 'consent-needed',
          destination: publicServer.url,
          configuredUnavailable: true,
        });
        expect(publicServer.received).toEqual([]);
        expect(await consented(publicServer.url)).toMatchObject({ outcome: 'rendered', sentTo: publicServer.url });
      });

      it('reports unavailable when the public server is too', async () => {
        await publicServer.close();

        expect(await consented(publicServer.url)).toEqual({ outcome: 'unavailable' });
      });
    });

    it.each<[string, Reply, string]>([
      ['rejects the diagram', (res) => res.writeHead(400).end(), 'rejected'],
      ['is not working as one', (res) => res.writeHead(500).end(), 'misconfigured'],
    ])('does not fall back when the local server %s', async (_case, reply, outcome) => {
      process.env.WORK_DIARY_PLANTUML_REMOTE = 'auto';
      plantuml.behaviour.reply = reply;

      expect(await render()).toMatchObject({ outcome });
      expect(publicServer.received).toEqual([]);
    });

    it('does not fall back from an unusable configured address', async () => {
      process.env.WORK_DIARY_PLANTUML_REMOTE = 'auto';
      process.env.WORK_DIARY_PLANTUML_URL = 'nonsense';

      expect(await render()).toMatchObject({ outcome: 'misconfigured' });
      expect(publicServer.received).toEqual([]);
    });

    it('reports an unusable public address by its own name', async () => {
      delete process.env.WORK_DIARY_PLANTUML_URL;
      process.env.WORK_DIARY_PLANTUML_PUBLIC_URL = 'nonsense';

      expect(await render()).toEqual({
        outcome: 'misconfigured',
        message: 'WORK_DIARY_PLANTUML_PUBLIC_URL must be an http or https address with no username or password.',
      });
    });

    // plantuml.com counts lines from one, where the server's releases count from zero.
    it.each([
      ['with', '@startuml\nAlice -> Bob\nnonsense\n@enduml', 3],
      ['without', 'Alice -> Bob\nnonsense', 2],
    ])('gives the right line of a source %s @startuml from plantuml.com', async (_case, source, line) => {
      const site = plantUmlCom();
      // What www.plantuml.com was seen to send for both.
      publicServer.behaviour.reply = (res) => res.writeHead(400, { 'X-PlantUML-Diagram-Error-Line': '3' }).end();

      expect(await consented(site, source)).toMatchObject({ outcome: 'rejected', line, sentTo: site });
    });
  });
});
