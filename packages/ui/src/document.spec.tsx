import { render, screen } from '@testing-library/react';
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
  http.get('*/entries', () => HttpResponse.json([])),
  http.get('*/entries/:slug', () => HttpResponse.json(stored)),
  http.put('*/entries/:slug', async ({ request }) => {
    const dto = (await request.json()) as UpdateEntryDto;
    puts.push(dto);
    stored = { ...stored, body: dto.body };
    return HttpResponse.json(stored);
  }),
);
beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
afterEach(() => {
  server.resetHandlers();
  puts = [];
  stored = {
    slug: SLUG,
    frontmatter: { id: SLUG, date: '2026-10-02T14:30', type: 'note', title: 'Decided on React', tags: [], service: '', author: '' },
    body: 'We chose **React** for the UI.',
  };
});
afterAll(() => server.close());
stored = {
  slug: SLUG,
  frontmatter: { id: SLUG, date: '2026-10-02T14:30', type: 'note', title: 'Decided on React', tags: [], service: '', author: '' },
  body: 'We chose **React** for the UI.',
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
