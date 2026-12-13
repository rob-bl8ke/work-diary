import { render, screen, waitFor, within } from '@testing-library/react';
import { createMemoryHistory, RouterProvider } from '@tanstack/react-router';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { EntryResponseDto, FacetsDto, SearchResponseDto } from '@work-diary/shared';
import { createAppRouter } from './router';
import { createAppQueryClient, Providers } from './providers';

// Monaco needs a real browser; a textarea stands in for it.
vi.mock('./BodyEditor', () => ({
  default: ({ value, onChange, readOnly }: { value: string; onChange: (v: string) => void; readOnly?: boolean }) => (
    <textarea aria-label="Editor" value={value} readOnly={readOnly} onChange={(e) => onChange(e.target.value)} />
  ),
}));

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
  http.get('/api/entries/:slug/assets', () => HttpResponse.json([])),
  http.get('/api/entries/:slug/file', () => HttpResponse.json({ path: '/diary/entry.md' })),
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
  stored = entry('note');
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
    expect(within(menu).getAllByRole('button').map((b) => b.textContent)).toEqual(['Show in folder', 'Copy file path', 'Unarchive', 'Delete']);
  });

  it('unarchives from the banner', async () => {
    stored = entry('note', true);
    await renderAt();

    await userEvent.click(within(await findBanner()).getByRole('button', { name: 'Unarchive' }));

    await waitFor(() => expect(banner()).not.toBeInTheDocument());
    expect(archivePosts).toEqual(['unarchive']);
    expect(await actionsButton()).toHaveFocus();
  });

  it('unarchives from the ⋯ menu', async () => {
    stored = entry('note', true);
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

  it('does not offer to archive an event', async () => {
    stored = entry('event');
    await renderAt();

    const menu = await openActions();

    expect(within(menu).getAllByRole('button').map((b) => b.textContent)).toEqual(['Show in folder', 'Copy file path', 'Delete']);
  });

  it('offers neither Archive nor Delete on a snapshot', async () => {
    stored = entry('snapshot');
    await renderAt();

    const menu = await openActions();

    expect(within(menu).getAllByRole('button').map((b) => b.textContent)).toEqual(['Show in folder', 'Copy file path']);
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

describe('an archived artifact is read-only', () => {
  const EVENT = '2026-10-01T0900-saw-it';
  const cited = { slug: EVENT, found: true as const, title: 'Saw it', date: '2026-10-01T09:00' };

  /** The artifact, with a tag, so that there is one to remove. */
  function tagged(archived: boolean) {
    const made = entry('note', archived);
    made.frontmatter.tags = ['kafka'];
    return made;
  }

  beforeEach(() => {
    stored = tagged(true);
    server.use(
      http.get('/api/entries/:slug/links', () => HttpResponse.json({ sourceEvents: [cited], referencedIn: [], brokenLinks: [] })),
      http.get('/api/ai/status', () => HttpResponse.json({ configured: true })),
      http.post('/api/entries/:slug/unarchive', () => {
        stored = tagged(false);
        return HttpResponse.json(stored);
      }),
    );
  });

  const drawer = () => screen.findByRole('complementary', { name: 'Context drawer' });
  const unarchive = async () => userEvent.click(within(await findBanner()).getByRole('button', { name: 'Unarchive' }));

  it('disables the editor until it is unarchived', async () => {
    await renderAt();
    await findBanner();
    const edit = within(await documentZone()).getByRole('button', { name: 'Edit' });
    expect(edit).toBeDisabled();

    await unarchive();

    await waitFor(() => expect(edit).toBeEnabled());
  });

  it('disables the tag editor until it is unarchived', async () => {
    await renderAt();
    await findBanner();
    const tags = within(within(await documentZone()).getByRole('group', { name: 'Tags' }));
    expect(tags.getByRole('button', { name: 'Remove tag kafka' })).toBeDisabled();
    expect(tags.getByRole('button', { name: 'Add tag' })).toBeDisabled();
    // The tag still leads to the library.
    expect(tags.getByRole('link', { name: 'kafka' })).toBeInTheDocument();

    await unarchive();

    await waitFor(() => expect(tags.getByRole('button', { name: 'Add tag' })).toBeEnabled());
    expect(tags.getByRole('button', { name: 'Remove tag kafka' })).toBeEnabled();
  });

  it('disables the source-event controls until it is unarchived', async () => {
    await renderAt();
    const panel = within(await drawer());
    const unlink = await panel.findByRole('button', { name: 'Unlink Saw it' });
    expect(unlink).toBeDisabled();
    expect(panel.getByRole('searchbox', { name: 'Search events to link' })).toBeDisabled();

    await unarchive();

    await waitFor(() => expect(unlink).toBeEnabled());
    expect(panel.getByRole('searchbox', { name: 'Search events to link' })).toBeEnabled();
  });

  it('disables Enhance, which would rewrite the body', async () => {
    await renderAt();
    const enhance = await within(await drawer()).findByRole('button', { name: 'Enhance' });
    await waitFor(() => expect(enhance).toHaveAccessibleDescription('Unarchive to enhance'));
    expect(enhance).toBeDisabled();

    await unarchive();

    await waitFor(() => expect(enhance).toBeEnabled());
  });

  it('cannot be unlinked from the event it cites', async () => {
    stored = entry('event');
    const referrer = { date: '2026-10-03T11:00', type: 'adr', tags: [], author: '', cites: true };
    server.use(
      http.get('/api/entries/:slug/links', () =>
        HttpResponse.json({
          sourceEvents: [],
          referencedIn: [
            { ...referrer, slug: 'adr-old', title: 'Old', archived: true },
            { ...referrer, slug: 'adr-live', title: 'Live', archived: false },
          ],
          brokenLinks: [],
        }),
      ),
    );
    await renderAt();
    const panel = within(await drawer());

    expect(await panel.findByRole('button', { name: 'Unlink Old' })).toBeDisabled();
    expect(panel.getByRole('button', { name: 'Unlink Live' })).toBeEnabled();
  });

  it('cannot have a snapshot restored into it', async () => {
    const SNAP = '2026-10-05T0900-v1';
    const snapshot = entry('snapshot');
    snapshot.slug = SNAP;
    Object.assign(snapshot.frontmatter, { id: SNAP, 'snapshot-of': SLUG });
    server.use(http.get('/api/entries/:slug', ({ params }) => HttpResponse.json(params.slug === SNAP ? snapshot : stored)));
    await renderAt(`/entries/${SNAP}`);
    const panel = within(await drawer());

    expect(await panel.findByText('Unarchive the artifact to restore this version.')).toBeInTheDocument();
    expect(panel.getByRole('button', { name: 'Restore this version' })).toBeDisabled();
  });

  it('stops an edit already under way from being saved, keeping the draft', async () => {
    stored = tagged(false);
    server.use(
      // Archived elsewhere since the page was read.
      http.put('/api/entries/:slug', () => {
        stored = tagged(true);
        return new HttpResponse(null, { status: 409 });
      }),
    );
    await renderAt();
    const zone = within(await documentZone());
    await userEvent.click(await zone.findByRole('button', { name: 'Edit' }));
    const editor = await zone.findByRole('textbox', { name: 'Editor' });
    await userEvent.type(editor, ' And more.');

    await userEvent.click(zone.getByRole('button', { name: 'Save' }));

    await findBanner();
    expect(zone.getByRole('button', { name: 'Save' })).toBeDisabled();
    expect(editor).toHaveAttribute('readonly');
    expect(zone.queryByRole('textbox', { name: 'Title' })).not.toBeInTheDocument();

    await unarchive();

    await waitFor(() => expect(zone.getByRole('button', { name: 'Save' })).toBeEnabled());
    expect(editor).toHaveValue('We chose React. And more.');
    expect(editor).not.toHaveAttribute('readonly');
  });

  describe('on a page read before it was archived', () => {
    /** Archived elsewhere: the write that finds out is refused. */
    const refuse = () => {
      stored = tagged(true);
      return new HttpResponse(null, { status: 409 });
    };

    beforeEach(() => {
      stored = tagged(false);
    });

    it('disables the source-event controls once unlinking is refused', async () => {
      server.use(http.delete('/api/entries/:slug/source-events/:eventSlug', refuse));
      await renderAt();
      const panel = within(await drawer());
      const unlink = await panel.findByRole('button', { name: 'Unlink Saw it' });

      await userEvent.click(unlink);

      await findBanner();
      expect(unlink).toBeDisabled();
      expect(panel.getByRole('searchbox', { name: 'Search events to link' })).toBeDisabled();
    });

    it('disables the source-event controls once linking is refused', async () => {
      const found = { slug: 'evt-new', date: '2026-10-02T09:00', type: 'event', title: 'New', tags: [], author: '', archived: false, snippet: '' };
      server.use(
        http.get('/api/search', () => HttpResponse.json({ items: [found], total: 1 })),
        http.post('/api/entries/:slug/source-events', refuse),
      );
      await renderAt();
      const panel = within(await drawer());
      const box = await panel.findByRole('searchbox', { name: 'Search events to link' });
      await userEvent.type(box, 'new');

      await userEvent.click(await panel.findByRole('button', { name: 'Add New' }));

      await findBanner();
      expect(box).toBeDisabled();
      expect(panel.getByRole('button', { name: 'Add New' })).toBeDisabled();
    });

    it('takes no backup snapshot when applying an enhancement', async () => {
      const writes: string[] = [];
      server.use(
        http.post('/api/ai/enhance/:slug', () => {
          const events = 'data: {"text":"Better."}\n\nevent: done\ndata: {}\n\n';
          return new HttpResponse(events, { headers: { 'Content-Type': 'text/event-stream' } });
        }),
        http.post('/api/entries/:slug/snapshots', () => {
          writes.push('snapshot');
          return HttpResponse.json(stored);
        }),
      );
      await renderAt();
      const panel = within(await drawer());
      const enhance = await panel.findByRole('button', { name: 'Enhance' });
      await waitFor(() => expect(enhance).toBeEnabled());
      await userEvent.click(enhance);
      const apply = await panel.findByRole('button', { name: 'Apply' });
      stored = tagged(true);

      await userEvent.click(apply);

      await findBanner();
      expect(apply).toBeDisabled();
      expect(writes).toEqual([]);
    });

    it('disables Restore once restoring is refused', async () => {
      const SNAP = '2026-10-05T0900-v1';
      const snapshot = entry('snapshot');
      snapshot.slug = SNAP;
      Object.assign(snapshot.frontmatter, { id: SNAP, 'snapshot-of': SLUG });
      server.use(
        http.get('/api/entries/:slug', ({ params }) => HttpResponse.json(params.slug === SNAP ? snapshot : stored)),
        http.post('/api/entries/:slug/restore', refuse),
      );
      await renderAt(`/entries/${SNAP}`);
      const panel = within(await drawer());
      const restore = await panel.findByRole('button', { name: 'Restore this version' });
      await waitFor(() => expect(restore).toBeEnabled());

      await userEvent.click(restore);

      await waitFor(() => expect(restore).toBeDisabled());
    });
  });
});
