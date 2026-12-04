import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { createMemoryHistory, RouterProvider } from '@tanstack/react-router';
import userEvent from '@testing-library/user-event';
import { delay, http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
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
  vi.useRealTimers();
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
    await screen.findByRole('button', { name: /^Type/ });
  };
  type MenuName = 'Type' | 'Service' | 'Tags' | 'Date';
  /** The dropdown trigger of a filter, whatever it currently reads. */
  const trigger = (name: MenuName) =>
    screen.getByRole('button', {
      // A set date filter reads as its preset or range instead of its name.
      name: name === 'Date' ? /^(Date$|Today|This |Last |From |Until |\d{4}-)/ : new RegExp(`^${name}(:|$)`),
    });
  const openMenu = async (name: MenuName) => userEvent.click(trigger(name));
  /** Pins today's date, which the presets count back from; timers keep running. */
  const todayIs = (day: string) => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(`${day}T12:00`));
  };
  const menu = (name: MenuName) => screen.queryByRole('group', { name });
  const groupButton = (group: string, name: string) =>
    within(screen.getByRole('group', { name: group })).getByRole('button', { name });
  const buttonTexts = (group: string) =>
    within(screen.getByRole('group', { name: group }))
      .getAllByRole('button')
      .map((button) => button.textContent);
  /** The values a menu lists, by the name each is read as: its check mark is not part of it. */
  const optionNames = (name: MenuName) => buttonTexts(name).map((text) => text?.replace('✓', ''));
  const tagBox = async () => {
    await userEvent.click(groupButton('Tags', 'Add tag'));
    return screen.getByRole('combobox', { name: 'New tag' });
  };
  const suggestions = () =>
    screen.queryAllByRole('option').map((option) => option.textContent);
  /** Types into the tag box and picks the suggestion of that tag. */
  const addTagFilter = async (typed: string, tag: string) => {
    await openMenu('Tags');
    await userEvent.type(await tagBox(), typed);
    await userEvent.click(await screen.findByRole('option', { name: new RegExp(`^${tag}\\d`) }));
  };
  /** The params of the last search, each with all its values. */
  const lastSearch = () => {
    const params = searches.at(-1)!;
    return Object.fromEntries([...new Set(params.keys())].map((key) => [key, params.getAll(key)]));
  };

  it('offers every type and service in use before anything is searched', async () => {
    await renderAt('/');
    await openFilters();
    await openMenu('Type');
    expect(optionNames('Type')).toEqual(['adr', 'note', 'snapshot']);
    await openMenu('Service');
    expect(optionNames('Service')).toEqual(['api', 'web']);
    expect(searches).toEqual([]);
  });

  it.each([
    ['/', 'Type', 'Service', 'Tags'],
    ['/?type=note&service=api&tags=auth', 'Type: note', 'Service: api', 'Tags: auth'],
    ['/?type=note&type=adr&service=api&service=web&service=old&tags=auth&tags=perf', 'Type: 2', 'Service: 3', 'Tags: 2'],
  ])('at %s the triggers read %s, %s and %s', async (path, type, service, tags) => {
    await renderAt(path);
    if (path === '/') await openFilters();
    expect(await screen.findByRole('button', { name: type })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: service })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: tags })).toBeInTheDocument();
  });

  it.each([
    ['/?type=note', 'Date'],
    ['/?from=2026-12-04&to=2026-12-04', 'Today'],
    ['/?from=2026-11-30&to=2026-12-04', 'This week'],
    ['/?from=2026-12-01&to=2026-12-04', 'This month'],
    ['/?from=2026-11-05&to=2026-12-04', 'Last 30 days'],
    ['/?from=2026-09-06&to=2026-12-04', 'Last 90 days'],
    ['/?from=2026-08-15&to=2026-09-30', '2026-08-15 – 2026-09-30'],
    ['/?from=2026-08-15', 'From 2026-08-15'],
    ['/?to=2026-09-30', 'Until 2026-09-30'],
  ])('at %s the date trigger reads %s', async (path, reads) => {
    todayIs('2026-12-04');
    await renderAt(path);
    const date = await screen.findByRole('button', { name: reads });
    expect(date).toHaveAttribute('aria-expanded', 'false');
    expect(date).toHaveAttribute('data-active', String(reads !== 'Date'));
    expect(screen.queryByRole('group', { name: 'Date' })).toBeNull();
  });

  it('marks a trigger as active only when its filter has a value', async () => {
    await renderAt('/?type=note');
    expect(await screen.findByRole('button', { name: 'Type: note' })).toHaveAttribute('data-active', 'true');
    expect(trigger('Service')).toHaveAttribute('data-active', 'false');
    expect(trigger('Tags')).toHaveAttribute('data-active', 'false');
  });

  it('has no Service trigger when there are no services to offer', async () => {
    server.use(http.get('/api/facets', () => HttpResponse.json({ ...facets, services: [] })));
    await renderAt('/');
    await openFilters();
    expect(screen.queryByRole('button', { name: /^Service/ })).toBeNull();
  });

  it('has no Tags trigger when no tags are in use and none are selected', async () => {
    server.use(http.get('/api/facets', () => HttpResponse.json({ ...facets, tags: [] })));
    await renderAt('/');
    await openFilters();
    expect(screen.queryByRole('button', { name: /^Tags/ })).toBeNull();
  });

  it('keeps the Tags trigger for a selected tag when no tags are in use', async () => {
    server.use(http.get('/api/facets', () => HttpResponse.json({ ...facets, tags: [] })));
    await renderAt('/?tags=gone');
    expect(await screen.findByRole('button', { name: 'Tags: gone' })).toBeInTheDocument();
  });

  it('offers snapshot under Type even when no type is in use', async () => {
    server.use(http.get('/api/facets', () => HttpResponse.json({ ...facets, types: [] })));
    await renderAt('/');
    await openFilters();
    await openMenu('Type');
    expect(optionNames('Type')).toEqual(['snapshot']);
  });

  it('lists only the selected tags, each removable, with a box to add more', async () => {
    await renderAt('/?tags=auth');
    await screen.findByRole('button', { name: 'Tags: auth' });
    await openMenu('Tags');
    expect(buttonTexts('Tags')).toEqual(['×', '+ Add tag']);
    expect(groupButton('Tags', 'Remove tag auth')).toBeInTheDocument();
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
    await openMenu('Type');
    await userEvent.click(groupButton('Type', 'note'));
    await waitFor(() => expect(titles()).toEqual(['Older note']));
    expect(lastSearch()).toEqual({ type: ['note'] });
    expect(groupButton('Type', 'note')).toHaveAttribute('aria-pressed', 'true');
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
    expect(await screen.findByRole('button', { name: 'Tags: auth' })).toBeInTheDocument();
  });

  it('always lists the selected values, even ones no longer in use', async () => {
    await renderAt('/?tags=gone&service=old-api');
    await screen.findByRole('button', { name: 'Tags: gone' });
    await openMenu('Tags');
    expect(groupButton('Tags', 'Remove tag gone')).toBeInTheDocument();
    await openMenu('Service');
    expect(optionNames('Service')).toEqual(['api', 'web', 'old-api']);
    expect(groupButton('Service', 'old-api')).toHaveAttribute('aria-pressed', 'true');
  });

  it('adds a tag filter picked from the suggestions, most used first with counts', async () => {
    const { router } = await renderAt('/');
    await openFilters();
    await openMenu('Tags');
    const box = await tagBox();
    await waitFor(() => expect(suggestions()).toEqual(['auth2', 'perf1']));
    await userEvent.type(box, 'pe');
    expect(suggestions()).toEqual(['perf1']);
    await userEvent.click(screen.getByRole('option', { name: /^perf/ }));

    await waitFor(() => expect(lastSearch()).toEqual({ tags: ['perf'] }));
    expect(router.state.location.search).toEqual({ tags: ['perf'] });
    expect(groupButton('Tags', 'Remove tag perf')).toBeInTheDocument();
    // A tag already filtered on is not suggested again.
    expect(suggestions()).toEqual(['auth2']);
    expect(trigger('Tags')).toHaveTextContent('Tags: perf');
    // Picking a suggestion leaves the menu and its box open.
    expect(trigger('Tags')).toHaveAttribute('aria-expanded', 'true');
    expect(box).toHaveFocus();
  });

  it('never offers to create a tag, nor adds one that is not in use', async () => {
    const { router } = await renderAt('/');
    await openFilters();
    await openMenu('Tags');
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

  it('picks a suggestion with the arrow keys, then closes the box and the menu with Escape in turn', async () => {
    const { router } = await renderAt('/');
    await openFilters();
    await openMenu('Tags');
    const box = await tagBox();
    await waitFor(() => expect(suggestions()).toEqual(['auth2', 'perf1']));
    await userEvent.keyboard('{ArrowDown}{ArrowDown}{Enter}');
    await waitFor(() => expect(router.state.location.search).toEqual({ tags: ['perf'] }));
    expect(box).toHaveValue('');

    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('combobox', { name: 'New tag' })).toBeNull();
    expect(groupButton('Tags', 'Add tag')).toHaveFocus();

    await userEvent.keyboard('{Escape}');
    expect(menu('Tags')).toBeNull();
    expect(trigger('Tags')).toHaveFocus();
  });

  it('leaves the tag box and menu open on an Escape that cancels composing a character', async () => {
    await renderAt('/');
    await openFilters();
    await openMenu('Tags');
    const box = await tagBox();
    fireEvent.keyDown(box, { key: 'Escape', isComposing: true });
    expect(box).toBeInTheDocument();
    expect(menu('Tags')).toBeInTheDocument();
  });

  it('closes an open tag box first on Escape, even once focus has left it for another part of the menu', async () => {
    await renderAt('/?tags=auth');
    await screen.findByRole('button', { name: 'Tags: auth' });
    await openMenu('Tags');
    await userEvent.type(await tagBox(), 'pe');
    groupButton('Tags', 'Remove tag auth').focus();

    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('combobox', { name: 'New tag' })).toBeNull();
    expect(menu('Tags')).toBeInTheDocument();

    await userEvent.keyboard('{Escape}');
    expect(menu('Tags')).toBeNull();
  });

  it('removes a tag filter with its ×, keeping the others', async () => {
    const { router } = await renderAt('/?tags=auth&tags=perf');
    await screen.findByRole('button', { name: 'Tags: 2' });
    await openMenu('Tags');
    await userEvent.click(groupButton('Tags', 'Remove tag auth'));
    await waitFor(() => expect(router.state.location.search).toEqual({ tags: ['perf'] }));
    await waitFor(() => expect(lastSearch()).toEqual({ tags: ['perf'] }));
    expect(within(screen.getByRole('group', { name: 'Tags' })).queryByText('auth')).toBeNull();
    expect(trigger('Tags')).toHaveAttribute('aria-expanded', 'true');
  });

  it('includes snapshots by picking the snapshot type', async () => {
    await renderAt('/');
    await openFilters();
    await openMenu('Type');
    await userEvent.click(groupButton('Type', 'snapshot'));
    await waitFor(() => expect(searches).toHaveLength(1));
    expect(lastSearch()).toEqual({ type: ['snapshot'] });
  });

  it('sends a custom from/to range', async () => {
    await renderAt('/');
    await openFilters();
    await openMenu('Date');
    await userEvent.type(screen.getByLabelText('From'), '2026-08-15');
    await userEvent.type(screen.getByLabelText('To'), '2026-09-30');
    await waitFor(() => expect(lastSearch()).toEqual({ from: ['2026-08-15'], to: ['2026-09-30'] }));
    // Entering the dates leaves the menu open.
    expect(menu('Date')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '2026-08-15 – 2026-09-30' })).toHaveAttribute('aria-expanded', 'true');
  });

  it('lists the date presets as toggles in the Date menu, followed by From and To', async () => {
    await renderAt('/');
    await openFilters();
    await openMenu('Date');
    expect(optionNames('Date')).toEqual(['Today', 'This week', 'This month', 'Last 30 days', 'Last 90 days']);
    const lastPreset = groupButton('Date', 'Last 90 days');
    expect(lastPreset).toHaveAttribute('aria-pressed', 'false');
    expect(lastPreset.compareDocumentPosition(screen.getByLabelText('From'))).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  });

  it('applies a date preset, and clears the dates when it is picked again', async () => {
    todayIs('2026-12-04');
    await renderAt('/');
    await openFilters();
    await openMenu('Date');
    await userEvent.click(groupButton('Date', 'Last 30 days'));
    expect(groupButton('Date', 'Last 30 days')).toHaveAttribute('aria-pressed', 'true');
    await waitFor(() => expect(lastSearch()).toEqual({ from: ['2026-11-05'], to: ['2026-12-04'] }));
    // The menu stays open, and its trigger now reads the preset.
    expect(screen.getByRole('button', { name: 'Last 30 days', expanded: true })).toBeInTheDocument();
    await userEvent.click(groupButton('Date', 'Last 30 days'));
    expect(await screen.findByText('Search or pick a filter')).toBeInTheDocument();
    expect(groupButton('Date', 'Last 30 days')).toHaveAttribute('aria-pressed', 'false');
  });

  it('clears a preset that spans the same days as an earlier one when it is picked again', async () => {
    // On a Monday, This week is just today.
    todayIs('2026-11-30');
    const { router } = await renderAt('/');
    await openFilters();
    await openMenu('Date');
    await userEvent.click(groupButton('Date', 'This week'));
    expect(groupButton('Date', 'This week')).toHaveAttribute('aria-pressed', 'true');
    // Both are checked, as the dates cannot say which was picked; the trigger reads the first.
    expect(groupButton('Date', 'Today')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: 'Today', expanded: true })).toBeInTheDocument();
    await userEvent.click(groupButton('Date', 'This week'));
    await waitFor(() => expect(router.state.location.search).toEqual({}));
  });

  it('restores every filter from the URL on reload', async () => {
    await renderAt('/?type=adr&tags=auth&from=2026-09-15&to=2026-12-31');
    await waitFor(() => expect(titles()).toEqual(['Decided on React', 'Older note']));
    await openMenu('Type');
    expect(groupButton('Type', 'adr')).toHaveAttribute('aria-pressed', 'true');
    await openMenu('Tags');
    expect(groupButton('Tags', 'Remove tag auth')).toBeInTheDocument();
    await openMenu('Date');
    expect(screen.getByLabelText('From')).toHaveValue('2026-09-15');
  });

  it('starts every menu closed, even when the filters come from the URL', async () => {
    await renderAt('/?type=note&service=api&tags=auth');
    await screen.findByRole('button', { name: 'Type: note' });
    for (const name of ['Type', 'Service', 'Tags'] as const) {
      expect(trigger(name)).toHaveAttribute('aria-expanded', 'false');
      expect(menu(name)).toBeNull();
    }
  });

  it('keeps a menu open while values are picked, and closes it on its trigger', async () => {
    const { router } = await renderAt('/');
    await openFilters();
    await openMenu('Type');
    await userEvent.click(groupButton('Type', 'adr'));
    await userEvent.click(groupButton('Type', 'note'));
    await waitFor(() => expect(router.state.location.search).toEqual({ type: ['adr', 'note'] }));
    expect(trigger('Type')).toHaveAttribute('aria-expanded', 'true');
    await openMenu('Type');
    expect(menu('Type')).toBeNull();
    expect(trigger('Type')).toHaveAttribute('aria-expanded', 'false');
  });

  it('has only one menu open at a time', async () => {
    await renderAt('/');
    await openFilters();
    await openMenu('Type');
    await openMenu('Service');
    expect(menu('Type')).toBeNull();
    expect(menu('Service')).toBeInTheDocument();
    await openMenu('Tags');
    expect(menu('Service')).toBeNull();
    expect(menu('Tags')).toBeInTheDocument();
    await openMenu('Date');
    expect(menu('Tags')).toBeNull();
    expect(menu('Date')).toBeInTheDocument();
  });

  it.each([
    ['its trigger', () => trigger('Type')],
    ['one of its values', () => groupButton('Type', 'adr')],
  ])('closes a menu on Escape from %s, returning focus to the trigger', async (_from, from) => {
    await renderAt('/');
    await openFilters();
    await openMenu('Type');
    from().focus();
    await userEvent.keyboard('{Escape}');
    expect(menu('Type')).toBeNull();
    expect(trigger('Type')).toHaveFocus();
  });

  it('closes a menu on Escape after the picked value that had focus is gone', async () => {
    await renderAt('/?service=old-api');
    await screen.findByRole('button', { name: 'Service: old-api' });
    await openMenu('Service');
    await userEvent.click(groupButton('Service', 'old-api'));
    await waitFor(() => expect(optionNames('Service')).toEqual(['api', 'web']));
    await userEvent.keyboard('{Escape}');
    expect(menu('Service')).toBeNull();
    expect(trigger('Service')).toHaveFocus();
  });

  it('closes the Date menu on Escape from one of its date inputs, returning focus to the trigger', async () => {
    await renderAt('/');
    await openFilters();
    await openMenu('Date');
    screen.getByLabelText('To').focus();
    await userEvent.keyboard('{Escape}');
    expect(menu('Date')).toBeNull();
    expect(trigger('Date')).toHaveFocus();
  });

  it('closes only the menu on Escape, leaving the navigation open', async () => {
    await renderAt('/');
    await openFilters();
    const navToggle = screen.getByRole('button', { name: 'Open navigation' });
    await userEvent.click(navToggle);
    await openMenu('Type');
    await userEvent.keyboard('{Escape}');
    expect(menu('Type')).toBeNull();
    expect(navToggle).toHaveAttribute('aria-expanded', 'true');
  });

  it('starts a menu closed when its trigger comes back after going away', async () => {
    server.use(http.get('/api/facets', () => HttpResponse.json({ ...facets, services: [] })));
    const { router } = await renderAt('/?service=old-api');
    await screen.findByRole('button', { name: 'Service: old-api' });
    await openMenu('Service');
    await userEvent.click(groupButton('Service', 'old-api'));
    await waitFor(() => expect(screen.queryByRole('button', { name: /^Service/ })).toBeNull());

    await router.navigate({ to: '/', search: { service: ['old-api'] } });
    await screen.findByRole('button', { name: 'Service: old-api' });
    expect(menu('Service')).toBeNull();
  });

  it('closes a menu on a pointer press outside it, even on something that takes no focus', async () => {
    await renderAt('/');
    await openFilters();
    await openMenu('Type');
    await userEvent.pointer({ keys: '[MouseLeft>]', target: screen.getByText('Search or pick a filter') });
    expect(menu('Type')).toBeNull();
    await userEvent.pointer({ keys: '[/MouseLeft]' });
  });

  it('closes a menu when focus lands outside it', async () => {
    await renderAt('/');
    await openFilters();
    await openMenu('Type');
    await userEvent.tab();
    // Focus is on the first value, inside the menu.
    expect(menu('Type')).toBeInTheDocument();
    screen.getByRole('searchbox').focus();
    await waitFor(() => expect(menu('Type')).toBeNull());
  });

  it('offers no Clear while no filter is active, search text or not', async () => {
    await renderAt('/?q=react');
    await screen.findByText('React', { selector: 'mark' });
    await openFilters();
    expect(screen.queryByRole('button', { name: 'Clear' })).toBeNull();
  });

  it('clears every filter, keeping the search text', async () => {
    const { router } = await renderAt('/?q=react&type=adr&tags=auth&service=api&from=2026-09-15&to=2026-12-31');
    await userEvent.click(await screen.findByRole('button', { name: 'Clear' }));
    await waitFor(() => expect(router.state.location.search).toEqual({ q: 'react' }));
    await waitFor(() => expect(lastSearch()).toEqual({ q: ['react'] }));
    expect(screen.getByRole('searchbox')).toHaveValue('react');
    expect(screen.queryByRole('button', { name: 'Clear' })).toBeNull();
    // The pressed button is gone: the keyboard stays among the filters.
    expect(trigger('Type')).toHaveFocus();
  });

  it('keeps search text still being typed when the filters are cleared', async () => {
    const { router } = await renderAt('/?type=adr');
    await screen.findByRole('button', { name: 'Clear' });
    await userEvent.type(screen.getByRole('searchbox'), 'react');
    await userEvent.click(screen.getByRole('button', { name: 'Clear' }));
    await waitFor(() => expect(router.state.location.search).toEqual({ q: 'react' }));
    expect(screen.getByRole('searchbox')).toHaveValue('react');
  });

  it('keeps filters when returning from an entry', async () => {
    const { history } = await renderAt('/?type=note');
    await userEvent.click(await screen.findByRole('link', { name: /Older note/ }));
    await screen.findByRole('region', { name: 'Document' });
    history.back();
    await waitFor(() => expect(titles()).toEqual(['Decided on React', 'Older note']));
    expect(await screen.findByRole('button', { name: 'Type: note' })).toBeInTheDocument();
  });

  it('keeps the filters hidden until asked, and shows how many filters are active', async () => {
    await renderAt('/');
    await screen.findByText('Search or pick a filter');
    expect(screen.queryByRole('button', { name: /^Type/ })).toBeNull();
    await openFilters();
    await openMenu('Type');
    await userEvent.click(groupButton('Type', 'adr'));
    await addTagFilter('au', 'auth');
    expect(await screen.findByRole('button', { name: /^Filters\s*2$/ })).toBeInTheDocument();
  });
});
