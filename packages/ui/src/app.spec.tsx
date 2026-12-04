import { render, screen, waitFor, within } from '@testing-library/react';
import { createMemoryHistory, RouterProvider } from '@tanstack/react-router';
import { useQueryClient } from '@tanstack/react-query';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createAppRouter } from './router';
import { createAppQueryClient, Providers } from './providers';
import type { LibraryFilters } from './filters';

const server = setupServer(
  http.get('/api/entries', () => HttpResponse.json([])),
  http.get('/api/entries/:slug', () => new HttpResponse(null, { status: 404 })),
);
beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
afterAll(() => server.close());

async function renderAt(path: string) {
  const history = createMemoryHistory({ initialEntries: [path] });
  const router = createAppRouter(history);
  const queryClient = createAppQueryClient();
  render(
    <Providers queryClient={queryClient}>
      <RouterProvider router={router} />
    </Providers>,
  );
  await router.load();
  return { router, history, queryClient };
}

const navLink = (name: string) =>
  within(screen.getByRole('navigation', { name: 'Navigation' })).getByRole('link', { name });

describe('application shell', () => {
  it('renders the library zone at / with the context drawer hidden', async () => {
    await renderAt('/');
    expect(await screen.findByRole('region', { name: 'Library' })).toBeInTheDocument();
    expect(screen.getByRole('navigation', { name: 'Navigation' })).toBeInTheDocument();
    expect(screen.getByRole('main')).toBeInTheDocument();
    expect(screen.queryByRole('complementary')).not.toBeInTheDocument();
  });

  it('renders the document zone, not the library, for an entry slug', async () => {
    await renderAt('/entries/2026-10-02T1430-decided-on-react');
    expect(await screen.findByRole('region', { name: 'Document' })).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Library' })).not.toBeInTheDocument();
  });

  it('moves between the zones with browser back and forward', async () => {
    const { router, history } = await renderAt('/');
    await router.navigate({ to: '/entries/$slug', params: { slug: 'a-note' } });
    expect(await screen.findByRole('region', { name: 'Document' })).toBeInTheDocument();

    history.back();
    expect(await screen.findByRole('region', { name: 'Library' })).toBeInTheDocument();

    history.forward();
    expect(await screen.findByRole('region', { name: 'Document' })).toBeInTheDocument();
  });

  it('provides a TanStack Query client to the component tree', async () => {
    let seen: unknown;
    function Probe() {
      seen = useQueryClient();
      return null;
    }
    const queryClient = createAppQueryClient();
    render(
      <Providers queryClient={queryClient}>
        <Probe />
      </Providers>,
    );
    expect(seen).toBe(queryClient);
  });

  it('round-trips filters through the URL without data loss', async () => {
    const filters: LibraryFilters = {
      type: ['adr', 'note'],
      tags: ['auth', 'a&b=c'],
      service: ['my-api'],
      from: '2026-01-01',
      to: '2026-03-31',
      q: 'react / decision?',
    };
    const { router, history } = await renderAt('/');
    await router.navigate({ to: '/', search: filters });
    expect(router.state.location.search).toEqual(filters);

    // Reload the exact URL in a fresh router: the filters must come back identical.
    const url = history.location.href;
    const fresh = createAppRouter(createMemoryHistory({ initialEntries: [url] }));
    await fresh.load();
    expect(fresh.state.location.search).toEqual(filters);
  });

  it('keeps the filters when opening an entry and when returning to the library', async () => {
    const { router } = await renderAt('/?tags=%5B%22auth%22%5D');
    await router.navigate({ to: '/entries/$slug', params: { slug: 'a-note' }, search: (s) => s });
    expect(await screen.findByRole('region', { name: 'Document' })).toBeInTheDocument();
    expect(router.state.location.search).toEqual({ tags: ['auth'] });

    await userEvent.click(navLink('Library'));
    expect(await screen.findByRole('region', { name: 'Library' })).toBeInTheDocument();
    expect(router.state.location.search).toEqual({ tags: ['auth'] });
  });

  it('keeps the search when going from a document to the library through the navigation', async () => {
    const { router } = await renderAt('/entries/a-note?q=react&type=%5B%22adr%22%5D');
    await screen.findByRole('region', { name: 'Document' });

    await userEvent.click(navLink('Library'));
    expect(await screen.findByRole('searchbox', { name: 'Search entries' })).toHaveValue('react');
    expect(router.state.location.search).toEqual({ q: 'react', type: ['adr'] });
  });

  it('lists Library in the navigation between Work Diary and Settings, with an icon', async () => {
    await renderAt('/');
    const nav = await screen.findByRole('navigation', { name: 'Navigation' });
    const links = within(nav).getAllByRole('link');
    expect(links.map((link) => link.textContent)).toEqual(['Work Diary', 'Library', 'Settings']);
    expect(navLink('Library').querySelector('svg')).toHaveAttribute('aria-hidden', 'true');
  });

  it.each([
    ['/', true],
    ['/?tags=%5B%22auth%22%5D', true],
    ['/entries/a-note', false],
    ['/settings', false],
  ])('at %s marks Library as the current page: %s', async (path, current) => {
    await renderAt(path);
    await screen.findByRole('main');
    expect(navLink('Library').getAttribute('aria-current')).toBe(current ? 'page' : null);
  });

  it('has no Library link in the document itself', async () => {
    await renderAt('/entries/a-note');
    const page = await screen.findByRole('region', { name: 'Document' });
    expect(within(page).queryByRole('link', { name: 'Library' })).not.toBeInTheDocument();
  });

  it('lets narrow screens open and dismiss the navigation', async () => {
    await renderAt('/');
    const toggle = await screen.findByRole('button', { name: 'Open navigation' });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');

    await userEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'true');

    await userEvent.keyboard('{Escape}');
    expect(toggle).toHaveAttribute('aria-expanded', 'false');

    await userEvent.click(toggle);
    await userEvent.click(screen.getByRole('link', { name: 'Work Diary' }));
    await waitFor(() => expect(toggle).toHaveAttribute('aria-expanded', 'false'));

    await userEvent.click(toggle);
    await userEvent.click(navLink('Library'));
    await waitFor(() => expect(toggle).toHaveAttribute('aria-expanded', 'false'));
  });
});
