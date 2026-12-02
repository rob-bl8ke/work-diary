import { render, screen, within } from '@testing-library/react';
import { createMemoryHistory, RouterProvider } from '@tanstack/react-router';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { EntryLinksDto } from '@work-diary/shared';
import { createAppRouter } from './router';
import { createAppQueryClient, Providers } from './providers';

vi.mock('./BodyEditor', () => ({
  default: ({ value, onChange }: { value: string; onChange: (v: string) => void }) => (
    <textarea aria-label="Editor" value={value} onChange={(e) => onChange(e.target.value)} />
  ),
}));

const SLUG = '2026-10-03T1100-decided';
const hit = (slug: string, title: string) => ({
  slug,
  date: '2026-10-01T09:00',
  type: 'event',
  title,
  tags: [],
  service: '',
  author: '',
  snippet: '',
});

let sourceEvents: string[];
let searchQueries: string[];
let posted: unknown[];

const server = setupServer(
  http.get('*/entries', () => HttpResponse.json([])),
  http.get('*/search', ({ request }) => {
    searchQueries.push(new URL(request.url).searchParams.get('q') ?? '');
    return HttpResponse.json([hit('evt-a', 'First event'), hit('evt-b', 'Second event')]);
  }),
  http.post('*/entries/:slug/source-events', async ({ request }) => {
    const body = (await request.json()) as { slug: string };
    posted.push(body);
    if (!sourceEvents.includes(body.slug)) sourceEvents.push(body.slug);
    return HttpResponse.json({}, { status: 201 });
  }),
  http.get('*/entries/:slug/links', () =>
    HttpResponse.json({
      sourceEvents: sourceEvents.map((slug) => ({ slug, found: true, title: `Title of ${slug}`, date: '2026-10-01T09:00' })),
      referencedIn: [],
    } satisfies EntryLinksDto),
  ),
  http.get('*/entries/:slug', ({ params }) =>
    HttpResponse.json({
      slug: params.slug,
      frontmatter: { id: params.slug, date: '2026-10-03T11:00', type: 'adr', title: 'Decided', tags: [], service: '', author: '' },
      body: 'Body',
    }),
  ),
);
beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
beforeEach(() => {
  sourceEvents = [];
  searchQueries = [];
  posted = [];
});
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

async function renderEditing() {
  const router = createAppRouter(createMemoryHistory({ initialEntries: [`/entries/${SLUG}`] }));
  render(
    <Providers queryClient={createAppQueryClient()}>
      <RouterProvider router={router} />
    </Providers>,
  );
  await router.load();
  const panel = within(await screen.findByRole('complementary', { name: 'Context drawer' }));
  return panel;
}

describe('link picker', () => {
  it('is only shown while an artifact is being edited', async () => {
    const panel = await renderEditing();
    await panel.findByText('No source events.');
    expect(panel.queryByRole('searchbox', { name: 'Search events to link' })).not.toBeInTheDocument();

    await userEvent.click(await screen.findByRole('button', { name: 'Edit' }));
    expect(await panel.findByRole('searchbox', { name: 'Search events to link' })).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(panel.queryByRole('searchbox', { name: 'Search events to link' })).not.toBeInTheDocument();
  });

  it('is not offered when editing an event', async () => {
    server.use(
      http.get('*/entries/:slug', ({ params }) =>
        HttpResponse.json({
          slug: params.slug,
          frontmatter: { id: params.slug, date: '2026-10-03T11:00', type: 'event', title: 'Happened', tags: [], service: '', author: '' },
          body: 'Body',
        }),
      ),
    );
    const panel = await renderEditing();
    await userEvent.click(await screen.findByRole('button', { name: 'Edit' }));
    await screen.findByRole('button', { name: 'Save' });
    expect(panel.queryByRole('searchbox', { name: 'Search events to link' })).not.toBeInTheDocument();
  });

  it('searches events and adds the chosen one to the Source Events list', async () => {
    const panel = await renderEditing();
    await userEvent.click(await screen.findByRole('button', { name: 'Edit' }));
    await userEvent.type(await panel.findByRole('searchbox', { name: 'Search events to link' }), 'event');

    await userEvent.click(await panel.findByRole('button', { name: 'Add First event' }));

    expect(posted).toEqual([{ slug: 'evt-a' }]);
    expect(searchQueries.at(-1)).toBe('event');
    expect(await panel.findByRole('link', { name: 'Title of evt-a' })).toBeInTheDocument();
    expect(panel.queryByText('No source events.')).not.toBeInTheDocument();
  });

  it('does not offer to add an event that is already a source event', async () => {
    sourceEvents = ['evt-a'];
    const panel = await renderEditing();
    await userEvent.click(await screen.findByRole('button', { name: 'Edit' }));
    await userEvent.type(await panel.findByRole('searchbox', { name: 'Search events to link' }), 'event');

    expect(await panel.findByRole('button', { name: 'Add Second event' })).toBeInTheDocument();
    expect(panel.queryByRole('button', { name: 'Add First event' })).not.toBeInTheDocument();
  });
});
