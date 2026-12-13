import { render, screen, within } from '@testing-library/react';
import { createMemoryHistory, RouterProvider } from '@tanstack/react-router';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createAppRouter } from './router';
import { createAppQueryClient, Providers } from './providers';

vi.mock('./BodyEditor', () => ({
  default: ({ value }: { value: string }) => <textarea aria-label="Editor" defaultValue={value} />,
}));

const SLUG = '2026-10-03T1100-decided';
const sse = (text: string) => `data: ${JSON.stringify({ text })}\n\n`;
const DONE = 'event: done\ndata: {}\n\n';

let configured: boolean;
let type: string;
let body: string;
let calls: string[];
let snapshotTitles: string[];
let puts: string[];
/** What each successive POST /api/ai/enhance call responds with: SSE chunks, then optionally a mid-stream failure. */
let streams: { chunks: string[]; fail?: boolean }[];

function streamResponse({ chunks, fail }: { chunks: string[]; fail?: boolean }) {
  const enc = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const c of chunks) controller.enqueue(enc.encode(c));
      if (fail) controller.error(new TypeError('network error'));
      else controller.close();
    },
  });
  return new HttpResponse(stream, { headers: { 'Content-Type': 'text/event-stream' } });
}

const server = setupServer(
  http.get('/api/entries/:slug/assets', () => HttpResponse.json([])),
  http.get('/api/ai/status', () => HttpResponse.json({ configured })),
  http.post('/api/ai/enhance/:slug', ({ params }) => {
    calls.push(params.slug as string);
    return streamResponse(streams.shift() ?? { chunks: [DONE] });
  }),
  http.get('/api/entries/:slug/links', () => HttpResponse.json({ sourceEvents: [], referencedIn: [], brokenLinks: [] })),
  http.get('/api/entries/:slug/snapshots', () => HttpResponse.json([])),
  http.post('/api/entries/:slug/snapshots', async ({ request }) => {
    snapshotTitles.push(((await request.json()) as { title: string }).title);
    return HttpResponse.json({ slug: 'backup' }, { status: 201 });
  }),
  http.put('/api/entries/:slug', async ({ params, request }) => {
    // The backup must exist before the body is overwritten.
    expect(snapshotTitles).toEqual(['Pre-Enhance backup']);
    const next = ((await request.json()) as { body: string }).body;
    puts.push(next);
    body = next;
    return HttpResponse.json({ slug: params.slug, frontmatter: fm(), body });
  }),
  http.get('/api/entries/:slug', ({ params }) =>
    HttpResponse.json({ slug: params.slug, frontmatter: fm(), body }),
  ),
  http.get('/api/entries', () => HttpResponse.json([])),
);
const fm = () => ({ id: SLUG, date: '2026-10-03T11:00', type, title: 'Decided', tags: [], author: '' });

beforeAll(() => {
  server.listen({ onUnhandledRequest: 'error' });
  // jsdom's AbortSignal is not the one Node's fetch expects, so passing `signal` throws. Aborting is
  // not under test here, so the signal is dropped on its way in.
  const patched = globalThis.fetch;
  globalThis.fetch = (input, init) => patched(input, init && { ...init, signal: undefined });
});
beforeEach(() => {
  configured = true;
  type = 'note';
  body = 'Live body';
  calls = [];
  snapshotTitles = [];
  puts = [];
  streams = [];
});
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

async function open() {
  const router = createAppRouter(createMemoryHistory({ initialEntries: [`/entries/${SLUG}`] }));
  render(
    <Providers queryClient={createAppQueryClient()}>
      <RouterProvider router={router} />
    </Providers>,
  );
  await router.load();
  return within(await screen.findByRole('complementary', { name: 'Context drawer' }));
}

describe('Enhance button', () => {
  it.each(['note', 'starter', 'template'])('is offered on %s entries', async (t) => {
    type = t;
    const panel = await open();
    expect(await panel.findByRole('button', { name: 'Enhance' })).toBeEnabled();
  });

  it.each(['event', 'snapshot', 'runbook', 'adr', 'plan'])('is absent on %s entries', async (t) => {
    type = t;
    const panel = await open();
    await panel.findByRole('heading', { name: 'Context' });
    await screen.findByText('Live body');
    expect(panel.queryByRole('button', { name: 'Enhance' })).not.toBeInTheDocument();
  });

  it('is disabled with the setup hint when no provider is configured', async () => {
    configured = false;
    const panel = await open();
    const button = await panel.findByRole('button', { name: 'Enhance' });
    expect(button).toBeDisabled();
    expect(button).toHaveAccessibleDescription('Configure AI in .env to enable');
    expect(button).toHaveAttribute('title', 'Configure AI in .env to enable');
  });
});

describe('Enhance preview', () => {
  it('streams the reply into the preview and offers Apply, Discard and Regenerate', async () => {
    streams = [{ chunks: [sse('## Context\n\n'), sse('Better'), DONE] }];
    const panel = await open();
    await userEvent.click(await panel.findByRole('button', { name: 'Enhance' }));

    const preview = await panel.findByRole('region', { name: 'Enhance preview' });
    expect(await within(preview).findByText(/Better/)).toBeInTheDocument();
    expect(preview.textContent).toContain('## Context');
    expect(await within(preview).findByRole('button', { name: 'Apply' })).toBeEnabled();
    expect(within(preview).getByRole('button', { name: 'Discard' })).toBeInTheDocument();
    expect(within(preview).getByRole('button', { name: 'Regenerate' })).toBeInTheDocument();
    expect(calls).toEqual([SLUG]);
  });

  it('Apply takes a Pre-Enhance backup, overwrites the body, and closes the preview', async () => {
    streams = [{ chunks: [sse('New body'), DONE] }];
    const panel = await open();
    await userEvent.click(await panel.findByRole('button', { name: 'Enhance' }));
    await userEvent.click(await panel.findByRole('button', { name: 'Apply' }));

    expect(await screen.findByText('New body', { selector: '.document-body *' })).toBeInTheDocument();
    expect(snapshotTitles).toEqual(['Pre-Enhance backup']);
    expect(puts).toEqual(['New body']);
    expect(panel.queryByRole('region', { name: 'Enhance preview' })).not.toBeInTheDocument();
  });

  it('Discard closes the preview and touches nothing', async () => {
    streams = [{ chunks: [sse('New body'), DONE] }];
    const panel = await open();
    await userEvent.click(await panel.findByRole('button', { name: 'Enhance' }));
    await userEvent.click(await panel.findByRole('button', { name: 'Discard' }));

    expect(panel.queryByRole('region', { name: 'Enhance preview' })).not.toBeInTheDocument();
    expect(snapshotTitles).toEqual([]);
    expect(puts).toEqual([]);
  });

  it('Regenerate replaces the current reply with a new stream', async () => {
    streams = [{ chunks: [sse('First'), DONE] }, { chunks: [sse('Second'), DONE] }];
    const panel = await open();
    await userEvent.click(await panel.findByRole('button', { name: 'Enhance' }));
    const preview = await panel.findByRole('region', { name: 'Enhance preview' });
    await within(preview).findByText('First');
    await userEvent.click(await within(preview).findByRole('button', { name: 'Regenerate' }));

    expect(await within(preview).findByText('Second')).toBeInTheDocument();
    expect(within(preview).queryByText('First')).not.toBeInTheDocument();
    expect(calls).toHaveLength(2);
  });

  it('shows an inline error with Retry when the stream is interrupted, keeping Apply unavailable', async () => {
    streams = [{ chunks: [sse('Partial')], fail: true }, { chunks: [sse('Whole'), DONE] }];
    const panel = await open();
    await userEvent.click(await panel.findByRole('button', { name: 'Enhance' }));
    const preview = await panel.findByRole('region', { name: 'Enhance preview' });

    expect(await within(preview).findByRole('alert')).toHaveTextContent(/interrupted|failed/i);
    expect(within(preview).queryByRole('button', { name: 'Apply' })).not.toBeInTheDocument();
    await userEvent.click(within(preview).getByRole('button', { name: 'Retry' }));

    expect(await within(preview).findByText('Whole')).toBeInTheDocument();
    expect(within(preview).queryByRole('alert')).not.toBeInTheDocument();
    expect(await within(preview).findByRole('button', { name: 'Apply' })).toBeInTheDocument();
  });

  it('treats an SSE error event as a failure too', async () => {
    streams = [{ chunks: [sse('Partial'), 'event: error\ndata: {"reason":"timeout","message":"x"}\n\n'] }];
    const panel = await open();
    await userEvent.click(await panel.findByRole('button', { name: 'Enhance' }));
    const preview = await panel.findByRole('region', { name: 'Enhance preview' });
    expect(await within(preview).findByRole('alert')).toBeInTheDocument();
    expect(within(preview).queryByRole('button', { name: 'Apply' })).not.toBeInTheDocument();
  });
});
