import { render, screen } from '@testing-library/react';
import { createMemoryHistory, RouterProvider } from '@tanstack/react-router';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createAppRouter } from './router';
import { createAppQueryClient, Providers } from './providers';

const SLUG = '2026-10-02T1430-notes';
let frontmatter: Record<string, unknown>;

const server = setupServer(
  http.get('/api/ai/status', () => HttpResponse.json({ configured: false })),
  http.get('/api/entries/:slug/links', () => HttpResponse.json({ sourceEvents: [], referencedIn: [], brokenLinks: [] })),
  http.get('/api/entries/:slug/snapshots', () => HttpResponse.json([])),
  http.get('/api/entries', () => HttpResponse.json([])),
  http.get('/api/entries/:slug', () => HttpResponse.json({ slug: SLUG, frontmatter, body: 'Text.' })),
);
beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
beforeEach(() => {
  frontmatter = { id: SLUG, date: '2026-10-02T14:30', type: 'note', title: 'Notes', tags: [], service: 'billing', author: '' };
});
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

async function renderTitle(path: string, name: string) {
  const router = createAppRouter(createMemoryHistory({ initialEntries: [path] }));
  render(
    <Providers queryClient={createAppQueryClient()}>
      <RouterProvider router={router} />
    </Providers>,
  );
  await router.load();
  return screen.findByRole('heading', { level: 1, name });
}

/** The line under the title, or null when the page shows the title alone. */
const detailsUnder = (title: HTMLElement) =>
  title.closest('header')!.querySelector('.page-details')?.textContent ?? null;

async function documentDetails(changes: Record<string, unknown> = {}) {
  Object.assign(frontmatter, changes);
  return detailsUnder(await renderTitle(`/entries/${SLUG}`, 'Notes'));
}

describe('page titles', () => {
  it('shows type, date and service under a document title', async () => {
    expect(await documentDetails()).toBe('note · 2026-10-02 · billing');
  });

  it.each([
    ['empty', ''],
    ['an empty list', []],
    ['absent', undefined],
    ['null', null],
  ])('leaves out a service that is %s, with no stray separator', async (_, service) => {
    expect(await documentDetails({ service })).toBe('note · 2026-10-02');
  });

  it('lists every service of an entry that has several', async () => {
    expect(await documentDetails({ service: ['billing', 'auth'] })).toBe('note · 2026-10-02 · billing, auth');
  });

  it('leaves out a type and date a hand-written file does not give', async () => {
    expect(await documentDetails({ type: undefined, date: undefined })).toBe('billing');
  });

  it('shows a hand-written date in another format as written', async () => {
    expect(await documentDetails({ date: 'October 2, 2026' })).toBe('note · October 2, 2026 · billing');
  });

  it('shows no line at all when there is nothing to say', async () => {
    expect(await documentDetails({ type: '', date: '', service: '' })).toBeNull();
  });

  it.each([
    ['/', 'Library'],
    ['/settings', 'Settings'],
  ])('shows the title alone on %s', async (path, name) => {
    expect(detailsUnder(await renderTitle(path, name))).toBeNull();
  });
});
