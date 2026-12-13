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
  author: '',
  archived: false,
  snippet: '',
});

let sourceEvents: string[];
let searchQueries: string[];
let searchTypes: string[][];
let posted: unknown[];
let deleted: string[];

const server = setupServer(
  http.get('/api/entries/:slug/assets', () => HttpResponse.json([])),
  http.get('/api/entries', () => HttpResponse.json([])),
  http.get('/api/search', ({ request }) => {
    const params = new URL(request.url).searchParams;
    searchQueries.push(params.get('q') ?? '');
    searchTypes.push(params.getAll('type'));
    const items = [hit('evt-a', 'First event'), hit('evt-b', 'Second event')];
    return HttpResponse.json({ items, total: items.length });
  }),
  http.post('/api/entries/:slug/source-events', async ({ request }) => {
    const body = (await request.json()) as { slug: string };
    posted.push(body);
    if (!sourceEvents.includes(body.slug)) sourceEvents.push(body.slug);
    return HttpResponse.json({}, { status: 201 });
  }),
  http.delete('/api/entries/:slug/source-events/:eventSlug', ({ params }) => {
    deleted.push(params.eventSlug as string);
    sourceEvents = sourceEvents.filter((s) => s !== params.eventSlug);
    return HttpResponse.json({});
  }),
  http.get('/api/entries/:slug/links', () =>
    HttpResponse.json({
      sourceEvents: sourceEvents.map((slug) => ({ slug, found: true, title: `Title of ${slug}`, date: '2026-10-01T09:00' })),
      referencedIn: [],
      brokenLinks: [],
    } satisfies EntryLinksDto),
  ),
  http.get('/api/entries/:slug', ({ params }) =>
    HttpResponse.json({
      slug: params.slug,
      frontmatter: { id: params.slug, date: '2026-10-03T11:00', type: 'adr', title: 'Decided', tags: [], author: '' },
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

  it('offers an event no event search, since it cites nothing', async () => {
    server.use(
      http.get('/api/entries/:slug', ({ params }) =>
        HttpResponse.json({
          slug: params.slug,
          frontmatter: { id: params.slug, date: '2026-10-03T11:00', type: 'event', title: 'Happened', tags: [], author: '' },
          body: 'Body',
        }),
      ),
    );
    const panel = await renderDocument();
    await panel.findByRole('searchbox', { name: 'Search artifacts to link' });
    expect(panel.queryByRole('searchbox', { name: 'Search events to link' })).not.toBeInTheDocument();
    expect(panel.queryByRole('heading', { name: 'Source Events' })).not.toBeInTheDocument();
    expect(panel.queryByText('No source events.')).not.toBeInTheDocument();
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

describe('linking an artifact from an event', () => {
  const EVENT = SLUG;
  const ARTIFACTS: Record<string, string> = { 'adr-1': 'First decision', 'note-1': 'Second thoughts' };
  /** Which artifacts cite the event, and which link to it from their body. */
  let citing: Set<string>;
  let bodyLinking: Set<string>;
  let onlyParams: (string | null)[];
  let unlinked: string[];
  let eventWrites: string[];

  const referrer = (slug: string) => ({ ...hit(slug, ARTIFACTS[slug]!), type: 'adr', cites: citing.has(slug) });

  beforeEach(() => {
    citing = new Set();
    bodyLinking = new Set();
    onlyParams = [];
    unlinked = [];
    eventWrites = [];
    server.use(
      http.get('/api/search', ({ request }) => {
        onlyParams.push(new URL(request.url).searchParams.get('only'));
        const items = Object.entries(ARTIFACTS).map(([slug, title]) => ({ ...hit(slug, title), type: 'adr' }));
        return HttpResponse.json({ items, total: items.length });
      }),
      http.post('/api/entries/:slug/source-events', async ({ params, request }) => {
        const slug = params.slug as string;
        if (slug === EVENT) eventWrites.push('POST');
        posted.push({ artifact: slug, ...((await request.json()) as { slug: string }) });
        citing.add(slug);
        return HttpResponse.json({}, { status: 201 });
      }),
      http.delete('/api/entries/:slug/source-events/:eventSlug', ({ params }) => {
        unlinked.push(`${params.slug} uncites ${params.eventSlug}`);
        citing.delete(params.slug as string);
        return HttpResponse.json({});
      }),
      http.put('/api/entries/:slug', ({ params }) => {
        eventWrites.push(`PUT ${params.slug}`);
        return HttpResponse.json({});
      }),
      http.get('/api/entries/:slug/links', ({ params }) =>
        HttpResponse.json(
          (params.slug === EVENT
            ? {
                sourceEvents: [],
                referencedIn: Object.keys(ARTIFACTS)
                  .filter((slug) => citing.has(slug) || bodyLinking.has(slug))
                  .map(referrer),
                brokenLinks: [],
              }
            : {
                sourceEvents: citing.has(params.slug as string)
                  ? [{ slug: EVENT, found: true, title: 'Happened', date: '2026-10-03T11:00' }]
                  : [],
                referencedIn: [],
                brokenLinks: [],
              }) satisfies EntryLinksDto,
        ),
      ),
      http.get('/api/entries/:slug', ({ params }) => {
        const slug = params.slug as string;
        const [type, title] = slug === EVENT ? ['event', 'Happened'] : ['adr', ARTIFACTS[slug]];
        return HttpResponse.json({
          slug,
          frontmatter: { id: slug, date: '2026-10-03T11:00', type, title, tags: [], author: '' },
          body: 'Body',
        });
      }),
    );
  });

  const picker = (panel: Awaited<ReturnType<typeof renderDocument>>) =>
    panel.findByRole('searchbox', { name: 'Search artifacts to link' });
  const referencedIn = async (panel: Awaited<ReturnType<typeof renderDocument>>) =>
    within(await panel.findByRole('region', { name: 'Referenced In' }));

  it('searches artifacts only, and adds the event to the chosen one', async () => {
    const panel = await renderDocument();
    await userEvent.type(await picker(panel), 'dec');
    await userEvent.click(await panel.findByRole('button', { name: 'Add First decision' }));

    expect(onlyParams).toEqual(['artifacts']);
    expect(posted).toEqual([{ artifact: 'adr-1', slug: EVENT }]);
    const list = await referencedIn(panel);
    expect(await list.findByRole('link', { name: 'First decision' })).toBeInTheDocument();
    expect(list.getByText('Cites this event')).toBeInTheDocument();
    expect(panel.queryByRole('button', { name: 'Add First decision' })).not.toBeInTheDocument();
    expect(eventWrites).toEqual([]);

    await userEvent.click(list.getByRole('link', { name: 'First decision' }));
    await screen.findByRole('heading', { name: 'First decision' });
    const sources = within(await panel.findByRole('region', { name: 'Source Events' }));
    expect(await sources.findByRole('link', { name: 'Happened' })).toBeInTheDocument();
  });

  it('does not offer an artifact that already cites the event, but offers one that only links to it', async () => {
    citing.add('adr-1');
    bodyLinking.add('note-1');
    const panel = await renderDocument();
    await userEvent.type(await picker(panel), 'dec');

    expect(await panel.findByRole('button', { name: 'Add Second thoughts' })).toBeInTheDocument();
    expect(panel.queryByRole('button', { name: 'Add First decision' })).not.toBeInTheDocument();
  });

  it('tells citations from body links, and unlinks only citations', async () => {
    citing.add('adr-1');
    bodyLinking.add('note-1');
    const panel = await renderDocument();
    const list = await referencedIn(panel);
    const row = (title: string) => within(list.getByRole('link', { name: title }).closest('li')!);

    await list.findByRole('link', { name: 'First decision' });
    expect(row('First decision').getByText('Cites this event')).toBeInTheDocument();
    expect(row('Second thoughts').getByText('Body link')).toBeInTheDocument();
    expect(row('Second thoughts').queryByRole('button')).not.toBeInTheDocument();

    await userEvent.click(row('First decision').getByRole('button', { name: 'Unlink First decision' }));

    await waitFor(() => expect(list.queryByRole('link', { name: 'First decision' })).not.toBeInTheDocument());
    expect(unlinked).toEqual([`adr-1 uncites ${EVENT}`]);
    expect(list.getByRole('link', { name: 'Second thoughts' })).toBeInTheDocument();
    expect(eventWrites).toEqual([]);
  });
});
