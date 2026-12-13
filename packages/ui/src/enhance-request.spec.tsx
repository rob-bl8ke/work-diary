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
const DONE = 'event: done\ndata: {}\n\n';
/** A whole reply of `text`. */
const reply = (text: string) => `data: ${JSON.stringify({ text })}\n\n${DONE}`;
/** A reply the provider gives up on. */
const FAILED = 'event: error\ndata: {"reason":"provider_error","message":"x"}\n\n';

let configured: boolean;
let type: string;
let guidance: string | undefined;
let archived: boolean;
/** The body of each POST /api/ai/enhance call, in order. */
let sent: unknown[];
/** What each successive call responds with. */
let streams: string[];

// No handler writes anything, so a save made by any of these would fail it.
const server = setupServer(
  http.get('/api/entries/:slug/assets', () => HttpResponse.json([])),
  http.get('/api/ai/status', () => HttpResponse.json({ configured })),
  http.post('/api/ai/enhance/:slug', async ({ request }) => {
    sent.push(await request.json());
    return new HttpResponse(streams.shift() ?? DONE, { headers: { 'Content-Type': 'text/event-stream' } });
  }),
  http.get('/api/entries/:slug/links', () => HttpResponse.json({ sourceEvents: [], referencedIn: [], brokenLinks: [] })),
  http.get('/api/entries/:slug/snapshots', () => HttpResponse.json([])),
  http.get('/api/entries/:slug', ({ params }) =>
    HttpResponse.json({
      slug: params.slug,
      frontmatter: {
        id: SLUG,
        date: '2026-10-03T11:00',
        type,
        title: 'Decided',
        tags: [],
        author: '',
        'enhance-instruction': guidance,
      },
      body: 'Live body',
      archived,
    }),
  ),
  http.get('/api/entries', () => HttpResponse.json({ items: [], total: 0 })),
);

beforeAll(() => {
  server.listen({ onUnhandledRequest: 'error' });
  // jsdom's AbortSignal is not the one Node's fetch expects, so passing `signal` throws.
  const patched = globalThis.fetch;
  globalThis.fetch = (input, init) => patched(input, init && { ...init, signal: undefined });
});
beforeEach(() => {
  configured = true;
  type = 'note';
  guidance = undefined;
  archived = false;
  sent = [];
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

type Scope = ReturnType<typeof within>;

const box = { name: 'Request' };
const followUp = { name: 'Follow-up request' };

/** Opens the entry, types `request` if given, and enhances. */
async function enhanced(request?: string) {
  const panel = await open();
  const button = await panel.findByRole('button', { name: 'Enhance' });
  if (request) await userEvent.type(panel.getByRole('textbox', box), request);
  await userEvent.click(button);
  const preview = within(await panel.findByRole('region', { name: 'Enhance preview' }));
  return { panel, preview };
}

async function refine(preview: Scope, request: string) {
  await userEvent.type(await preview.findByRole('textbox', followUp), request);
  await userEvent.click(preview.getByRole('button', { name: 'Refine' }));
}

describe('a request', () => {
  it.each(['note', 'starter', 'template'])('can be typed on %s entries', async (t) => {
    type = t;
    const panel = await open();
    expect(await panel.findByRole('textbox', box)).toBeEnabled();
  });

  it('is sent with Enhance, for that run only', async () => {
    streams = [reply('Shorter')];
    const { panel, preview } = await enhanced('Be brief');
    await preview.findByRole('button', { name: 'Apply' });
    expect(sent).toEqual([{ request: 'Be brief' }]);

    await userEvent.click(preview.getByRole('button', { name: 'Discard' }));
    expect(panel.getByRole('textbox', box)).toHaveValue('');
    await userEvent.click(panel.getByRole('button', { name: 'Enhance' }));
    await panel.findByRole('button', { name: 'Apply' });

    expect(sent[1]).toEqual({});
  });

  it('is left out when the box is empty', async () => {
    await enhanced();
    await vi.waitFor(() => expect(sent).toEqual([{}]));
  });

  it('is not offered with no provider', async () => {
    configured = false;
    const panel = await open();
    await panel.findByRole('button', { name: 'Enhance' });
    expect(panel.queryByRole('textbox', box)).not.toBeInTheDocument();
  });

  it('cannot be typed on an archived artifact', async () => {
    archived = true;
    const panel = await open();
    expect(await panel.findByRole('textbox', box)).toBeDisabled();
  });
});

describe('Refine', () => {
  it('sends the follow-up with the preview, and the reply replaces it', async () => {
    streams = [reply('First'), reply('Second')];
    const { preview } = await enhanced('Be brief');
    await refine(preview, 'Add a heading');

    expect(await preview.findByText('Second')).toBeInTheDocument();
    expect(preview.queryByText('First')).not.toBeInTheDocument();
    expect(sent[1]).toEqual({ request: 'Add a heading', draft: 'First' });
    expect(preview.getByRole('textbox', followUp)).toHaveValue('');
  });

  it('waits for something to be typed', async () => {
    streams = [reply('First')];
    const { preview } = await enhanced();
    expect(await preview.findByRole('button', { name: 'Refine' })).toBeDisabled();
  });

  it('is repeated by Regenerate with its request and draft', async () => {
    streams = [reply('First'), reply('Second'), reply('Third')];
    const { preview } = await enhanced('Be brief');
    await refine(preview, 'Add a heading');
    await preview.findByText('Second');
    await userEvent.click(await preview.findByRole('button', { name: 'Regenerate' }));

    await preview.findByText('Third');
    expect(sent[2]).toEqual({ request: 'Add a heading', draft: 'First' });
  });

  it('is repeated by Retry with its request and draft', async () => {
    streams = [reply('First'), FAILED, reply('Second')];
    const { preview } = await enhanced();
    await refine(preview, 'Add a heading');
    await userEvent.click(await preview.findByRole('button', { name: 'Retry' }));

    await preview.findByText('Second');
    expect(sent[2]).toEqual({ request: 'Add a heading', draft: 'First' });
  });

  const back = { name: 'Back to previous preview' };

  it('can be backed out of when it fails, even after a Retry', async () => {
    streams = [reply('First'), FAILED, FAILED, reply('Third')];
    const { preview } = await enhanced();
    await refine(preview, 'Add a heading');
    await userEvent.click(await preview.findByRole('button', { name: 'Retry' }));
    await userEvent.click(await preview.findByRole('button', back));

    expect(preview.getByText('First')).toBeInTheDocument();
    expect(preview.getByRole('button', { name: 'Apply' })).toBeEnabled();
    expect(preview.queryByRole('alert')).not.toBeInTheDocument();
    // The follow-up that failed is there to send again, or to change.
    expect(preview.getByRole('textbox', followUp)).toHaveValue('Add a heading');

    // What came back is the earlier run's reply, so Regenerate repeats that run.
    await userEvent.click(preview.getByRole('button', { name: 'Regenerate' }));
    await preview.findByText('Third');
    expect(sent[3]).toEqual({});
  });

  it('leaves nothing to go back to when a first Enhance fails', async () => {
    streams = [FAILED];
    const { preview } = await enhanced('Be brief');
    await preview.findByRole('button', { name: 'Retry' });

    expect(preview.queryByRole('button', back)).not.toBeInTheDocument();
  });
});

describe('Add request to guidance', () => {
  const add = { name: 'Add request to guidance' };
  const guidanceBox = (panel: Scope) => panel.getByRole('textbox', { name: 'Guidance' });

  it('appends to the guidance text area, unfolded and unsaved', async () => {
    guidance = 'An incident review.';
    const { panel } = await enhanced('Keep it blameless');
    await userEvent.click(await panel.findByRole('button', add));

    expect(guidanceBox(panel)).toHaveValue('An incident review.\n\nKeep it blameless');
    expect(guidanceBox(panel)).toBeVisible();
    expect(panel.getByRole('button', { name: 'Save guidance' })).toBeEnabled();
    expect(panel.getByRole('button', add)).toBeDisabled();
  });

  it('is still offered where the guidance only happens to end in the same words', async () => {
    guidance = 'Do not be brief';
    const { panel } = await enhanced('be brief');

    expect(await panel.findByRole('button', add)).toBeEnabled();
  });

  it('takes the last request, and is still offered once the preview has gone', async () => {
    streams = [reply('First'), reply('Second')];
    const { panel, preview } = await enhanced('Be brief');
    await refine(preview, 'Add a heading');
    await preview.findByText('Second');
    await userEvent.click(preview.getByRole('button', { name: 'Discard' }));
    await userEvent.click(panel.getByRole('button', add));

    expect(guidanceBox(panel)).toHaveValue('Add a heading');
  });

  it('is not offered before anything has been asked', async () => {
    const { panel, preview } = await enhanced();
    await preview.findByRole('button', { name: 'Apply' });
    expect(panel.queryByRole('button', add)).not.toBeInTheDocument();
  });

  it.each(['starter', 'template'])('is not offered on a %s', async (t) => {
    type = t;
    const { panel, preview } = await enhanced('Be brief');
    await preview.findByRole('button', { name: 'Apply' });
    expect(panel.queryByRole('button', add)).not.toBeInTheDocument();
  });
});
