import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import supertest from 'supertest';
import { createServer, type IncomingHttpHeaders, type Server } from 'http';
import type { AddressInfo } from 'net';
import * as os from 'os';
import * as fs from 'fs/promises';
import * as path from 'path';
import { AppModule } from '../app.module';
import { configureApp } from '../configure-app';

interface VendorRequest {
  url: string;
  headers: IncomingHttpHeaders;
  body: any;
}

/** One server-sent event, as the Anthropic API frames it. */
const anthropicEvent = (data: { type: string; [key: string]: unknown }) =>
  `event: ${data.type}\ndata: ${JSON.stringify(data)}\n\n`;

function anthropicReply(texts: string[], stopReason: string | null = 'end_turn'): string {
  return [
    anthropicEvent({
      type: 'message_start',
      message: { id: 'msg_1', type: 'message', role: 'assistant', content: [], usage: {} },
    }),
    anthropicEvent({
      type: 'content_block_start',
      index: 0,
      content_block: { type: 'text', text: '' },
    }),
    ...texts.map((text) =>
      anthropicEvent({
        type: 'content_block_delta',
        index: 0,
        delta: { type: 'text_delta', text },
      }),
    ),
    anthropicEvent({ type: 'content_block_stop', index: 0 }),
    ...(stopReason
      ? [
          anthropicEvent({ type: 'message_delta', delta: { stop_reason: stopReason }, usage: {} }),
          anthropicEvent({ type: 'message_stop' }),
        ]
      : []),
  ].join('');
}

function openAiReply(texts: string[], finishReason: string | null = 'stop'): string {
  const chunk = (delta: object, finish: string | null = null) =>
    `data: ${JSON.stringify({ id: 'c1', choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`;
  return [
    chunk({ role: 'assistant', content: '' }),
    ...texts.map((content) => chunk({ content })),
    ...(finishReason ? [chunk({}, finishReason)] : []),
    'data: [DONE]\n\n',
  ].join('');
}

const DONE = 'event: done\ndata: {}\n\n';
const FAILED = 'event: error\ndata: {"reason":"provider_error",';
const text = (value: string) => `data: ${JSON.stringify({ text: value })}\n\n`;

describe('AI providers configured from the environment', () => {
  let contentRoot: string;
  let app: INestApplication | undefined;
  let originalEnv: NodeJS.ProcessEnv;
  /** Stands in for the vendor's API. */
  let vendor: Server;
  let received: VendorRequest[];
  let reply: string;

  beforeEach(async () => {
    contentRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'work-diary-providers-'));
    originalEnv = { ...process.env };
    for (const name of Object.keys(process.env)) {
      if (/^(WORK_DIARY_|OPENAI_|ANTHROPIC_)/.test(name)) delete process.env[name];
    }
    process.env.WORK_DIARY_ROOT = contentRoot;

    received = [];
    reply = '';
    vendor = createServer((req, res) => {
      let body = '';
      req.on('data', (chunk) => (body += chunk));
      req.on('end', () => {
        received.push({ url: req.url!, headers: req.headers, body: JSON.parse(body) });
        res.writeHead(200, { 'Content-Type': 'text/event-stream' });
        res.end(reply);
      });
    });
    await new Promise<void>((resolve) => vendor.listen(0, '127.0.0.1', resolve));
    const url = `http://127.0.0.1:${(vendor.address() as AddressInfo).port}`;
    // The official SDKs' own variables, so nothing reaches the real APIs.
    process.env.ANTHROPIC_BASE_URL = url;
    process.env.OPENAI_BASE_URL = `${url}/v1`;
  });

  afterEach(async () => {
    await app?.close();
    app = undefined;
    vendor.closeAllConnections();
    await new Promise((resolve) => vendor.close(resolve));
    process.env = originalEnv;
    await fs.rm(contentRoot, { recursive: true, force: true });
  });

  /** Starts the app with these variables, creates a note and asks to enhance it. */
  async function enhanceNote(env: Record<string, string>) {
    Object.assign(process.env, env);
    const moduleFixture = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = configureApp(moduleFixture.createNestApplication());
    await app.init();
    const created = await supertest(app.getHttpServer())
      .post('/api/entries')
      .send({ type: 'note', title: 'Rough note', body: 'rough words' })
      .expect(201);
    return supertest(app.getHttpServer()).post(`/api/ai/enhance/${created.body.slug}`);
  }

  describe('anthropic', () => {
    const env = {
      WORK_DIARY_AI_PROVIDER: 'anthropic',
      WORK_DIARY_ANTHROPIC_API_KEY: 'test-anthropic-key',
      WORK_DIARY_ANTHROPIC_MODEL: 'chosen-claude-model',
    };

    it('streams the reply from the Messages API', async () => {
      reply = anthropicReply(['Better ', 'words.']);

      const res = await enhanceNote(env);

      expect(res.text).toBe(text('Better ') + text('words.') + DONE);
      expect(received).toHaveLength(1);
      const [request] = received;
      expect(request.url).toMatch(/^\/v1\/messages/);
      expect(request.headers.authorization).toBe('Bearer test-anthropic-key');
      expect(request.body).toMatchObject({
        model: 'chosen-claude-model',
        stream: true,
        max_tokens: 64_000,
        // Summarized thinking keeps the stream from going silent while the model thinks.
        thinking: { type: 'adaptive', display: 'summarized' },
      });
      // The text must only ever go to the chosen model.
      expect(request.body).not.toHaveProperty('fallbacks');
      expect(request.body.system).toContain('The artifact is a note');
      expect(request.body.messages).toEqual([
        { role: 'user', content: expect.stringContaining('rough words') },
      ]);
    });

    it.each([
      ['4096', 4_096],
      ['', 64_000],
      ['lots', 64_000],
      ['-5', 64_000],
      ['10.5', 64_000],
    ])('takes the output limit "%s" as %i tokens', async (configured, expected) => {
      reply = anthropicReply(['ok']);

      await enhanceNote({ ...env, WORK_DIARY_ANTHROPIC_MAX_TOKENS: configured });

      expect(received[0].body.max_tokens).toBe(expected);
    });

    it("does not send a token meant for other tools alongside the app's key", async () => {
      reply = anthropicReply(['ok']);

      await enhanceNote({ ...env, ANTHROPIC_AUTH_TOKEN: 'other-token' });

      expect(received[0].headers.authorization).toBe('Bearer test-anthropic-key');
      expect(JSON.stringify(received[0].headers)).not.toContain('other-token');
    });

    it.each(['max_tokens', 'refusal', null])(
      'reports an error, not completion, when the reply ends with %s',
      async (stopReason) => {
        reply = anthropicReply(['Half'], stopReason);

        const res = await enhanceNote(env);

        expect(res.text).toContain(text('Half') + FAILED);
        expect(res.text).not.toContain(DONE);
      },
    );
  });

  describe('openai', () => {
    const env = {
      WORK_DIARY_AI_PROVIDER: 'openai',
      WORK_DIARY_OPENAI_API_KEY: 'test-openai-key',
      WORK_DIARY_OPENAI_MODEL: 'chosen-openai-model',
    };

    it('streams the reply from the Chat Completions API', async () => {
      reply = openAiReply(['Better ', 'words.']);

      const res = await enhanceNote(env);

      expect(res.text).toBe(text('Better ') + text('words.') + DONE);
      expect(received).toHaveLength(1);
      const [request] = received;
      expect(request.url).toBe('/v1/chat/completions');
      expect(request.headers.authorization).toBe('Bearer test-openai-key');
      expect(request.body).toMatchObject({
        model: 'chosen-openai-model',
        stream: true,
        messages: [
          { role: 'system', content: expect.stringContaining('The artifact is a note') },
          { role: 'user', content: expect.stringContaining('rough words') },
        ],
      });
    });

    it.each(['length', 'content_filter', null])(
      'reports an error, not completion, when the reply ends with %s',
      async (finishReason) => {
        reply = openAiReply(['Half'], finishReason);

        const res = await enhanceNote(env);

        expect(res.text).toContain(text('Half') + FAILED);
        expect(res.text).not.toContain(DONE);
      },
    );
  });

  const openAiWithoutKey = { WORK_DIARY_AI_PROVIDER: 'openai', WORK_DIARY_OPENAI_MODEL: 'm' };

  it.each<[string, Record<string, string>]>([
    ['nothing is set', {}],
    ['only a key is set', { WORK_DIARY_ANTHROPIC_API_KEY: 'key' }],
    ['the provider has no key', openAiWithoutKey],
    ['only the other provider has a key', { ...openAiWithoutKey, WORK_DIARY_ANTHROPIC_API_KEY: 'k' }],
    [
      'Anthropic has no model',
      { WORK_DIARY_AI_PROVIDER: 'anthropic', WORK_DIARY_ANTHROPIC_API_KEY: 'key' },
    ],
    [
      'OpenAI has no model',
      { WORK_DIARY_AI_PROVIDER: 'openai', WORK_DIARY_OPENAI_API_KEY: 'key' },
    ],
    ['the provider is unknown', { WORK_DIARY_AI_PROVIDER: 'mystery' }],
    // The SDKs' own variables are for other tools: the app must be configured explicitly.
    ['only the SDK key variable is set', { ...openAiWithoutKey, OPENAI_API_KEY: 'k' }],
  ])('starts normally but is not configured when %s', async (_case, env) => {
    const res = await enhanceNote(env);

    expect(res.status).toBe(503);
    expect(res.body).toEqual({ reason: 'not_configured' });
    expect(received).toEqual([]);
  });
});
