import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import supertest from 'supertest';
import * as os from 'os';
import * as fs from 'fs/promises';
import * as path from 'path';
import { AppModule } from '../app.module';
import { configureApp } from '../configure-app';
import { AI_PROVIDER, type AiProvider, type AiRequest } from './ai-provider';

/** A provider that records what it is asked and replies with `chunks`. */
function stubProvider(...chunks: string[]) {
  const requests: AiRequest[] = [];
  const provider: AiProvider = {
    async *stream(request) {
      requests.push(request);
      yield* chunks;
    },
  };
  return { provider, requests };
}

/** The events in an SSE response body, in order. */
function sseEvents(text: string) {
  return text
    .split('\n\n')
    .filter((block) => block !== '')
    .map((block) => {
      const fields = Object.fromEntries(
        block.split('\n').map((line) => {
          const colon = line.indexOf(': ');
          return [line.slice(0, colon), line.slice(colon + 2)];
        }),
      );
      return { event: fields['event'] ?? 'message', data: JSON.parse(fields['data']) };
    });
}

/**
 * Used as a path, this names secret.md in the folder above the content root. The year and
 * month folders come from the slug's own characters, hence the filler at the front.
 */
const ESCAPING_SLUG = 'xxxx-xx/../../../../secret';

describe('POST /api/ai/enhance/:slug', () => {
  let contentRoot: string;
  let app: INestApplication | undefined;
  let originalEnv: NodeJS.ProcessEnv;

  beforeEach(async () => {
    contentRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'work-diary-ai-'));
    originalEnv = { ...process.env };
    // A developer's own AI settings must not reach the tests.
    for (const name of Object.keys(process.env)) {
      if (/^(WORK_DIARY_|OPENAI_|ANTHROPIC_)/.test(name)) delete process.env[name];
    }
    process.env.WORK_DIARY_ROOT = contentRoot;
  });

  afterEach(async () => {
    await app?.close();
    app = undefined;
    process.env = originalEnv;
    await fs.rm(contentRoot, { recursive: true, force: true });
  });

  /** Starts the app, with `provider` in place of the configured one when given. */
  async function startApp(provider?: AiProvider): Promise<INestApplication> {
    const builder = Test.createTestingModule({ imports: [AppModule] });
    if (provider) builder.overrideProvider(AI_PROVIDER).useValue(provider);
    app = configureApp((await builder.compile()).createNestApplication());
    await app.init();
    return app;
  }

  async function createEntry(dto: Record<string, unknown>): Promise<string> {
    const res = await supertest(app!.getHttpServer())
      .post('/api/entries')
      .send({ title: 'Untitled', ...dto })
      .expect(201);
    return res.body.slug;
  }

  const enhance = (slug: string) => supertest(app!.getHttpServer()).post(`/api/ai/enhance/${slug}`);

  describe('with a provider', () => {
    it('streams each token as a server-sent event, then reports completion', async () => {
      await startApp(stubProvider('## Context\n\n', 'Because ', '"reasons".').provider);
      const slug = await createEntry({ type: 'adr' });

      const res = await enhance(slug).expect(200);

      expect(res.headers['content-type']).toContain('text/event-stream');
      expect(sseEvents(res.text)).toEqual([
        { event: 'message', data: { text: '## Context\n\n' } },
        { event: 'message', data: { text: 'Because ' } },
        { event: 'message', data: { text: '"reasons".' } },
        { event: 'done', data: {} },
      ]);
    });

    it.each(['event', 'snapshot', 'runbook'])(
      'refuses to enhance an entry of type %s with 400',
      async (type) => {
        const { provider, requests } = stubProvider('never');
        await startApp(provider);
        const slug = await createEntry({ type });

        await enhance(slug).expect(400);

        expect(requests).toEqual([]);
      },
    );

    /** Writes a file where the API expects the entry with this slug. */
    async function writeEntry(slug: string, lines: string[]): Promise<void> {
      const dir = path.join(contentRoot, slug.slice(0, 4), slug.slice(5, 7));
      await fs.mkdir(dir, { recursive: true });
      await fs.writeFile(path.join(dir, `${slug}.md`), lines.join('\n'), 'utf-8');
    }

    /** What the provider is sent when the entry with this slug is enhanced. */
    async function requestFor(slug: string, requests: AiRequest[]): Promise<AiRequest> {
      await enhance(slug).expect(200);
      return requests[requests.length - 1];
    }

    it("sends the artifact's whole frontmatter and body, custom fields included", async () => {
      const { provider, requests } = stubProvider('ok');
      await startApp(provider);
      await writeEntry('2025-01-01T0800-adopt-kafka', [
        '---',
        'type: adr',
        'title: Adopt Kafka',
        'tags: [architecture]',
        'review-board: platform guild',
        '---',
        '## Context',
        'Orders are lost when the queue restarts.',
      ]);

      const { prompt } = await requestFor('2025-01-01T0800-adopt-kafka', requests);

      for (const line of [
        'type: adr',
        'title: Adopt Kafka',
        'tags: [architecture]',
        'review-board: platform guild',
        '## Context\nOrders are lost when the queue restarts.',
      ]) {
        expect(prompt).toContain(line);
      }
    });

    it('sends the full text of every linked source event', async () => {
      const { provider, requests } = stubProvider('ok');
      await startApp(provider);
      await writeEntry('2025-01-01T0800-outage', [
        '---',
        'type: event',
        'title: Queue outage',
        '---',
        'The queue restarted and 40 orders vanished.',
      ]);
      // Unreadable frontmatter must not stop the text from being sent.
      await writeEntry('2025-01-02T0800-standup', [
        '---',
        'title: [unclosed',
        '---',
        'Team agreed we need replay.',
      ]);
      await writeEntry('2025-01-03T0800-unrelated', ['Lunch order.']);
      const slug = await createEntry({
        type: 'plan',
        'source-events': ['2025-01-01T0800-outage', '2025-01-02T0800-standup'],
      });

      const { prompt } = await requestFor(slug, requests);

      expect(prompt).toContain(
        '---\ntype: event\ntitle: Queue outage\n---\nThe queue restarted and 40 orders vanished.',
      );
      expect(prompt).toContain('title: [unclosed\n---\nTeam agreed we need replay.');
      expect(prompt).not.toContain('Lunch order.');
    });

    it('carries on when a source event is missing, and says which', async () => {
      const { provider, requests } = stubProvider('ok');
      await startApp(provider);
      const slug = await createEntry({
        type: 'note',
        'source-events': ['2025-01-01T0800-deleted'],
      });

      const { prompt } = await requestFor(slug, requests);

      expect(prompt).toContain('2025-01-01T0800-deleted');
      expect(prompt).toContain('file not found');
    });

    it('never sends a file from outside the content root named by source-events', async () => {
      const { provider, requests } = stubProvider('ok');
      process.env.WORK_DIARY_ROOT = path.join(contentRoot, 'vault');
      await fs.writeFile(path.join(contentRoot, 'secret.md'), 'TOP SECRET');
      await startApp(provider);
      const slug = await createEntry({ type: 'note', 'source-events': [ESCAPING_SLUG] });

      const { prompt } = await requestFor(slug, requests);

      expect(prompt).not.toContain('TOP SECRET');
    });

    it('treats a source event named ".." as missing, not as a path', async () => {
      const { provider, requests } = stubProvider('ok');
      process.env.WORK_DIARY_ROOT = path.join(contentRoot, 'vault');
      // Where ".." resolves to if used as a path.
      await fs.writeFile(path.join(contentRoot, '...md'), 'TOP SECRET');
      await startApp(provider);
      const slug = await createEntry({ type: 'note', 'source-events': ['..'] });

      const { prompt } = await requestFor(slug, requests);

      expect(prompt).not.toContain('TOP SECRET');
      expect(prompt).toContain('file not found');
    });

    it.each([
      ['adr', ['## Context', '## Decision', '## Consequences', '## Alternatives Considered']],
      ['plan', ['unstated assumptions', 'missing steps', 'ownership', 'risks']],
      ['note', ['prose', 'heading hierarchy', 'summary']],
      ['template', ['prose', 'placeholder', 'exactly as written']],
      ['starter', ['outline', 'Do not fill it in']],
    ])('instructs the model specifically for the %s type', async (type, topics) => {
      const { provider, requests } = stubProvider('ok');
      await startApp(provider);

      const { system } = await requestFor(await createEntry({ type }), requests);

      for (const topic of topics) expect(system).toContain(topic);
    });

    it.each([
      ['the defaults when it sets none', {}, '{{name}}'],
      ['its own delimiters', { 'delimiter-prefix': '@{', 'delimiter-suffix': '}' }, '@{name}'],
    ])('tells the model how a template writes its placeholders: %s', async (_, fields, example) => {
      const { provider, requests } = stubProvider('ok');
      await startApp(provider);

      const { system } = await requestFor(await createEntry({ type: 'template', ...fields }), requests);

      expect(system).toContain(`placeholders such as ${example}`);
      if (example !== '{{name}}') expect(system).not.toContain('{{');
    });

    describe('guidance', () => {
      const GUIDANCE = 'This is an incident review. Keep it blameless.';
      const NOTE_RULES = 'The artifact is a note. Improve the clarity';

      /** The system prompt for a hand-written entry of `type` with this `enhance-instruction` line. */
      async function systemFor(type: string, line: string): Promise<string> {
        const { provider, requests } = stubProvider('ok');
        await startApp(provider);
        await writeEntry('2025-01-01T0800-incident', ['---', `type: ${type}`, line, '---', 'Body.']);
        return (await requestFor('2025-01-01T0800-incident', requests)).system;
      }

      it("replaces the default note instruction with a note's guidance, under the shared rules", async () => {
        const system = await systemFor('note', `enhance-instruction: ${GUIDANCE}`);

        expect(system).toContain(GUIDANCE);
        expect(system).not.toContain(NOTE_RULES);
        expect(system).toContain('Reply with the complete revised Markdown body');
      });

      it.each(["enhance-instruction: '  '", 'enhance-instruction: 42', 'status: draft'])(
        'keeps the default note instruction where a note has no guidance: %s',
        async (line) => {
          expect(await systemFor('note', line)).toContain(NOTE_RULES);
        },
      );

      it.each([
        ['starter', 'Do not fill it in'],
        ['template', 'Keep every placeholder'],
        ['adr', 'architecture decision record'],
      ])('leaves the %s instruction alone', async (type, rules) => {
        const system = await systemFor(type, `enhance-instruction: ${GUIDANCE}`);

        expect(system).toContain(rules);
        expect(system).not.toContain(GUIDANCE);
      });
    });

    describe('a one-off request', () => {
      const REQUEST = 'Cut it to half the length.';
      const DRAFT = '## Summary\n\nA first attempt.';

      /** What the provider is sent for a new entry of `type` enhanced with this body. */
      async function sent(type: string, body?: object): Promise<AiRequest> {
        const { provider, requests } = stubProvider('ok');
        await startApp(provider);
        await enhance(await createEntry({ type })).send(body).expect(200);
        return requests[0];
      }

      it('reaches the model in the user prompt, delimited', async () => {
        const { prompt } = await sent('note', { request: REQUEST });

        expect(prompt).toContain(`<request>\n${REQUEST}\n</request>`);
        expect(prompt).not.toContain('<draft>');
      });

      it('is sent along with the draft it refines', async () => {
        const { system, prompt } = await sent('note', { request: REQUEST, draft: DRAFT });

        expect(prompt).toContain(`<draft>\n${DRAFT}\n</draft>`);
        expect(prompt).toContain(`<request>\n${REQUEST}\n</request>`);
        expect(system).toContain('Revise the <draft>');
      });

      it('outranks the instruction for the kind of artifact, but not the reply format', async () => {
        const { system } = await sent('note', { request: REQUEST });

        expect(system).toContain('The <request> outranks the instruction about this kind of artifact');
        expect(system).toContain('does not change what your reply must consist of');
        expect(system).not.toContain('placeholder');
      });

      it('lets a request drop text that is still accurate', async () => {
        const { system } = await sent('note', { request: REQUEST });

        expect(system).toContain('may drop text that is still accurate');
      });

      it('takes a draft as long as the longest reply', async () => {
        const draft = 'word '.repeat(60_000);

        const { prompt } = await sent('note', { request: REQUEST, draft });

        expect(prompt).toContain(draft);
      });

      it('does not let a request touch the placeholders of a template', async () => {
        const { system } = await sent('template', { request: REQUEST });

        expect(system).toContain('Nor may it change a placeholder');
      });

      it.each([undefined, {}, { request: '  \n', draft: '' }])(
        'adds nothing to either prompt when there is none: %j',
        async (body) => {
          const { system, prompt } = await sent('note', body);

          expect(system).not.toMatch(/<request>|<draft>/);
          expect(prompt).not.toMatch(/<request>|<draft>/);
        },
      );

      it.each([{ request: 42 }, { draft: ['text'] }])('refuses %j with 400', async (body) => {
        const { provider, requests } = stubProvider('never');
        await startApp(provider);

        await enhance(await createEntry({ type: 'note' })).send(body).expect(400);

        expect(requests).toEqual([]);
      });

      it('changes no files', async () => {
        await startApp(stubProvider('A different body').provider);
        const slug = await createEntry({ type: 'note', body: 'Original.' });
        const files = async () => {
          const names = await fs.readdir(contentRoot, { recursive: true });
          const markdown = names.filter((name) => name.endsWith('.md')).sort();
          return Promise.all(
            markdown.map(async (name) => [name, await fs.readFile(path.join(contentRoot, name), 'utf-8')]),
          );
        };
        const before = await files();

        await enhance(slug).send({ request: REQUEST, draft: DRAFT }).expect(200);

        expect(await files()).toEqual(before);
      });
    });

    it('uses a different system prompt for each type', async () => {
      const { provider, requests } = stubProvider('ok');
      await startApp(provider);

      const systems = new Set<string>();
      for (const type of ['adr', 'plan', 'note', 'template', 'starter']) {
        systems.add((await requestFor(await createEntry({ type }), requests)).system);
      }

      expect(systems.size).toBe(5);
    });

    it('returns 422 for an artifact whose frontmatter cannot be read', async () => {
      const { provider, requests } = stubProvider('never');
      await startApp(provider);
      await writeEntry('2025-01-01T0800-broken', ['---', 'title: [unclosed', '---', 'Body.']);

      await enhance('2025-01-01T0800-broken').expect(422);

      expect(requests).toEqual([]);
    });

    it('returns 404 for a slug that does not exist', async () => {
      await startApp(stubProvider('never').provider);

      await enhance('2026-01-01T1200-nothing-here').expect(404);
    });

    it('does not read a file outside the content root through the slug', async () => {
      const { provider, requests } = stubProvider('never');
      process.env.WORK_DIARY_ROOT = path.join(contentRoot, 'vault');
      await fs.writeFile(path.join(contentRoot, 'secret.md'), '---\ntype: note\n---\nsecret');
      await startApp(provider);

      await enhance(encodeURIComponent(ESCAPING_SLUG)).expect(404);

      expect(requests).toEqual([]);
    });
  });

  describe('when the reply goes wrong', () => {
    /** Sends one token, then waits until the request is cancelled. */
    function hangingProvider() {
      const seen: { signal?: AbortSignal } = {};
      const provider: AiProvider = {
        async *stream(_request, signal) {
          seen.signal = signal;
          yield 'Start';
          await new Promise<void>((resolve) => signal.addEventListener('abort', () => resolve()));
        },
      };
      return { provider, seen };
    }

    it('ends the stream with an error event when the provider fails', async () => {
      await startApp({
        async *stream() {
          yield 'Half a';
          throw new Error('401 invalid x-api-key');
        },
      });

      const res = await enhance(await createEntry({ type: 'note' })).expect(200);

      expect(sseEvents(res.text)).toEqual([
        { event: 'message', data: { text: 'Half a' } },
        {
          event: 'error',
          data: { reason: 'provider_error', message: 'The AI provider request failed' },
        },
      ]);
    });

    it('gives up on a silent provider, cancels it and reports a timeout', async () => {
      process.env.WORK_DIARY_AI_TIMEOUT_MS = '50';
      const { provider, seen } = hangingProvider();
      await startApp(provider);

      const res = await enhance(await createEntry({ type: 'note' })).expect(200);

      expect(sseEvents(res.text)).toEqual([
        { event: 'message', data: { text: 'Start' } },
        {
          event: 'error',
          data: { reason: 'timeout', message: 'The AI provider stopped responding' },
        },
      ]);
      expect(seen.signal?.aborted).toBe(true);
    });

    it('times the silence between signs of life, not the whole reply', async () => {
      process.env.WORK_DIARY_AI_TIMEOUT_MS = '200';
      await startApp({
        async *stream() {
          // 400 ms in all. The empty strings are a provider that is still thinking.
          for (const text of ['', '', '', 'done thinking']) {
            await new Promise((resolve) => setTimeout(resolve, 100));
            yield text;
          }
        },
      });

      const res = await enhance(await createEntry({ type: 'note' })).expect(200);

      expect(sseEvents(res.text)).toEqual([
        { event: 'message', data: { text: 'done thinking' } },
        { event: 'done', data: {} },
      ]);
    });

    it('cancels the provider request when the client disconnects', async () => {
      const { provider, seen } = hangingProvider();
      await startApp(provider);
      const slug = await createEntry({ type: 'note' });
      await app!.listen(0, '127.0.0.1');
      const client = new AbortController();

      const res = await fetch(`${await app!.getUrl()}/api/ai/enhance/${slug}`, {
        method: 'POST',
        signal: client.signal,
      });
      await res.body!.getReader().read();
      client.abort();

      await vi.waitFor(() => expect(seen.signal?.aborted).toBe(true));
    });

    it('logs nothing from the prompt, request or draft above debug level', async () => {
      const written: string[] = [];
      for (const stream of [process.stdout, process.stderr]) {
        vi.spyOn(stream, 'write').mockImplementation((chunk) => {
          written.push(String(chunk));
          return true;
        });
      }
      const logged: unknown[] = [];
      const capture = { log: record, warn: record, error: record, debug() {}, verbose() {} };
      function record(...args: unknown[]) {
        logged.push(...args);
      }
      await startApp({
        async *stream(request) {
          // Vendors can echo the request back in an error.
          throw new Error(`Bad request: ${request.prompt}`);
        },
      });
      app!.useLogger(capture);

      await enhance(await createEntry({ type: 'note', body: 'CONFIDENTIAL' }))
        .send({ request: 'SECRET-REQUEST', draft: 'SECRET-DRAFT' })
        .expect(200);
      vi.restoreAllMocks();

      expect(logged.join(' ')).toContain('AI request failed');
      expect([...logged, ...written].join(' ')).not.toMatch(/CONFIDENTIAL|SECRET-REQUEST|SECRET-DRAFT/);
    });
  });

  describe('GET /api/ai/status', () => {
    it('reports whether a provider is configured', async () => {
      await startApp(stubProvider().provider);
      await supertest(app!.getHttpServer()).get('/api/ai/status').expect(200, { configured: true });
      await app!.close();
      await startApp();
      await supertest(app!.getHttpServer()).get('/api/ai/status').expect(200, { configured: false });
    });
  });

  describe('with no provider configured', () => {
    it('returns 503 with a machine-readable reason', async () => {
      await startApp();
      const slug = await createEntry({ type: 'adr' });

      const res = await enhance(slug).expect(503);

      expect(res.body).toEqual({ reason: 'not_configured' });
    });
  });
});
