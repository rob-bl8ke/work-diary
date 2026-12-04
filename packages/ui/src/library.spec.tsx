import { render, screen, waitFor, within } from '@testing-library/react';
import { createMemoryHistory, RouterProvider } from '@tanstack/react-router';
import userEvent from '@testing-library/user-event';
import { delay, http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import {
  SNIPPET_MATCH_END as END,
  SNIPPET_MATCH_START as START,
  type EntrySummaryDto,
  type FacetsDto,
  type SearchResponseDto,
  type SearchResultDto,
} from '@work-diary/shared';
import { createAppRouter } from './router';
import { createAppQueryClient, Providers } from './providers';

const entry = (over: Partial<SearchResultDto> = {}): SearchResultDto => ({
  slug: '2026-10-02T1430-decided-on-react',
  date: '2026-10-02T14:30',
  type: 'adr',
  title: 'Decided on React',
  tags: ['frontend', 'auth'],
  service: 'my-api',
  author: '',
  snippet: '',
  ...over,
});
const older = entry({ slug: 'older', title: 'Older note', type: 'note', date: '2026-09-01T09:00', tags: [] });
const response = (items: SearchResultDto[], total = items.length): SearchResponseDto => ({ items, total });

const facets: FacetsDto = {
  types: [
    { value: 'adr', count: 2 },
    { value: 'note', count: 1 },
  ],
  tags: [
    { value: 'auth', count: 2 },
    { value: 'perf', count: 1 },
  ],
  services: [
    { value: 'api', count: 2 },
    { value: 'web', count: 1 },
  ],
};

/** The query string of every search the library made. */
let searches: URLSearchParams[] = [];
let entryListCalls = 0;
const server = setupServer(
  http.get('/api/entries', () => {
    entryListCalls++;
    return HttpResponse.json([] satisfies EntrySummaryDto[]);
  }),
  http.get('/api/entries/:slug', () => new HttpResponse(null, { status: 404 })),
  http.get('/api/facets', () => HttpResponse.json(facets)),
  http.get('/api/search', ({ request }) => {
    const params = new URL(request.url).searchParams;
    searches.push(params);
    return HttpResponse.json(
      params.get('q')
        ? response([entry({ snippet: `we chose ${START}React${END} for the UI` })])
        : response([entry(), older]),
    );
  }),
);
beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
afterEach(() => {
  server.resetHandlers();
  searches = [];
  entryListCalls = 0;
});
afterAll(() => server.close());

async function renderAt(path: string) {
  const history = createMemoryHistory({ initialEntries: [path] });
  const router = createAppRouter(history);
  render(
    <Providers queryClient={createAppQueryClient()}>
      <RouterProvider router={router} />
    </Providers>,
  );
  await router.load();
  return { router, history };
}

const titles = () => screen.getAllByRole('listitem').map((c) => within(c).getByRole('heading').textContent);

describe('library entry list', () => {
  it('shows a prompt and requests no entries until a search or filter is set', async () => {
    await renderAt('/');
    expect(await screen.findByText('Search or pick a filter')).toBeInTheDocument();
    await new Promise((r) => setTimeout(r, 300));
    expect(searches).toEqual([]);
    expect(entryListCalls).toBe(0);
    expect(screen.queryByRole('listitem')).toBeNull();
  });

  it('lists the entries the API returns, with title, date, type badge and tag chips', async () => {
    await renderAt('/?type=adr');
    const cards = await screen.findAllByRole('listitem');
    expect(cards.map((c) => within(c).getByRole('heading').textContent)).toEqual([
      'Decided on React',
      'Older note',
    ]);
    const first = cards[0]!;
    expect(within(first).getByText('adr')).toBeInTheDocument();
    expect(within(first).getByText('2026-10-02')).toBeInTheDocument();
    expect(within(first).getByText('frontend')).toBeInTheDocument();
    expect(within(first).getByText('auth')).toBeInTheDocument();
  });

  it('searches via the search bar and shows the matched snippet', async () => {
    await renderAt('/');
    await userEvent.type(await screen.findByRole('searchbox'), 'react');
    expect(await screen.findByText('React', { selector: 'mark' })).toBeInTheDocument();
    // One request for the whole word, not one per keystroke.
    expect(searches.map((params) => params.get('q'))).toEqual(['react']);
    expect(screen.getAllByRole('listitem')).toHaveLength(1);
  });

  it('restores the search from the URL on reload', async () => {
    const { router } = await renderAt('/');
    await userEvent.type(await screen.findByRole('searchbox'), 'react');
    await screen.findByText('React', { selector: 'mark' });
    const url = router.history.location.href;
    expect(url).toContain('q=');

    document.body.innerHTML = '';
    await renderAt(url);
    expect(await screen.findByRole('searchbox')).toHaveValue('react');
    expect(await screen.findByText('React', { selector: 'mark' })).toBeInTheDocument();
  });

  it('puts the search box back in step when the URL changes from elsewhere', async () => {
    const { router } = await renderAt('/');
    await userEvent.type(await screen.findByRole('searchbox'), 'react');
    await screen.findByText('React', { selector: 'mark' });

    await router.navigate({ to: '/', search: {} });
    await waitFor(() => expect(screen.getByRole('searchbox')).toHaveValue(''));
    expect(await screen.findByText('Search or pick a filter')).toBeInTheDocument();

    await router.navigate({ to: '/', search: { q: 'react' } });
    await waitFor(() => expect(screen.getByRole('searchbox')).toHaveValue('react'));
  });

  it('does not search again after back/forward from an entry', async () => {
    const { history } = await renderAt('/');
    await userEvent.type(await screen.findByRole('searchbox'), 'react');
    await screen.findByText('React', { selector: 'mark' });
    await userEvent.click(await screen.findByRole('link', { name: /Decided on React/ }));
    await screen.findByRole('region', { name: 'Document' });
    const before = searches.length;

    history.back();
    expect(await screen.findByRole('searchbox')).toHaveValue('react');
    await new Promise((r) => setTimeout(r, 600));
    expect(searches.length).toBe(before);
    expect(screen.queryByText('Loading…')).not.toBeInTheDocument();
    expect(screen.getAllByRole('listitem')).toHaveLength(1);

    history.forward();
    await screen.findByRole('region', { name: 'Document' });
    history.back();
    await screen.findByRole('searchbox');
    await new Promise((r) => setTimeout(r, 600));
    expect(searches.length).toBe(before);
  });

  it('does not keep showing the old results while navigation loads a different search', async () => {
    const { router } = await renderAt('/?q=react');
    await screen.findByText('React', { selector: 'mark' });
    server.use(
      http.get('/api/search', async () => {
        await delay(300);
        return HttpResponse.json(response([entry({ title: 'Other hit', snippet: 'other' })]));
      }),
    );

    await router.navigate({ to: '/', search: { q: 'other' } });
    expect(screen.queryByText('React', { selector: 'mark' })).not.toBeInTheDocument();
    expect(await screen.findByText('Other hit')).toBeInTheDocument();
  });

  it('keeps the old results visible while typing loads the next ones', async () => {
    await renderAt('/?type=adr');
    await screen.findAllByRole('listitem');
    server.use(
      http.get('/api/search', async () => {
        await delay(300);
        return HttpResponse.json(response([entry({ snippet: 'fresh' })]));
      }),
    );
    await userEvent.type(screen.getByRole('searchbox'), 'x');
    await waitFor(() => expect(screen.getByRole('searchbox')).toHaveValue('x'));
    await new Promise((r) => setTimeout(r, 350));
    expect(screen.getAllByRole('listitem')).toHaveLength(2);
    expect(await screen.findByText('fresh')).toBeInTheDocument();
  });

  it('shows the snippet as plain text with the matched words highlighted', async () => {
    await renderAt('/?q=react');
    const mark = await screen.findByText('React', { selector: 'mark' });
    const snippet = mark.closest('p')!;
    expect(snippet).toHaveTextContent('we chose React for the UI');
    expect(snippet.textContent).not.toMatch(/[]/);
  });

  it('shows a footer below the work area', async () => {
    await renderAt('/');
    expect(await screen.findByRole('contentinfo')).toBeInTheDocument();
  });

  it('opens an entry at /entries/:slug when its card is clicked', async () => {
    const { router } = await renderAt('/?q=react');
    await userEvent.click(await screen.findByRole('link', { name: /Decided on React/ }));
    expect(await screen.findByRole('region', { name: 'Document' })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/entries/2026-10-02T1430-decided-on-react');
  });

  const capped = (total: number) =>
    response(
      Array.from({ length: 200 }, (_, i) => entry({ slug: `e${i}`, title: `Entry ${i}` })),
      total,
    );

  it('renders only a window of a 200-entry list', async () => {
    server.use(http.get('/api/search', () => HttpResponse.json(capped(200))));
    await renderAt('/?type=adr');
    await screen.findByText('Entry 0');
    const rendered = screen.getAllByRole('listitem').length;
    expect(rendered).toBeGreaterThan(0);
    expect(rendered).toBeLessThan(100);
    expect(screen.queryByText(/narrow your search/)).toBeNull();
  });

  it('says when the results were cut off, and out of how many', async () => {
    server.use(http.get('/api/search', () => HttpResponse.json(capped(1432))));
    await renderAt('/?q=entry');
    expect(await screen.findByText(/^Showing 200 of 1\D?432, so narrow your search$/)).toBeInTheDocument();
  });

  it('says when nothing matches', async () => {
    server.use(http.get('/api/search', () => HttpResponse.json(response([]))));
    await renderAt('/?q=zzz');
    expect(await screen.findByText('No entries match.')).toBeInTheDocument();
  });
});

describe('library filters', () => {
  const openFilters = async () => {
    await userEvent.click(await screen.findByRole('button', { name: /^Filters/ }));
    await screen.findByRole('group', { name: 'Type' });
  };
  const chip = (group: string, name: string) =>
    within(screen.getByRole('group', { name: group })).getByRole('button', { name });
  const chipNames = (group: string) =>
    within(screen.getByRole('group', { name: group }))
      .getAllByRole('button')
      .map((button) => button.textContent);
  const tagBox = async () => {
    await userEvent.click(chip('Tags', 'Add tag'));
    return screen.getByRole('combobox', { name: 'New tag' });
  };
  const suggestions = () =>
    screen.queryAllByRole('option').map((option) => option.textContent);
  /** Types into the tag box and picks the suggestion of that tag. */
  const addTagFilter = async (typed: string, tag: string) => {
    await userEvent.type(await tagBox(), typed);
    await userEvent.click(await screen.findByRole('option', { name: new RegExp(`^${tag}\\d`) }));
  };
  /** The params of the last search, each with all its values. */
  const lastSearch = () => {
    const params = searches.at(-1)!;
    return Object.fromEntries([...new Set(params.keys())].map((key) => [key, params.getAll(key)]));
  };

  it('offers every type, tag and service in use before anything is searched', async () => {
    await renderAt('/');
    await openFilters();
    expect(chipNames('Type')).toEqual(['adr', 'note', 'snapshot']);
    expect(chipNames('Service')).toEqual(['api', 'web']);
    expect(searches).toEqual([]);
  });

  it('lists only the selected tags, each removable, with a box to add more', async () => {
    await renderAt('/?tags=auth');
    await screen.findByRole('group', { name: 'Tags' });
    expect(chipNames('Tags')).toEqual(['×', '+ Add tag']);
    expect(chip('Tags', 'Remove tag auth')).toBeInTheDocument();
    expect(within(screen.getByRole('group', { name: 'Tags' })).queryByText('perf')).toBeNull();
  });

  it('asks the API for the entries of a picked type and shows what it returns', async () => {
    server.use(
      http.get('/api/search', ({ request }) => {
        searches.push(new URL(request.url).searchParams);
        return HttpResponse.json(response([older]));
      }),
    );
    const { router } = await renderAt('/');
    await openFilters();
    await userEvent.click(chip('Type', 'note'));
    await waitFor(() => expect(titles()).toEqual(['Older note']));
    expect(lastSearch()).toEqual({ type: ['note'] });
    expect(chip('Type', 'note')).toHaveAttribute('aria-pressed', 'true');
    expect(router.state.location.search).toEqual({ type: ['note'] });
  });

  it('sends the search text and every filter together', async () => {
    await renderAt('/?q=react&type=adr&tags=auth&tags=perf&service=api&from=2026-09-15&to=2026-12-31');
    await screen.findByText('React', { selector: 'mark' });
    expect(searches).toHaveLength(1);
    expect(lastSearch()).toEqual({
      q: ['react'],
      type: ['adr'],
      tags: ['auth', 'perf'],
      service: ['api'],
      from: ['2026-09-15'],
      to: ['2026-12-31'],
    });
  });

  it('shows the results of a tag link from a document, which carries no search text', async () => {
    await renderAt('/?tags=auth');
    await waitFor(() => expect(titles()).toEqual(['Decided on React', 'Older note']));
    expect(lastSearch()).toEqual({ tags: ['auth'] });
  });

  it('always lists the selected values, even ones no longer in use', async () => {
    await renderAt('/?tags=gone&service=old-api');
    await screen.findByRole('group', { name: 'Tags' });
    expect(chip('Tags', 'Remove tag gone')).toBeInTheDocument();
    expect(chipNames('Service')).toEqual(['api', 'web', 'old-api']);
  });

  it('adds a tag filter picked from the suggestions, most used first with counts', async () => {
    const { router } = await renderAt('/');
    await openFilters();
    const box = await tagBox();
    await waitFor(() => expect(suggestions()).toEqual(['auth2', 'perf1']));
    await userEvent.type(box, 'pe');
    expect(suggestions()).toEqual(['perf1']);
    await userEvent.click(screen.getByRole('option', { name: /^perf/ }));

    await waitFor(() => expect(lastSearch()).toEqual({ tags: ['perf'] }));
    expect(router.state.location.search).toEqual({ tags: ['perf'] });
    expect(chip('Tags', 'Remove tag perf')).toBeInTheDocument();
    // A tag already filtered on is not suggested again.
    expect(suggestions()).toEqual(['auth2']);
  });

  it('never offers to create a tag, nor adds one that is not in use', async () => {
    const { router } = await renderAt('/');
    await openFilters();
    const box = await tagBox();
    await userEvent.type(box, 'nope');
    expect(suggestions()).toEqual([]);
    expect(screen.queryByText(/Create/)).toBeNull();
    await userEvent.type(box, '{Enter}');
    await userEvent.type(box, 'x,auth,');
    await waitFor(() => expect(router.state.location.search).toEqual({ tags: ['auth'] }));
    await new Promise((r) => setTimeout(r, 50));
    expect(router.state.location.search).toEqual({ tags: ['auth'] });
  });

  it('picks a suggestion with the arrow keys and Enter, and closes the box with Escape', async () => {
    const { router } = await renderAt('/');
    await openFilters();
    const box = await tagBox();
    await waitFor(() => expect(suggestions()).toEqual(['auth2', 'perf1']));
    await userEvent.keyboard('{ArrowDown}{ArrowDown}{Enter}');
    await waitFor(() => expect(router.state.location.search).toEqual({ tags: ['perf'] }));
    expect(box).toHaveValue('');

    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('combobox', { name: 'New tag' })).toBeNull();
    expect(chip('Tags', 'Add tag')).toHaveFocus();
  });

  it('removes a tag filter with its ×, keeping the others', async () => {
    const { router } = await renderAt('/?tags=auth&tags=perf');
    await screen.findByRole('group', { name: 'Tags' });
    await userEvent.click(chip('Tags', 'Remove tag auth'));
    await waitFor(() => expect(router.state.location.search).toEqual({ tags: ['perf'] }));
    await waitFor(() => expect(lastSearch()).toEqual({ tags: ['perf'] }));
    expect(within(screen.getByRole('group', { name: 'Tags' })).queryByText('auth')).toBeNull();
  });

  it('includes snapshots by picking the snapshot type', async () => {
    await renderAt('/');
    await openFilters();
    await userEvent.click(chip('Type', 'snapshot'));
    await waitFor(() => expect(searches).toHaveLength(1));
    expect(lastSearch()).toEqual({ type: ['snapshot'] });
  });

  it('sends a custom from/to range', async () => {
    await renderAt('/');
    await openFilters();
    await userEvent.type(screen.getByLabelText('From'), '2026-08-15');
    await userEvent.type(screen.getByLabelText('To'), '2026-09-30');
    await waitFor(() => expect(lastSearch()).toEqual({ from: ['2026-08-15'], to: ['2026-09-30'] }));
  });

  it('applies a date preset and marks it pressed', async () => {
    await renderAt('/');
    await openFilters();
    await userEvent.click(chip('Date', 'Today'));
    expect(chip('Date', 'Today')).toHaveAttribute('aria-pressed', 'true');
    await waitFor(() => expect(searches).toHaveLength(1));
    const { from, to } = lastSearch();
    expect(from).toEqual(to);
    await userEvent.click(chip('Date', 'Today'));
    expect(await screen.findByText('Search or pick a filter')).toBeInTheDocument();
  });

  it('restores every filter from the URL on reload', async () => {
    await renderAt('/?type=adr&tags=auth&from=2026-09-15&to=2026-12-31');
    await waitFor(() => expect(titles()).toEqual(['Decided on React', 'Older note']));
    expect(chip('Type', 'adr')).toHaveAttribute('aria-pressed', 'true');
    expect(chip('Tags', 'Remove tag auth')).toBeInTheDocument();
    expect(screen.getByLabelText('From')).toHaveValue('2026-09-15');
  });

  it('keeps filters when returning from an entry', async () => {
    const { history } = await renderAt('/?type=note');
    await userEvent.click(await screen.findByRole('link', { name: /Older note/ }));
    await screen.findByRole('region', { name: 'Document' });
    history.back();
    await waitFor(() => expect(titles()).toEqual(['Decided on React', 'Older note']));
    expect(chip('Type', 'note')).toHaveAttribute('aria-pressed', 'true');
  });

  it('keeps the filter panel closed until asked, and shows how many filters are active', async () => {
    await renderAt('/');
    await screen.findByText('Search or pick a filter');
    expect(screen.queryByRole('group', { name: 'Type' })).toBeNull();
    await openFilters();
    await userEvent.click(chip('Type', 'adr'));
    await addTagFilter('au', 'auth');
    expect(await screen.findByRole('button', { name: /^Filters\s*2$/ })).toBeInTheDocument();
  });
});
