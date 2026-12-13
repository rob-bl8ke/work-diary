import { render, screen, within } from '@testing-library/react';
import { createMemoryHistory, RouterProvider } from '@tanstack/react-router';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { EntryLinksDto } from '@work-diary/shared';
import { createAppRouter } from './router';
import { createAppQueryClient, Providers } from './providers';

vi.mock('./BodyEditor', () => ({
  default: ({ value, onChange }: { value: string; onChange: (v: string) => void }) => (
    <textarea aria-label="Editor" value={value} onChange={(e) => onChange(e.target.value)} />
  ),
}));

const SOURCE = '2026-11-04T1200-a-note';
const TARGET = '2026-10-02T1430-decided-on-react';
const GONE = '2026-01-01T0000-deleted';
const BODY = [
  `[Decided on React](../../2026/10/${TARGET}.md)`,
  `[Old plan](../../2026/01/${GONE}.md)`,
  '[The web](https://example.com/page)',
  '[Read me](../README.md)',
].join('\n\n');

const bodies: Record<string, string> = { [SOURCE]: BODY, [TARGET]: 'Target body' };

const server = setupServer(
  http.get('/api/entries/:slug/assets', () => HttpResponse.json([])),
  http.get('/api/entries', () => HttpResponse.json([])),
  http.get('/api/entries/:slug/links', ({ params }) =>
    HttpResponse.json({
      sourceEvents: [],
      referencedIn: [],
      brokenLinks: params.slug === SOURCE ? [GONE] : [],
    } satisfies EntryLinksDto),
  ),
  http.get('/api/entries/:slug/snapshots', () => HttpResponse.json([])),
  http.get('/api/ai/status', () => HttpResponse.json({ configured: false })),
  http.get('/api/entries/:slug', ({ params }) => {
    const slug = params.slug as string;
    return HttpResponse.json({
      slug,
      frontmatter: { id: slug, date: '2026-10-02T14:30', type: 'note', title: `Title of ${slug}`, tags: [], author: '' },
      body: bodies[slug],
    });
  }),
);
beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

async function renderSource(search = '') {
  const history = createMemoryHistory({ initialEntries: [`/entries/${SOURCE}${search}`] });
  const router = createAppRouter(history);
  render(
    <Providers queryClient={createAppQueryClient()}>
      <RouterProvider router={router} />
    </Providers>,
  );
  await router.load();
  const document = within(await screen.findByRole('region', { name: 'Document' }));
  return { router, history, document };
}

describe('links between documents', () => {
  it('opens the linked document inside the app, and Back returns', async () => {
    const { router, history, document } = await renderSource('?q=react');
    const link = await document.findByRole('link', { name: 'Decided on React' });
    expect(link).toHaveAttribute('href', `/entries/${TARGET}?q=react`);

    await userEvent.click(link);

    expect(await screen.findByRole('heading', { level: 1, name: `Title of ${TARGET}` })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe(`/entries/${TARGET}`);
    expect(router.state.location.search).toEqual({ q: 'react' });
    history.back();
    expect(await screen.findByRole('heading', { level: 1, name: `Title of ${SOURCE}` })).toBeInTheDocument();
  });

  it('leaves other links as written', async () => {
    const { document } = await renderSource();
    expect(await document.findByRole('link', { name: 'The web' })).toHaveAttribute('href', 'https://example.com/page');
    expect(document.getByRole('link', { name: 'Read me' })).toHaveAttribute('href', '../README.md');
  });

  it('strikes through a link to a missing document and says it is not found', async () => {
    const { document } = await renderSource();
    const broken = await document.findByTitle('File not found');
    expect(broken.tagName).toBe('S');
    expect(broken).toHaveTextContent('Old plan (file not found)');
    expect(document.queryByRole('link', { name: /Old plan/ })).not.toBeInTheDocument();
  });
});
