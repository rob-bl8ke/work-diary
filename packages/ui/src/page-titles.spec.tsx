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
  http.get('/api/entries/:slug/assets', () => HttpResponse.json([])),
  http.get('/api/ai/status', () => HttpResponse.json({ configured: false })),
  http.get('/api/entries/:slug/links', () => HttpResponse.json({ sourceEvents: [], referencedIn: [], brokenLinks: [] })),
  http.get('/api/entries/:slug/snapshots', () => HttpResponse.json([])),
  http.get('/api/entries', () => HttpResponse.json([])),
  http.get('/api/entries/:slug', () => HttpResponse.json({ slug: SLUG, frontmatter, body: 'Text.' })),
);
beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
beforeEach(() => {
  frontmatter = { id: SLUG, date: '2026-10-02T14:30', type: 'note', title: 'Notes', tags: [], author: '' };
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
  it('shows type and date under a document title', async () => {
    expect(await documentDetails()).toBe('note · 2026-10-02');
  });

  it('shows no service, even when a hand-written file has one', async () => {
    expect(await documentDetails({ service: 'billing' })).toBe('note · 2026-10-02');
  });

  it.each([
    ['type', '2026-10-02'],
    ['date', 'note'],
  ])('leaves out a %s a hand-written file does not give, with no stray separator', async (field, reads) => {
    expect(await documentDetails({ [field]: undefined })).toBe(reads);
  });

  it('shows a hand-written date in another format as written', async () => {
    expect(await documentDetails({ date: 'October 2, 2026' })).toBe('note · October 2, 2026');
  });

  it('shows no line at all when there is nothing to say', async () => {
    expect(await documentDetails({ type: '', date: '' })).toBeNull();
  });

  it.each([
    ['/', 'Library'],
    ['/settings', 'Settings'],
  ])('shows the title alone on %s', async (path, name) => {
    expect(detailsUnder(await renderTitle(path, name))).toBeNull();
  });
});
