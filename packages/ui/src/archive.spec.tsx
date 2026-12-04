import { render, screen, waitFor, within } from '@testing-library/react';
import { createMemoryHistory, RouterProvider } from '@tanstack/react-router';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { EntryResponseDto, FacetsDto, SearchResponseDto } from '@work-diary/shared';
import { createAppRouter } from './router';
import { createAppQueryClient, Providers } from './providers';

const SLUG = '2026-10-02T1430-decided-on-react';

let stored: EntryResponseDto;
let archivePosts: string[] = [];
/** How often each thing has been asked for. */
let requests: Record<'entry' | 'links' | 'facets' | 'library' | 'picker', number>;
/** The query string of every library search. */
let searches: URLSearchParams[] = [];

function entry(type: string, archived = false): EntryResponseDto {
  const frontmatter = { id: SLUG, date: '2026-10-02T14:30', type, title: 'Decided on React', tags: [], author: '' };
  return {
    slug: SLUG,
    frontmatter: (archived ? { ...frontmatter, archived } : frontmatter) as EntryResponseDto['frontmatter'],
    body: 'We chose React.',
    archived,
  };
}

const facets: FacetsDto = { types: [{ value: 'adr', count: 1 }], tags: [] };

const server = setupServer(
  http.get('/api/entries/:slug', () => {
    requests.entry++;
    return HttpResponse.json(stored);
  }),
  http.get('/api/entries/:slug/links', () => {
    requests.links++;
    return HttpResponse.json({ sourceEvents: [], referencedIn: [], brokenLinks: [] });
  }),
  http.get('/api/entries/:slug/snapshots', () => HttpResponse.json([])),
  http.get('/api/ai/status', () => HttpResponse.json({ configured: false })),
  http.get('/api/facets', () => {
    requests.facets++;
    return HttpResponse.json(facets);
  }),
  http.get('/api/search', ({ request }) => {
    const params = new URL(request.url).searchParams;
    // The link picker searches for events; the library, in these tests, for ADRs.
    if (params.get('type') === 'event') requests.picker++;
    else {
      requests.library++;
      searches.push(params);
    }
    return HttpResponse.json({ items: [], total: 0 } satisfies SearchResponseDto);
  }),
  http.post('/api/entries/:slug/:action', ({ params }) => {
    archivePosts.push(String(params.action));
    stored = entry(stored.frontmatter.type, params.action === 'archive');
    return HttpResponse.json(stored);
  }),
);

beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
beforeEach(() => {
  stored = entry('adr');
  archivePosts = [];
  searches = [];
  requests = { entry: 0, links: 0, facets: 0, library: 0, picker: 0 };
});
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

async function renderAt(path = `/entries/${SLUG}`) {
  const router = createAppRouter(createMemoryHistory({ initialEntries: [path] }));
  render(
    <Providers queryClient={createAppQueryClient()}>
      <RouterProvider router={router} />
    </Providers>,
  );
  await router.load();
  return router;
}

const documentZone = () => screen.findByRole('region', { name: 'Document' });
const actionsButton = async () => within(await documentZone()).findByRole('button', { name: 'More actions' });
async function openActions() {
  await userEvent.click(await actionsButton());
  return screen.getByRole('group', { name: 'Actions' });
}
const choose = async (action: string) => userEvent.click(within(await openActions()).getByRole('button', { name: action }));
const banner = () => screen.queryByRole('status', { name: 'Archived' });
const findBanner = () => screen.findByRole('status', { name: 'Archived' });

describe('archiving from the document', () => {
  it('offers Archive in the ⋯ menu, then shows the Archived banner', async () => {
    await renderAt();
    await actionsButton();
    expect(banner()).not.toBeInTheDocument();

    await choose('Archive');

    expect(await findBanner()).toHaveTextContent('Archived');
    expect(archivePosts).toEqual(['archive']);
    expect(screen.queryByRole('group', { name: 'Actions' })).not.toBeInTheDocument();
    const menu = await openActions();
    expect(within(menu).getAllByRole('button').map((b) => b.textContent)).toEqual(['Unarchive']);
  });

  it('unarchives from the banner', async () => {
    stored = entry('adr', true);
    await renderAt();

    await userEvent.click(within(await findBanner()).getByRole('button', { name: 'Unarchive' }));

    await waitFor(() => expect(banner()).not.toBeInTheDocument());
    expect(archivePosts).toEqual(['unarchive']);
    expect(await actionsButton()).toHaveFocus();
  });

  it('unarchives from the ⋯ menu', async () => {
    stored = entry('adr', true);
    await renderAt();
    await findBanner();

    await choose('Unarchive');

    await waitFor(() => expect(banner()).not.toBeInTheDocument());
    expect(archivePosts).toEqual(['unarchive']);
  });

  it('closes the ⋯ menu on Escape, returning focus to it', async () => {
    await renderAt();
    await openActions();

    await userEvent.keyboard('{Escape}');

    expect(screen.queryByRole('group', { name: 'Actions' })).not.toBeInTheDocument();
    expect(await actionsButton()).toHaveFocus();
  });

  it.each(['event', 'snapshot'])('offers no actions on a %s', async (type) => {
    stored = entry(type);
    await renderAt();
    await within(await documentZone()).findByRole('heading', { name: 'Decided on React' });

    expect(screen.queryByRole('button', { name: 'More actions' })).not.toBeInTheDocument();
  });

  it('says so when it cannot be done', async () => {
    server.use(http.post('/api/entries/:slug/archive', () => new HttpResponse(null, { status: 500 })));
    await renderAt();

    await choose('Archive');

    expect(await screen.findByRole('alert')).toHaveTextContent('Could not archive this entry.');
    expect(banner()).not.toBeInTheDocument();
  });

  it('refreshes the library, the facets, the link picker, the links and the entry', async () => {
    const router = await renderAt('/?type=adr');
    await screen.findByText('No entries match.');
    await waitFor(() => expect(requests.facets).toBe(1));
    await router.navigate({ to: '/entries/$slug', params: { slug: SLUG } });
    await actionsButton();
    await userEvent.type(await screen.findByRole('searchbox', { name: 'Search events to link' }), 'react');
    await waitFor(() => expect(requests.picker).toBe(1));
    const before = { ...requests };

    await choose('Archive');

    await findBanner();
    await waitFor(() => expect(requests.links).toBeGreaterThan(before.links));
    await waitFor(() => expect(requests.picker).toBeGreaterThan(before.picker));
    await router.navigate({ to: '/', search: { type: ['adr'] } });
    await waitFor(() => expect(requests.library).toBeGreaterThan(before.library));
    await waitFor(() => expect(requests.facets).toBeGreaterThan(before.facets));
    // The entry is shown as the API now has it.
    await router.navigate({ to: '/entries/$slug', params: { slug: SLUG } });
    expect(await findBanner()).toBeInTheDocument();
  });
});

describe('showing archived artifacts in the library', () => {
  const toggle = () => screen.findByRole('button', { name: 'Show archived' });
  const lastSearch = () => searches[searches.length - 1];

  it('asks for them only while the toggle is on, keeping it in the URL', async () => {
    const router = await renderAt('/?type=adr');
    expect(await toggle()).toHaveAttribute('aria-pressed', 'false');
    expect(lastSearch()!.has('archived')).toBe(false);

    await userEvent.click(await toggle());

    expect(await toggle()).toHaveAttribute('aria-pressed', 'true');
    await waitFor(() => expect(lastSearch()!.get('archived')).toBe('include'));
    expect(router.state.location.search).toEqual({ type: ['adr'], archived: true });

    await userEvent.click(await toggle());

    await waitFor(() => expect(router.state.location.search).toEqual({ type: ['adr'] }));
  });

  it('is on, with the filters open, for a URL that says so', async () => {
    await renderAt('/?type=adr&archived=true');

    expect(await toggle()).toHaveAttribute('aria-pressed', 'true');
    await waitFor(() => expect(lastSearch()!.get('archived')).toBe('include'));
  });

  it('asks for nothing by itself', async () => {
    await renderAt('/');
    await userEvent.click(await screen.findByRole('button', { name: /^Filters/ }));

    await userEvent.click(await toggle());

    expect(await toggle()).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText('Search or pick a filter')).toBeInTheDocument();
    expect(searches).toEqual([]);
  });

  it('is turned off by Clear', async () => {
    const router = await renderAt('/?type=adr&archived=true');

    await userEvent.click(await screen.findByRole('button', { name: 'Clear' }));

    await waitFor(() => expect(router.state.location.search).toEqual({}));
    expect(await toggle()).toHaveAttribute('aria-pressed', 'false');
  });
});
