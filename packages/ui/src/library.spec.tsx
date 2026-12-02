import { render, screen, waitFor, within } from '@testing-library/react';
import { createMemoryHistory, RouterProvider } from '@tanstack/react-router';
import userEvent from '@testing-library/user-event';
import { delay, http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  SNIPPET_MATCH_END as END,
  SNIPPET_MATCH_START as START,
  type EntrySummaryDto,
  type SearchResultDto,
} from '@work-diary/shared';
import { createAppRouter } from './router';
import { createAppQueryClient, Providers } from './providers';

const entry = (over: Partial<EntrySummaryDto> = {}): EntrySummaryDto => ({
  slug: '2026-10-02T1430-decided-on-react',
  date: '2026-10-02T14:30',
  type: 'adr',
  title: 'Decided on React',
  tags: ['frontend', 'auth'],
  service: 'my-api',
  author: '',
  ...over,
});

let searchCalls: string[] = [];
const server = setupServer(
  http.get('*/entries', () =>
    HttpResponse.json([
      entry(),
      entry({ slug: 'older', title: 'Older note', type: 'note', date: '2026-09-01T09:00', tags: [] }),
    ]),
  ),
  http.get('*/entries/:slug', () => new HttpResponse(null, { status: 404 })),
  http.get('*/search', ({ request }) => {
    const q = new URL(request.url).searchParams.get('q') ?? '';
    searchCalls.push(q);
    const hit: SearchResultDto = { ...entry(), snippet: `we chose ${START}React${END} for the UI` };
    return HttpResponse.json([hit]);
  }),
);
beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
afterEach(() => {
  server.resetHandlers();
  searchCalls = [];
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

describe('library entry list', () => {
  it('lists entries newest-first with title, date, type badge and tag chips', async () => {
    await renderAt('/');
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
    await screen.findAllByRole('listitem');
    await userEvent.type(screen.getByRole('searchbox'), 'react');
    expect(await screen.findByText('React', { selector: 'mark' })).toBeInTheDocument();
    expect(searchCalls).toEqual(['react']); // one request for the whole word, not one per keystroke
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
    expect(await screen.findAllByRole('listitem')).toHaveLength(2);

    await router.navigate({ to: '/', search: { q: 'react' } });
    await waitFor(() => expect(screen.getByRole('searchbox')).toHaveValue('react'));
  });

  it('does not search again after back/forward from an entry', async () => {
    const { history } = await renderAt('/');
    await userEvent.type(await screen.findByRole('searchbox'), 'react');
    await screen.findByText('React', { selector: 'mark' });
    await userEvent.click(await screen.findByRole('link', { name: /Decided on React/ }));
    await screen.findByRole('region', { name: 'Document' });
    const before = searchCalls.length;

    history.back();
    expect(await screen.findByRole('searchbox')).toHaveValue('react');
    await new Promise((r) => setTimeout(r, 600));
    expect(searchCalls.length).toBe(before);
    expect(screen.queryByText('Loading…')).not.toBeInTheDocument();
    expect(screen.getAllByRole('listitem')).toHaveLength(1);

    history.forward();
    await screen.findByRole('region', { name: 'Document' });
    history.back();
    await screen.findByRole('searchbox');
    await new Promise((r) => setTimeout(r, 600));
    expect(searchCalls.length).toBe(before);
  });

  it('does not keep showing the old results while navigation loads a different search', async () => {
    const { router } = await renderAt('/?q=react');
    await screen.findByText('React', { selector: 'mark' });
    server.use(
      http.get('*/search', async () => {
        await delay(300);
        return HttpResponse.json([{ ...entry({ title: 'Other hit' }), snippet: 'other' }]);
      }),
    );

    await router.navigate({ to: '/', search: { q: 'other' } });
    expect(screen.queryByText('React', { selector: 'mark' })).not.toBeInTheDocument();
    expect(await screen.findByText('Other hit')).toBeInTheDocument();
  });

  it('keeps the old results visible while typing loads the next ones', async () => {
    await renderAt('/');
    await screen.findAllByRole('listitem');
    server.use(
      http.get('*/search', async () => {
        await delay(300);
        return HttpResponse.json([{ ...entry(), snippet: 'fresh' }]);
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
    const { router } = await renderAt('/');
    await userEvent.click(await screen.findByRole('link', { name: /Decided on React/ }));
    expect(await screen.findByRole('region', { name: 'Document' })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/entries/2026-10-02T1430-decided-on-react');
  });

  it('renders only a window of a 1,000-entry list', async () => {
    server.use(
      http.get('*/entries', () =>
        HttpResponse.json(
          Array.from({ length: 1000 }, (_, i) => entry({ slug: `e${i}`, title: `Entry ${i}` })),
        ),
      ),
    );
    await renderAt('/');
    await screen.findByText('Entry 0');
    const rendered = screen.getAllByRole('listitem').length;
    expect(rendered).toBeGreaterThan(0);
    expect(rendered).toBeLessThan(100);
  });
});

describe('library filters', () => {
  const entries = [
    entry({ slug: 'a', title: 'ADR auth', type: 'adr', tags: ['auth'], service: 'api', date: '2026-10-02T10:00' }),
    entry({ slug: 'b', title: 'ADR perf', type: 'adr', tags: ['perf'], service: 'web', date: '2026-09-01T10:00' }),
    entry({ slug: 'c', title: 'Note auth', type: 'note', tags: ['auth', 'ui'], service: 'api', date: '2026-08-01T10:00' }),
  ];
  beforeEach(() => server.use(http.get('*/entries', () => HttpResponse.json(entries))));

  const titles = () => screen.getAllByRole('listitem').map((c) => within(c).getByRole('heading').textContent);
  const openFilters = async () => {
    await screen.findAllByRole('listitem');
    await userEvent.click(screen.getByRole('button', { name: /^Filters/ }));
  };
  const chip = (group: string, name: string) =>
    within(screen.getByRole('group', { name: group })).getByRole('button', { name });

  it('filters by type chip and shrinks tag and service chips to the result', async () => {
    const { router } = await renderAt('/');
    await openFilters();
    await userEvent.click(chip('Type', 'note'));
    await waitFor(() => expect(titles()).toEqual(['Note auth']));
    expect(chip('Type', 'note')).toHaveAttribute('aria-pressed', 'true');
    expect(within(screen.getByRole('group', { name: 'Tags' })).queryByRole('button', { name: 'perf' })).toBeNull();
    expect(within(screen.getByRole('group', { name: 'Service' })).queryByRole('button', { name: 'web' })).toBeNull();
    expect(router.state.location.search).toEqual({ type: ['note'] });
  });

  it('ORs tags and ANDs them with the type', async () => {
    await renderAt('/');
    await openFilters();
    await userEvent.click(chip('Tags', 'auth'));
    await userEvent.click(chip('Tags', 'perf'));
    await waitFor(() => expect(titles()).toEqual(['ADR auth', 'ADR perf', 'Note auth']));
    await userEvent.click(chip('Type', 'adr'));
    await waitFor(() => expect(titles()).toEqual(['ADR auth', 'ADR perf']));
  });

  it('applies a custom from/to range', async () => {
    await renderAt('/');
    await openFilters();
    await userEvent.type(screen.getByLabelText('From'), '2026-08-15');
    await userEvent.type(screen.getByLabelText('To'), '2026-09-30');
    await waitFor(() => expect(titles()).toEqual(['ADR perf']));
  });

  it('applies a date preset and marks it pressed', async () => {
    await renderAt('/');
    await openFilters();
    await userEvent.click(chip('Date', 'Today'));
    expect(chip('Date', 'Today')).toHaveAttribute('aria-pressed', 'true');
    expect(await screen.findByText('No entries match.')).toBeInTheDocument();
    await userEvent.click(chip('Date', 'Today'));
    await waitFor(() => expect(titles()).toHaveLength(3));
  });

  it('restores every filter from the URL on reload', async () => {
    await renderAt('/?type=adr&tags=auth&from=2026-09-15&to=2026-12-31');
    await waitFor(() => expect(titles()).toEqual(['ADR auth']));
    expect(chip('Type', 'adr')).toHaveAttribute('aria-pressed', 'true');
    expect(chip('Tags', 'auth')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByLabelText('From')).toHaveValue('2026-09-15');
  });

  it('keeps filters when returning from an entry', async () => {
    const { history } = await renderAt('/?type=note');
    await userEvent.click(await screen.findByRole('link', { name: /Note auth/ }));
    await screen.findByRole('region', { name: 'Document' });
    history.back();
    await waitFor(() => expect(titles()).toEqual(['Note auth']));
  });

  it('keeps the filter panel closed until asked, and shows how many filters are active', async () => {
    await renderAt('/');
    await screen.findAllByRole('listitem');
    expect(screen.queryByRole('group', { name: 'Type' })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Filters' }));
    await userEvent.click(chip('Type', 'adr'));
    await userEvent.click(chip('Tags', 'auth'));
    expect(await screen.findByRole('button', { name: /^Filterss*2$/ })).toBeInTheDocument();
  });
});
