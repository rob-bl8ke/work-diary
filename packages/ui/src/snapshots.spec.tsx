import { render, screen, within } from '@testing-library/react';
import { createMemoryHistory, RouterProvider } from '@tanstack/react-router';
import userEvent from '@testing-library/user-event';
import { delay, http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { EntrySummaryDto } from '@work-diary/shared';
import { createAppRouter } from './router';
import { createAppQueryClient, Providers } from './providers';

vi.mock('./BodyEditor', () => ({
  default: ({ value, onChange }: { value: string; onChange: (v: string) => void }) => (
    <textarea aria-label="Editor" value={value} onChange={(e) => onChange(e.target.value)} />
  ),
}));

const ADR = '2026-10-03T1100-decided';
const SNAP = '2026-11-01T0900-baseline';
const summary = (slug: string, title: string, type: string, date: string): EntrySummaryDto => ({
  slug, title, type, date, tags: [], service: '', author: '',
});
const snapFm = () => ({
  id: SNAP, date: '2026-11-01T09:00', type: 'snapshot', title: 'Baseline',
  'snapshot-of': ADR, 'snapshot-date': '2026-11-01', tags: [], service: '', author: '',
});

let snapshots: EntrySummaryDto[];
let created: { slug: string; title: unknown }[];
let restored: string[];
let puts: { slug: string; body: string }[];
let libraryRequests: string[];
let liveBody: string;

const liveEntry = (slug: string) => ({
  slug,
  frontmatter: { id: slug, date: '2026-10-03T11:00', type: 'adr', title: 'Decided', tags: [], service: '', author: '' },
  body: liveBody,
});

const server = setupServer(
  http.get('/api/entries/:slug/links', () => HttpResponse.json({ sourceEvents: [], referencedIn: [], brokenLinks: [] })),
  http.get('/api/entries/:slug/snapshots', () => HttpResponse.json(snapshots)),
  http.post('/api/entries/:slug/snapshots', async ({ params, request }) => {
    const { title } = (await request.json()) as { title: unknown };
    created.push({ slug: params.slug as string, title });
    snapshots = [summary('new-snap', title as string, 'snapshot', '2026-12-02T10:00'), ...snapshots];
    return HttpResponse.json({ slug: 'new-snap' }, { status: 201 });
  }),
  http.post('/api/entries/:slug/restore', ({ params }) => {
    restored.push(params.slug as string);
    liveBody = 'Frozen text';
    return HttpResponse.json(liveEntry(ADR), { status: 201 });
  }),
  http.put('/api/entries/:slug', async ({ params, request }) => {
    const { body } = (await request.json()) as { body: string };
    puts.push({ slug: params.slug as string, body });
    return HttpResponse.json({ slug: params.slug, frontmatter: snapFm(), body });
  }),
  http.get('/api/entries/:slug', ({ params }) =>
    params.slug === SNAP
      ? HttpResponse.json({ slug: SNAP, frontmatter: snapFm(), body: 'Frozen text\n\n## Annotations\n\nold note' })
      : HttpResponse.json(liveEntry(params.slug as string)),
  ),
  http.get('/api/search', ({ request }) => {
    libraryRequests.push(new URL(request.url).search);
    return HttpResponse.json({ items: [], total: 0 });
  }),
  http.get('/api/facets', () => HttpResponse.json({ tags: [], types: [{ value: 'adr', count: 1 }], services: [] })),
);

beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
beforeEach(() => {
  snapshots = [
    summary('snap-new', 'Newer', 'snapshot', '2026-11-05T09:00'),
    summary('snap-old', 'Older', 'snapshot', '2026-10-05T09:00'),
  ];
  created = [];
  restored = [];
  puts = [];
  libraryRequests = [];
  liveBody = 'Live body';
});
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

async function renderAt(path: string) {
  const router = createAppRouter(createMemoryHistory({ initialEntries: [path] }));
  render(
    <Providers queryClient={createAppQueryClient()}>
      <RouterProvider router={router} />
    </Providers>,
  );
  await router.load();
  return router;
}
const drawer = async () => within(await screen.findByRole('complementary', { name: 'Context drawer' }));

describe('version history', () => {
  it('lists the snapshots of the artifact in the order given, with dates, each linking to its snapshot', async () => {
    await renderAt(`/entries/${ADR}`);
    const panel = await drawer();
    expect(await panel.findByRole('heading', { name: 'Version history' })).toBeInTheDocument();
    const links = await panel.findAllByRole('link', { name: /Older|Newer/ });
    expect(links.map((l) => l.textContent)).toEqual(['Newer', 'Older']);
    expect(links[0]).toHaveAttribute('href', '/entries/snap-new');
    expect(panel.getByText('2026-10-05')).toBeInTheDocument();
  });

  it('says so when there are no snapshots', async () => {
    snapshots = [];
    await renderAt(`/entries/${ADR}`);
    expect(await (await drawer()).findByText('No snapshots yet.')).toBeInTheDocument();
  });
});

describe('saving a snapshot', () => {
  it('prompts for a title inline, saves, and shows the new snapshot in the history', async () => {
    await renderAt(`/entries/${ADR}`);
    const panel = await drawer();
    await userEvent.click(await panel.findByRole('button', { name: 'Save snapshot' }));
    await userEvent.type(panel.getByRole('textbox', { name: 'Snapshot title' }), 'Pre-launch');
    await userEvent.click(panel.getByRole('button', { name: 'Save' }));

    expect(await panel.findByRole('link', { name: 'Pre-launch' })).toBeInTheDocument();
    expect(created).toEqual([{ slug: ADR, title: 'Pre-launch' }]);
    expect(panel.queryByRole('textbox', { name: 'Snapshot title' })).not.toBeInTheDocument();
  });

  it('will not save without a title, and cancel closes the prompt', async () => {
    await renderAt(`/entries/${ADR}`);
    const panel = await drawer();
    await userEvent.click(await panel.findByRole('button', { name: 'Save snapshot' }));
    expect(panel.getByRole('button', { name: 'Save' })).toBeDisabled();
    await userEvent.click(panel.getByRole('button', { name: 'Cancel' }));
    expect(panel.queryByRole('textbox', { name: 'Snapshot title' })).not.toBeInTheDocument();
    expect(created).toEqual([]);
  });

  it('is not offered on events', async () => {
    server.use(
      http.get('/api/entries/:slug', ({ params }) =>
        HttpResponse.json({
          slug: params.slug,
          frontmatter: { id: 'e', date: '2026-10-03T11:00', type: 'event', title: 'E', tags: [], service: '', author: '' },
          body: 'x',
        }),
      ),
    );
    await renderAt('/entries/evt');
    await drawer();
    await screen.findByText('Not referenced anywhere.');
    expect(screen.queryByRole('button', { name: 'Save snapshot' })).not.toBeInTheDocument();
  });
});

describe('viewing a snapshot', () => {
  it('restores it and opens the live artifact in read mode', async () => {
    const router = await renderAt(`/entries/${SNAP}`);
    const panel = await drawer();
    expect(panel.queryByRole('button', { name: 'Save snapshot' })).not.toBeInTheDocument();
    expect(await panel.findByRole('link', { name: ADR })).toHaveAttribute('href', `/entries/${ADR}`);

    await userEvent.click(panel.getByRole('button', { name: 'Restore this version' }));
    expect(await screen.findByRole('button', { name: 'Edit' })).toBeInTheDocument();
    expect(screen.queryByRole('textbox', { name: 'Editor' })).not.toBeInTheDocument();
    expect(screen.getByText('Frozen text')).toBeInTheDocument();
    expect(restored).toEqual([SNAP]);
    expect(router.state.location.pathname).toBe(`/entries/${ADR}`);
  });

  it('shows and edits the restored text when the artifact was read just before', async () => {
    const router = await renderAt(`/entries/${ADR}`);
    await screen.findByText('Live body');
    await router.navigate({ to: '/entries/$slug', params: { slug: SNAP } });
    // Reading it afresh takes a while, so only what the page already holds is there on arrival.
    server.use(
      http.get(`/api/entries/${ADR}`, async () => {
        await delay(100);
        return HttpResponse.json(liveEntry(ADR));
      }),
    );

    await userEvent.click(await (await drawer()).findByRole('button', { name: 'Restore this version' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Edit' }));
    expect(await screen.findByRole('textbox', { name: 'Editor' })).toHaveValue('Frozen text');
  });

  it('only lets the Annotations section be edited', async () => {
    await renderAt(`/entries/${SNAP}`);
    expect(screen.queryByRole('button', { name: 'Edit' })).not.toBeInTheDocument();
    await userEvent.click(await screen.findByRole('button', { name: 'Edit annotations' }));
    const editor = await screen.findByRole('textbox', { name: 'Editor' });
    expect(editor).toHaveValue('old note');
    // The frozen text stays on screen, read-only, above the annotations editor.
    expect(screen.getByText('Frozen text')).toBeInTheDocument();
    // A snapshot's title is as fixed as its frozen text.
    expect(screen.getByRole('heading', { level: 1, name: 'Baseline' })).toBeInTheDocument();
    expect(screen.queryByRole('textbox', { name: 'Title' })).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Annotations' })).toBeInTheDocument();
    await userEvent.type(editor, '!');
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    await vi.waitFor(() =>
      expect(puts).toEqual([{ slug: SNAP, body: 'Frozen text\n\n## Annotations\n\nold note!' }]),
    );
  });
});

describe('library', () => {
  it('leaves snapshots out by default, yet always offers the snapshot type', async () => {
    await renderAt('/?type=adr');
    await vi.waitFor(() => expect(libraryRequests.at(-1)).toBe('?type=adr'));
    await userEvent.click(await screen.findByRole('button', { name: 'Type: adr' }));
    expect(await screen.findByRole('button', { name: 'snapshot', pressed: false })).toBeInTheDocument();
  });

  it('includes snapshots, with snapshot picked, when filtered by type snapshot', async () => {
    await renderAt('/?type=snapshot');
    await vi.waitFor(() => expect(libraryRequests.at(-1)).toBe('?type=snapshot'));
    await userEvent.click(await screen.findByRole('button', { name: 'Type: snapshot' }));
    expect(await screen.findByRole('button', { name: 'snapshot', pressed: true })).toBeInTheDocument();
  });
});
