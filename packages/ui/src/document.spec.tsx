import { render, screen, within } from '@testing-library/react';
import { createMemoryHistory, RouterProvider } from '@tanstack/react-router';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { EntryResponseDto, UpdateEntryDto } from '@work-diary/shared';
import { createAppRouter } from './router';
import { createAppQueryClient, Providers } from './providers';

// Monaco needs a real browser; a textarea stands in for its value/onChange contract.
vi.mock('./BodyEditor', () => ({
  default: ({ value, onChange }: { value: string; onChange: (v: string) => void }) => (
    <textarea aria-label="Editor" value={value} onChange={(e) => onChange(e.target.value)} />
  ),
}));

const SLUG = '2026-10-02T1430-decided-on-react';
let stored: EntryResponseDto;
let puts: UpdateEntryDto[] = [];

const server = setupServer(
  http.get('/api/entries/:slug/assets', () => HttpResponse.json([])),
  http.get('/api/entries', () => HttpResponse.json([])),
  http.get('/api/entries/:slug', () => HttpResponse.json(stored)),
  http.put('/api/entries/:slug', async ({ request }) => {
    const dto = (await request.json()) as UpdateEntryDto;
    puts.push(dto);
    stored = { ...stored, frontmatter: { ...stored.frontmatter, ...dto.frontmatter } as typeof stored.frontmatter, body: dto.body };
    return HttpResponse.json(stored);
  }),
);
beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
afterEach(() => {
  server.resetHandlers();
  puts = [];
  stored = {
    slug: SLUG,
    frontmatter: { id: SLUG, date: '2026-10-02T14:30', type: 'note', title: 'Decided on React', tags: [], author: '' },
    body: 'We chose **React** for the UI.',
    archived: false,
  };
});
afterAll(() => server.close());
stored = {
  slug: SLUG,
  frontmatter: { id: SLUG, date: '2026-10-02T14:30', type: 'note', title: 'Decided on React', tags: [], author: '' },
  body: 'We chose **React** for the UI.',
  archived: false,
};

async function renderAt(path: string) {
  const history = createMemoryHistory({ initialEntries: [path] });
  const router = createAppRouter(history);
  render(
    <Providers queryClient={createAppQueryClient()}>
      <RouterProvider router={router} />
    </Providers>,
  );
  await router.load();
  return { router, history };
}

/** Adds " again" to the open document's title and saves it. */
async function retitle() {
  await userEvent.click(await screen.findByRole('button', { name: 'Edit' }));
  await userEvent.type(screen.getByRole('textbox', { name: 'Title' }), ' again');
  await userEvent.click(screen.getByRole('button', { name: 'Save' }));
  await screen.findByRole('heading', { level: 1, name: 'Decided on React again' });
}

describe('document view', () => {
  it('renders the body as Markdown with no search chrome', async () => {
    await renderAt(`/entries/${SLUG}`);
    expect(await screen.findByRole('heading', { name: 'Decided on React' })).toBeInTheDocument();
    expect(screen.getByText('React', { selector: 'strong' })).toBeInTheDocument();
    expect(screen.queryByRole('searchbox')).not.toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Library' })).not.toBeInTheDocument();
  });

  it('swaps to the editor in place and saves the body with PUT', async () => {
    await renderAt(`/entries/${SLUG}`);
    await userEvent.click(await screen.findByRole('button', { name: 'Edit' }));
    const editor = await screen.findByRole('textbox', { name: 'Editor' });
    expect(editor).toHaveValue('We chose **React** for the UI.');
    expect(screen.queryByRole('searchbox')).not.toBeInTheDocument();

    await userEvent.clear(editor);
    await userEvent.type(editor, 'Now **Solid**');
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));

    expect(await screen.findByText('Solid', { selector: 'strong' })).toBeInTheDocument();
    expect(screen.queryByRole('textbox', { name: 'Editor' })).not.toBeInTheDocument();
    expect(puts).toEqual([{ frontmatter: {}, body: 'Now **Solid**' }]);
  });

  it('saves a new title and body together, at the same URL', async () => {
    const { router } = await renderAt(`/entries/${SLUG}`);
    await userEvent.click(await screen.findByRole('button', { name: 'Edit' }));
    const title = screen.getByRole('textbox', { name: 'Title' });
    expect(title).toHaveValue('Decided on React');

    await userEvent.clear(title);
    await userEvent.type(title, 'Decided on Solid');
    await userEvent.type(await screen.findByRole('textbox', { name: 'Editor' }), '!!');
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));

    expect(await screen.findByRole('heading', { level: 1, name: 'Decided on Solid' })).toBeInTheDocument();
    expect(screen.queryByRole('textbox', { name: 'Title' })).not.toBeInTheDocument();
    expect(puts).toEqual([{ frontmatter: { title: 'Decided on Solid' }, body: 'We chose **React** for the UI.!!' }]);
    expect(router.state.location.pathname).toBe(`/entries/${SLUG}`);
  });

  it('keeps the title to one line', async () => {
    await renderAt(`/entries/${SLUG}`);
    await userEvent.click(await screen.findByRole('button', { name: 'Edit' }));
    const title = screen.getByRole('textbox', { name: 'Title' });
    await userEvent.type(title, '{Enter}again');
    expect(title).toHaveValue('Decided on Reactagain');
    await userEvent.clear(title);
    await userEvent.click(title);
    await userEvent.paste('Two\nlines');
    expect(title).toHaveValue('Two lines');
  });

  it('discards a title change on cancel', async () => {
    await renderAt(`/entries/${SLUG}`);
    await userEvent.click(await screen.findByRole('button', { name: 'Edit' }));
    await userEvent.type(screen.getByRole('textbox', { name: 'Title' }), ' again');
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.getByRole('heading', { level: 1, name: 'Decided on React' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Edit' }));
    expect(screen.getByRole('textbox', { name: 'Title' })).toHaveValue('Decided on React');
    expect(puts).toEqual([]);
  });

  it('asks before leaving with only the title changed', async () => {
    const { router } = await renderAt(`/entries/${SLUG}`);
    await userEvent.click(await screen.findByRole('button', { name: 'Edit' }));
    await userEvent.type(screen.getByRole('textbox', { name: 'Title' }), ' again');

    void router.navigate({ to: '/' });
    expect(await screen.findByText('Discard your unsaved changes?')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Keep editing' }));
    expect(screen.getByRole('textbox', { name: 'Title' })).toHaveValue('Decided on React again');
  });

  it.each(['', '   '])('cannot save while the title is "%s"', async (blank) => {
    await renderAt(`/entries/${SLUG}`);
    await userEvent.click(await screen.findByRole('button', { name: 'Edit' }));
    const title = screen.getByRole('textbox', { name: 'Title' });
    await userEvent.clear(title);
    if (blank) await userEvent.type(title, blank);
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
  });

  it('shows the new title in the Library without a reload', async () => {
    server.use(
      http.get('/api/search', () =>
        HttpResponse.json({
          items: [{ slug: SLUG, date: '2026-10-02T14:30', type: 'note', title: stored.frontmatter.title, tags: [], author: '', snippet: '' }],
          total: 1,
        }),
      ),
    );
    const { router } = await renderAt('/?q=react');
    expect(await screen.findByText('Decided on React')).toBeInTheDocument();
    await router.navigate({ to: '/entries/$slug', params: { slug: SLUG } });
    await retitle();

    await router.navigate({ to: '/', search: { q: 'react' } });
    expect(await screen.findByText('Decided on React again')).toBeInTheDocument();
  });

  it('shows the new title in the context drawer without a reload', async () => {
    const other = '2026-10-03T1100-follow-up';
    server.use(
      http.get('/api/ai/status', () => HttpResponse.json({ configured: false })),
      http.get('/api/entries/:slug/snapshots', () => HttpResponse.json([])),
      http.get('/api/entries/:slug/links', ({ params }) =>
        HttpResponse.json({
          sourceEvents: params.slug === other ? [{ found: true, slug: SLUG, title: stored.frontmatter.title, date: '2026-10-02T14:30' }] : [],
          referencedIn: [],
          brokenLinks: [],
        }),
      ),
      http.get('/api/entries/:slug', ({ params }) =>
        HttpResponse.json(params.slug === other ? { ...stored, slug: other, frontmatter: { ...stored.frontmatter, id: other, title: 'Follow-up' } } : stored),
      ),
    );
    const { router } = await renderAt(`/entries/${other}`);
    const drawer = within(await screen.findByRole('complementary', { name: 'Context drawer' }));
    await userEvent.click(await drawer.findByRole('link', { name: 'Decided on React' }));
    await retitle();

    await router.navigate({ to: '/entries/$slug', params: { slug: other } });
    expect(await drawer.findByRole('link', { name: 'Decided on React again' })).toBeInTheDocument();
  });

  it('draws no tab strip, reading or editing: only one view applies', async () => {
    await renderAt(`/entries/${SLUG}`);
    const edit = await screen.findByRole('button', { name: 'Edit' });
    expect(screen.queryByRole('tablist')).not.toBeInTheDocument();

    await userEvent.click(edit);
    await screen.findByRole('textbox', { name: 'Editor' });
    expect(screen.queryByRole('tablist')).not.toBeInTheDocument();
  });

  it('discards edits on cancel', async () => {
    await renderAt(`/entries/${SLUG}`);
    await userEvent.click(await screen.findByRole('button', { name: 'Edit' }));
    await userEvent.type(await screen.findByRole('textbox', { name: 'Editor' }), '!!');
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(await screen.findByText('React', { selector: 'strong' })).toBeInTheDocument();
    expect(puts).toEqual([]);
  });

  it('back returns to the library with its filter URL, forward reopens the document', async () => {
    const { router, history } = await renderAt('/?tags=%5B%22auth%22%5D');
    await router.navigate({ to: '/entries/$slug', params: { slug: SLUG }, search: (s) => s });
    expect(await screen.findByRole('region', { name: 'Document' })).toBeInTheDocument();

    history.back();
    expect(await screen.findByRole('region', { name: 'Library' })).toBeInTheDocument();
    expect(router.state.location.search).toEqual({ tags: ['auth'] });
    expect(screen.queryByRole('region', { name: 'Document' })).not.toBeInTheDocument();

    history.forward();
    expect(await screen.findByRole('region', { name: 'Document' })).toBeInTheDocument();
  });
});
