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
  slug, title, type, date, tags: [], author: '', archived: false,
});
const snapFm = () => ({
  id: SNAP, date: '2026-11-01T09:00', type: 'snapshot', title: 'Baseline',
  'snapshot-of': ADR, 'snapshot-date': '2026-11-01', tags: [], author: '',
});

let snapshots: EntrySummaryDto[];
let created: { slug: string; title: unknown }[];
let restored: string[];
let deleted: string[];
let referrers: EntrySummaryDto[];
let puts: { slug: string; body: string }[];
let liveBody: string;

const liveEntry = (slug: string) => ({
  slug,
  frontmatter: { id: slug, date: '2026-10-03T11:00', type: 'adr', title: 'Decided', tags: [], author: '' },
  body: liveBody,
});

const server = setupServer(
  http.get('/api/entries/:slug/assets', () => HttpResponse.json([])),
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
  http.get('/api/entries/:slug/delete-check', () => HttpResponse.json({ referrers, snapshotCount: 0, imageCount: 0 })),
  http.delete('/api/entries/:slug', ({ params }) => {
    deleted.push(params.slug as string);
    snapshots = snapshots.filter((snapshot) => snapshot.slug !== params.slug);
    return new HttpResponse(null, { status: 204 });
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
  http.get('/api/search', () => HttpResponse.json({ items: [], total: 0 })),
  http.get('/api/facets', () => HttpResponse.json({ tags: [], types: [{ value: 'adr', count: 1 }] })),
);

beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
beforeEach(() => {
  snapshots = [
    summary('snap-new', 'Newer', 'snapshot', '2026-11-05T09:00'),
    summary('snap-old', 'Older', 'snapshot', '2026-10-05T09:00'),
  ];
  created = [];
  restored = [];
  deleted = [];
  referrers = [];
  puts = [];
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
          frontmatter: { id: 'e', date: '2026-10-03T11:00', type: 'event', title: 'E', tags: [], author: '' },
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

describe('deleting a snapshot', () => {
  const rowButton = async (title: string) => (await drawer()).findByRole('button', { name: `Delete snapshot ${title}` });
  const findDialog = () => screen.findByRole('alertdialog');
  const press = async (name: string) => userEvent.click(within(await findDialog()).getByRole('button', { name }));

  it('is offered on each row of the version history', async () => {
    await renderAt(`/entries/${ADR}`);
    expect(await rowButton('Newer')).toBeEnabled();
    expect(await rowButton('Older')).toBeEnabled();
  });

  it('asks to confirm, saying it is permanent', async () => {
    await renderAt(`/entries/${ADR}`);

    await userEvent.click(await rowButton('Older'));

    expect(await findDialog()).toHaveAccessibleName('Delete snapshot');
    expect(await findDialog()).toHaveAccessibleDescription(
      'Permanently delete the snapshot “Older”. This cannot be undone.',
    );
    expect(deleted).toEqual([]);
  });

  it('deletes only that snapshot once confirmed, and refreshes the list', async () => {
    const router = await renderAt(`/entries/${ADR}`);
    await userEvent.click(await rowButton('Older'));

    await press('Delete');

    const panel = await drawer();
    await vi.waitFor(() => expect(panel.queryByRole('link', { name: 'Older' })).not.toBeInTheDocument());
    expect(panel.getByRole('link', { name: 'Newer' })).toBeInTheDocument();
    expect(deleted).toEqual(['snap-old']);
    await vi.waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument());
    expect(router.state.location.pathname).toBe(`/entries/${ADR}`);
    expect(panel.getByRole('heading', { name: 'Version history' })).toHaveFocus();
  });

  it('deletes nothing on Cancel, returning focus to the row', async () => {
    await renderAt(`/entries/${ADR}`);
    await userEvent.click(await rowButton('Older'));

    await press('Cancel');

    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    expect(deleted).toEqual([]);
    expect(await rowButton('Older')).toHaveFocus();
  });

  it('is offered on the snapshots of an archived artifact', async () => {
    server.use(
      http.get('/api/entries/:slug', ({ params }) => HttpResponse.json({ ...liveEntry(params.slug as string), archived: true })),
    );
    await renderAt(`/entries/${ADR}`);
    await screen.findByRole('status', { name: 'Archived' });

    expect(await rowButton('Older')).toBeEnabled();
  });

  it('explains why it is blocked, and closes on following a referrer', async () => {
    referrers = [summary(ADR, 'Decided', 'adr', '2026-10-03T11:00')];
    await renderAt(`/entries/${ADR}`);
    await userEvent.click(await rowButton('Older'));

    const blocked = await findDialog();
    expect(blocked).toHaveAccessibleName('Cannot delete');
    expect(within(blocked).queryByRole('button', { name: 'Delete' })).not.toBeInTheDocument();
    // Opening it in another tab leaves the dialog where it is.
    const user = userEvent.setup();
    await user.keyboard('{Control>}');
    await user.click(within(blocked).getByRole('link', { name: 'Decided' }));
    await user.keyboard('{/Control}');
    expect(blocked).toBeInTheDocument();
    // The referrer may be the artifact already open.
    await userEvent.click(within(blocked).getByRole('link', { name: 'Decided' }));

    await vi.waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument());
    expect(deleted).toEqual([]);
  });

  it('says so when the delete fails, keeping the snapshot', async () => {
    server.use(http.delete('/api/entries/:slug', () => new HttpResponse(null, { status: 500 })));
    await renderAt(`/entries/${ADR}`);
    await userEvent.click(await rowButton('Older'));

    await press('Delete');

    expect(await within(await findDialog()).findByRole('alert')).toHaveTextContent('Could not delete this snapshot.');
    expect((await drawer()).getByRole('link', { name: 'Older' })).toBeInTheDocument();
  });

  it('says so when it cannot check, and reads the list again', async () => {
    server.use(
      http.get('/api/entries/:slug/delete-check', () => {
        // Gone already, say deleted outside the app.
        snapshots = snapshots.filter((snapshot) => snapshot.slug !== 'snap-old');
        return new HttpResponse(null, { status: 404 });
      }),
    );
    await renderAt(`/entries/${ADR}`);

    await userEvent.click(await rowButton('Older'));

    const panel = await drawer();
    expect(await panel.findByRole('alert')).toHaveTextContent('Could not check whether that snapshot can be deleted.');
    await vi.waitFor(() => expect(panel.queryByRole('link', { name: 'Older' })).not.toBeInTheDocument());
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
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
  it('offers no way to include snapshots', async () => {
    await renderAt('/?type=adr');
    await userEvent.click(await screen.findByRole('button', { name: 'Type: adr' }));
    expect(await screen.findByRole('button', { name: 'adr', pressed: true })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'snapshot' })).not.toBeInTheDocument();
  });
});
