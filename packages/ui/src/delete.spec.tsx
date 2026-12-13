import { render, screen, waitFor, within } from '@testing-library/react';
import { createMemoryHistory, RouterProvider } from '@tanstack/react-router';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { DeleteCheckDto, EntryResponseDto, EntrySummaryDto, SearchResponseDto } from '@work-diary/shared';
import { createAppRouter } from './router';
import { createAppQueryClient, Providers } from './providers';

const SLUG = '2026-10-02T1430-decided-on-react';
const OTHER = '2026-10-03T1100-follow-up';

function entry(slug: string, type: string, title: string, archived = false): EntryResponseDto {
  const frontmatter = { id: slug, date: '2026-10-02T14:30', type, title, tags: [], author: '' };
  return {
    slug,
    frontmatter: (archived ? { ...frontmatter, archived } : frontmatter) as EntryResponseDto['frontmatter'],
    body: 'We chose React.',
    archived,
  };
}

const referrer: EntrySummaryDto = {
  slug: OTHER,
  date: '2026-10-03T11:00',
  type: 'adr',
  title: 'Follow-up',
  tags: [],
  author: '',
  archived: false,
};

let stored: EntryResponseDto;
let check: DeleteCheckDto;
let deleted: string[] = [];
let searches = 0;

const server = setupServer(
  http.get('/api/entries/:slug/assets', () => HttpResponse.json([])),
  http.get('/api/entries/:slug/file', () => HttpResponse.json({ path: '/diary/entry.md' })),
  http.get('/api/entries/:slug', ({ params }) => {
    if (params.slug === OTHER) return HttpResponse.json(entry(OTHER, 'adr', 'Follow-up'));
    return deleted.includes(SLUG) ? new HttpResponse(null, { status: 404 }) : HttpResponse.json(stored);
  }),
  http.get('/api/entries/:slug/delete-check', () => HttpResponse.json(check)),
  http.delete('/api/entries/:slug', ({ params }) => {
    deleted.push(String(params.slug));
    return new HttpResponse(null, { status: 204 });
  }),
  http.get('/api/entries/:slug/links', () => HttpResponse.json({ sourceEvents: [], referencedIn: [], brokenLinks: [] })),
  http.get('/api/entries/:slug/snapshots', () => HttpResponse.json([])),
  http.get('/api/ai/status', () => HttpResponse.json({ configured: false })),
  http.get('/api/facets', () => HttpResponse.json({ types: [{ value: 'adr', count: 1 }], tags: [] })),
  http.get('/api/search', () => {
    searches++;
    return HttpResponse.json({ items: [], total: 0 } satisfies SearchResponseDto);
  }),
);

beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
beforeEach(() => {
  stored = entry(SLUG, 'adr', 'Decided on React');
  check = { referrers: [], snapshotCount: 0, imageCount: 0 };
  deleted = [];
  searches = 0;
});
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

async function renderAt(path = `/entries/${SLUG}`) {
  const router = createAppRouter(createMemoryHistory({ initialEntries: [path] }));
  render(
    <Providers queryClient={createAppQueryClient()}>
      <RouterProvider router={router} />
    </Providers>,
  );
  await router.load();
  return router;
}

const documentZone = () => screen.findByRole('region', { name: 'Document' });
const actionsButton = async () => within(await documentZone()).findByRole('button', { name: 'More actions' });
async function chooseDelete() {
  await userEvent.click(await actionsButton());
  await userEvent.click(within(screen.getByRole('group', { name: 'Actions' })).getByRole('button', { name: 'Delete' }));
}
const findDialog = () => screen.findByRole('alertdialog');
const dialog = () => screen.queryByRole('alertdialog');
const press = async (name: string) => userEvent.click(within(await findDialog()).getByRole('button', { name }));

describe('deleting from the document', () => {
  it.each(['event', 'adr', 'my-own-type'])('is offered in the ⋯ menu of a %s', async (type) => {
    stored = entry(SLUG, type, 'Decided on React');
    await renderAt();

    await chooseDelete();

    expect(await findDialog()).toHaveAccessibleName('Delete entry');
  });

  it('is offered on an archived artifact', async () => {
    stored = entry(SLUG, 'adr', 'Decided on React', true);
    await renderAt();

    await chooseDelete();

    expect(await findDialog()).toHaveAccessibleName('Delete entry');
  });

  it.each([
    [0, 'Permanently delete “Decided on React”. This cannot be undone.'],
    [1, 'Permanently delete “Decided on React” and its 1 snapshot. This cannot be undone.'],
    [3, 'Permanently delete “Decided on React” and its 3 snapshots. This cannot be undone.'],
  ])('asks to confirm, with %i snapshots', async (snapshotCount, message) => {
    check = { referrers: [], snapshotCount, imageCount: 0 };
    await renderAt();

    await chooseDelete();

    expect(await findDialog()).toHaveAccessibleDescription(message);
    expect(deleted).toEqual([]);
  });

  it.each([
    [0, 1, 'Permanently delete “Decided on React” and 1 image that nothing else uses. This cannot be undone.'],
    [0, 2, 'Permanently delete “Decided on React” and 2 images that nothing else uses. This cannot be undone.'],
    [
      2,
      3,
      'Permanently delete “Decided on React”, its 2 snapshots and 3 images that nothing else uses. This cannot be undone.',
    ],
  ])('says how many images go too, with %i snapshots and %i images', async (snapshotCount, imageCount, message) => {
    check = { referrers: [], snapshotCount, imageCount };
    await renderAt();

    await chooseDelete();

    expect(await findDialog()).toHaveAccessibleDescription(message);
  });

  it('deletes once confirmed, then returns to the library as it was left', async () => {
    const router = await renderAt(`/entries/${SLUG}?type=adr`);
    await chooseDelete();

    await press('Delete');

    await waitFor(() => expect(router.state.location.pathname).toBe('/'));
    expect(router.state.location.search).toEqual({ type: ['adr'] });
    expect(deleted).toEqual([SLUG]);
    expect(dialog()).not.toBeInTheDocument();
  });

  it('asks the library again after deleting', async () => {
    const router = await renderAt('/?type=adr');
    await screen.findByText('No entries match.');
    await router.navigate({ to: '/entries/$slug', params: { slug: SLUG }, search: { type: ['adr'] } });
    await chooseDelete();
    const before = searches;

    await press('Delete');

    await waitFor(() => expect(searches).toBeGreaterThan(before));
  });

  it('does nothing on Cancel, returning focus to the ⋯ menu', async () => {
    const router = await renderAt();
    await chooseDelete();
    expect(within(await findDialog()).getByRole('button', { name: 'Cancel' })).toHaveFocus();

    await press('Cancel');

    expect(dialog()).not.toBeInTheDocument();
    expect(deleted).toEqual([]);
    expect(router.state.location.pathname).toBe(`/entries/${SLUG}`);
    expect(await actionsButton()).toHaveFocus();
  });

  it('closes on Escape', async () => {
    await renderAt();
    await chooseDelete();
    await findDialog();

    await userEvent.keyboard('{Escape}');

    expect(dialog()).not.toBeInTheDocument();
    expect(deleted).toEqual([]);
  });

  it('explains why it is blocked, listing the referrers as links', async () => {
    check = { referrers: [referrer], snapshotCount: 2, imageCount: 0 };
    const router = await renderAt(`/entries/${SLUG}?type=adr`);

    await chooseDelete();

    const blocked = await findDialog();
    expect(blocked).toHaveAccessibleName('Cannot delete');
    expect(blocked).toHaveAccessibleDescription('“Decided on React” can’t be deleted: these entries refer to it.');
    expect(within(blocked).queryByRole('button', { name: 'Delete' })).not.toBeInTheDocument();

    await userEvent.click(within(blocked).getByRole('link', { name: 'Follow-up' }));

    await waitFor(() => expect(router.state.location.pathname).toBe(`/entries/${OTHER}`));
    expect(router.state.location.search).toEqual({ type: ['adr'] });
    expect(dialog()).not.toBeInTheDocument();
    expect(deleted).toEqual([]);
  });

  it('is closed from the blocked dialog without deleting', async () => {
    check = { referrers: [referrer], snapshotCount: 0, imageCount: 0 };
    await renderAt();
    await chooseDelete();

    await press('Close');

    expect(dialog()).not.toBeInTheDocument();
    expect(await actionsButton()).toHaveFocus();
  });

  it('shows the blocked dialog when a reference has appeared since it asked', async () => {
    server.use(
      http.delete('/api/entries/:slug', () => HttpResponse.json({ referrers: [referrer] }, { status: 409 })),
    );
    const router = await renderAt();
    await chooseDelete();

    await press('Delete');

    await waitFor(() => expect(dialog()).toHaveAccessibleName('Cannot delete'));
    expect(within(dialog()!).getByRole('link', { name: 'Follow-up' })).toBeInTheDocument();
    expect(within(dialog()!).getByRole('button', { name: 'Close' })).toHaveFocus();
    expect(router.state.location.pathname).toBe(`/entries/${SLUG}`);
  });

  it('says so when it cannot be deleted', async () => {
    server.use(http.delete('/api/entries/:slug', () => new HttpResponse(null, { status: 500 })));
    const router = await renderAt();
    await chooseDelete();

    await press('Delete');

    expect(await within(await findDialog()).findByRole('alert')).toHaveTextContent('Could not delete this entry.');
    expect(router.state.location.pathname).toBe(`/entries/${SLUG}`);
  });

  it('says so when it cannot find out whether it can be deleted', async () => {
    server.use(http.get('/api/entries/:slug/delete-check', () => new HttpResponse(null, { status: 500 })));
    await renderAt();

    await chooseDelete();

    expect(await screen.findByRole('alert')).toHaveTextContent('Could not check whether this entry can be deleted.');
    expect(dialog()).not.toBeInTheDocument();
  });
});
