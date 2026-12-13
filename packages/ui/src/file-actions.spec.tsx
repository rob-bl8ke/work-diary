import { render, screen, waitFor, within } from '@testing-library/react';
import { createMemoryHistory, RouterProvider } from '@tanstack/react-router';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { EntryResponseDto } from '@work-diary/shared';
import { createAppRouter } from './router';
import { createAppQueryClient, Providers } from './providers';

const SLUG = '2026-10-02T1430-decided-on-react';
const PATH = `C:\\Users\\Sam\\work diary\\2026\\10\\${SLUG}.md`;

function entry(type: string, archived = false): EntryResponseDto {
  const frontmatter = { id: SLUG, date: '2026-10-02T14:30', type, title: 'Decided on React', tags: [], author: '' };
  return { slug: SLUG, frontmatter: frontmatter as EntryResponseDto['frontmatter'], body: 'We chose React.', archived };
}

let stored: EntryResponseDto;
let revealed: { slug: string; contentType: string | null }[];
let revealStatus: number;

const server = setupServer(
  http.get('/api/entries/:slug/assets', () => HttpResponse.json([])),
  http.get('/api/entries/:slug', () => HttpResponse.json(stored)),
  http.get('/api/entries/:slug/file', () => HttpResponse.json({ path: PATH })),
  http.post('/api/entries/:slug/reveal', ({ params, request }) => {
    revealed.push({ slug: String(params.slug), contentType: request.headers.get('content-type') });
    return new HttpResponse(null, { status: revealStatus });
  }),
  http.get('/api/entries/:slug/links', () => HttpResponse.json({ sourceEvents: [], referencedIn: [], brokenLinks: [] })),
  http.get('/api/entries/:slug/snapshots', () => HttpResponse.json([])),
  http.get('/api/ai/status', () => HttpResponse.json({ configured: false })),
  http.get('/api/facets', () => HttpResponse.json({ types: [], tags: [] })),
);

vi.mock('./BodyEditor', () => ({ default: () => <textarea aria-label="Body" /> }));

beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
beforeEach(() => {
  stored = entry('note');
  revealed = [];
  revealStatus = 204;
});
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

async function openMenu() {
  const user = userEvent.setup();
  const router = createAppRouter(createMemoryHistory({ initialEntries: [`/entries/${SLUG}`] }));
  render(
    <Providers queryClient={createAppQueryClient()}>
      <RouterProvider router={router} />
    </Providers>,
  );
  await router.load();
  const zone = await screen.findByRole('region', { name: 'Document' });
  const open = async () => user.click(await within(zone).findByRole('button', { name: 'More actions' }));
  const choose = async (name: string) =>
    user.click(within(screen.getByRole('group', { name: 'Actions' })).getByRole('button', { name }));
  await open();
  return { user, zone, open, choose };
}

const offered = () =>
  within(screen.getByRole('group', { name: 'Actions' }))
    .getAllByRole('button')
    .map((button) => button.textContent);

describe("the document's file", () => {
  it.each([
    ['event', false, ['Show in folder', 'Copy file path', 'Delete']],
    ['note', false, ['Show in folder', 'Copy file path', 'Archive', 'Delete']],
    ['note', true, ['Show in folder', 'Copy file path', 'Unarchive', 'Delete']],
    ['snapshot', false, ['Show in folder', 'Copy file path']],
  ])('is offered in the ⋯ menu of a %s (archived: %s)', async (type, archived, actions) => {
    stored = entry(type, archived);

    await openMenu();

    expect(offered()).toEqual(actions);
  });

  it.each(['note', 'snapshot'])('is offered while editing a %s, without Archive or Delete', async (type) => {
    stored = entry(type);
    const { user, zone, open } = await openMenu();
    await user.keyboard('{Escape}');
    await user.click(within(zone).getByRole('button', { name: /^Edit/ }));

    await open();

    expect(offered()).toEqual(['Show in folder', 'Copy file path']);
  });

  it('is shown in its folder', async () => {
    const { choose } = await openMenu();

    await choose('Show in folder');

    await waitFor(() => expect(revealed).toEqual([{ slug: SLUG, contentType: 'application/json' }]));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('points to Copy file path when the file manager cannot be opened', async () => {
    revealStatus = 503;
    const { choose } = await openMenu();

    await choose('Show in folder');

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Could not open the file manager. Use Copy file path in the ⋯ menu instead.',
    );
  });

  it('has its absolute path copied', async () => {
    const { choose } = await openMenu();

    await choose('Copy file path');

    expect(await screen.findByRole('status')).toHaveTextContent('File path copied.');
    // user-event stands in for the clipboard.
    expect(await navigator.clipboard.readText()).toBe(PATH);
  });

  it('shows the path where the clipboard refuses it', async () => {
    const { choose } = await openMenu();
    vi.spyOn(navigator.clipboard, 'writeText').mockRejectedValue(new Error('refused'));

    await choose('Copy file path');

    expect(await screen.findByRole('alert')).toHaveTextContent(`Could not copy the file path. It is ${PATH}`);
  });

  it('says so when the path cannot be had', async () => {
    server.use(http.get('/api/entries/:slug/file', () => new HttpResponse(null, { status: 500 })));
    const { choose } = await openMenu();

    await choose('Copy file path');

    expect(await screen.findByRole('alert')).toHaveTextContent("Could not get this file's path.");
  });
});
