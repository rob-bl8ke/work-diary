import { render, screen, waitFor, within } from '@testing-library/react';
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
let searchTypes: string[][];
let posted: unknown[];
let deleted: string[];

const server = setupServer(
  http.get('*/entries', () => HttpResponse.json([])),
  http.get('*/search', ({ request }) => {
    const params = new URL(request.url).searchParams;
    searchQueries.push(params.get('q') ?? '');
    searchTypes.push(params.getAll('type'));
    const items = [hit('evt-a', 'First event'), hit('evt-b', 'Second event')];
    return HttpResponse.json({ items, total: items.length });
  }),
  http.post('*/entries/:slug/source-events', async ({ request }) => {
    const body = (await request.json()) as { slug: string };
    posted.push(body);
    if (!sourceEvents.includes(body.slug)) sourceEvents.push(body.slug);
    return HttpResponse.json({}, { status: 201 });
  }),
  http.delete('*/entries/:slug/source-events/:eventSlug', ({ params }) => {
    deleted.push(params.eventSlug as string);
    sourceEvents = sourceEvents.filter((s) => s !== params.eventSlug);
    return HttpResponse.json({});
  }),
  http.get('*/entries/:slug/links', () =>
    HttpResponse.json({
      sourceEvents: sourceEvents.map((slug) => ({ slug, found: true, title: `Title of ${slug}`, date: '2026-10-01T09:00' })),
      referencedIn: [],
      brokenLinks: [],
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
  searchTypes = [];
  posted = [];
  deleted = [];
});
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

async function renderDocument() {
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
  it('is offered for an artifact in reading mode and stays through editing', async () => {
    const panel = await renderDocument();
    expect(await panel.findByRole('searchbox', { name: 'Search events to link' })).toBeInTheDocument();

    await userEvent.click(await screen.findByRole('button', { name: 'Edit' }));
    expect(panel.getByRole('searchbox', { name: 'Search events to link' })).toBeInTheDocument();
  });

  it('is not offered for an event, which is immutable', async () => {
    server.use(
      http.get('*/entries/:slug', ({ params }) =>
        HttpResponse.json({
          slug: params.slug,
          frontmatter: { id: params.slug, date: '2026-10-03T11:00', type: 'event', title: 'Happened', tags: [], service: '', author: '' },
          body: 'Body',
        }),
      ),
    );
    sourceEvents = ['evt-a'];
    const panel = await renderDocument();
    await panel.findByRole('link', { name: 'Title of evt-a' });
    await screen.findByRole('heading', { name: 'Happened' });
    expect(panel.queryByRole('searchbox', { name: 'Search events to link' })).not.toBeInTheDocument();
    expect(panel.queryByRole('button', { name: /Unlink/ })).not.toBeInTheDocument();
  });

  it('searches events and adds the chosen one to the Source Events list', async () => {
    const panel = await renderDocument();
    await userEvent.type(await panel.findByRole('searchbox', { name: 'Search events to link' }), 'event');

    await userEvent.click(await panel.findByRole('button', { name: 'Add First event' }));

    expect(posted).toEqual([{ slug: 'evt-a' }]);
    expect(searchQueries).toEqual(['event']);
    expect(searchTypes).toEqual([['event']]); // the API leaves out what is not an event
    expect(await panel.findByRole('link', { name: 'Title of evt-a' })).toBeInTheDocument();
    expect(panel.queryByText('No source events.')).not.toBeInTheDocument();
  });

  it('does not offer to add an event that is already a source event', async () => {
    sourceEvents = ['evt-a'];
    const panel = await renderDocument();
    await userEvent.type(await panel.findByRole('searchbox', { name: 'Search events to link' }), 'event');

    expect(await panel.findByRole('button', { name: 'Add Second event' })).toBeInTheDocument();
    expect(panel.queryByRole('button', { name: 'Add First event' })).not.toBeInTheDocument();
  });

  it('waits for a pause in typing before searching', async () => {
    const panel = await renderDocument();
    const box = await panel.findByRole('searchbox', { name: 'Search events to link' });

    await userEvent.type(box, 'abc');
    expect(searchQueries).toEqual([]);
    await panel.findByRole('button', { name: 'Add First event' });
    expect(searchQueries).toEqual(['abc']);
  });

  it('unlinks a source event without entering edit mode', async () => {
    sourceEvents = ['evt-a', 'evt-b'];
    const panel = await renderDocument();
    await panel.findByRole('link', { name: 'Title of evt-a' });

    await userEvent.click(await panel.findByRole('button', { name: 'Unlink Title of evt-a' }));

    expect(deleted).toEqual(['evt-a']);
    await waitFor(() => expect(panel.queryByRole('link', { name: 'Title of evt-a' })).not.toBeInTheDocument());
    expect(panel.getByRole('link', { name: 'Title of evt-b' })).toBeInTheDocument();
  });
});
