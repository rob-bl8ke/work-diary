import { render, screen, within } from '@testing-library/react';
import { createMemoryHistory, RouterProvider } from '@tanstack/react-router';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { EntryLinksDto } from '@work-diary/shared';
import { createAppRouter } from './router';
import { createAppQueryClient, Providers } from './providers';

// Monaco needs a real browser; a textarea stands in for its value/onChange contract.
vi.mock('./BodyEditor', () => ({
  default: ({ value, onChange }: { value: string; onChange: (v: string) => void }) => (
    <textarea aria-label="Editor" value={value} onChange={(e) => onChange(e.target.value)} />
  ),
}));

const SLUG = '2026-10-03T1100-decided';
let links: EntryLinksDto;

const server = setupServer(
  http.get('/api/entries/:slug/assets', () => HttpResponse.json([])),
  http.get('/api/entries', () => HttpResponse.json([])),
  http.get('/api/entries/:slug/links', () => HttpResponse.json(links)),
  http.get('/api/entries/:slug', ({ params }) =>
    HttpResponse.json({
      slug: params.slug,
      frontmatter: { id: params.slug, date: '2026-10-03T11:00', type: 'adr', title: 'Decided', tags: [], author: '' },
      body: `Body of ${params.slug}`,
    }),
  ),
);
beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

async function renderAt(path: string) {
  const history = createMemoryHistory({ initialEntries: [path] });
  const router = createAppRouter(history);
  render(
    <Providers queryClient={createAppQueryClient()}>
      <RouterProvider router={router} />
    </Providers>,
  );
  await router.load();
  return { router };
}

const drawer = () => screen.findByRole('complementary', { name: 'Context drawer' });

describe('context drawer', () => {
  it('lists source events as links with their dates, and orphans as plain text', async () => {
    links = {
      sourceEvents: [
        { slug: 'evt-a', found: true, title: 'First event', date: '2026-10-01T09:00' },
        { slug: 'gone-slug', found: false },
      ],
      referencedIn: [],
      brokenLinks: [],
    };
    await renderAt(`/entries/${SLUG}`);
    const panel = within(await drawer());

    const link = await panel.findByRole('link', { name: 'First event' });
    expect(link).toHaveAttribute('href', '/entries/evt-a');
    expect(panel.getByText('2026-10-01')).toBeInTheDocument();

    expect(panel.getByText('gone-slug')).toBeInTheDocument();
    expect(panel.queryByRole('link', { name: /gone-slug/ })).not.toBeInTheDocument();
    expect(panel.getByText('file not found')).toBeInTheDocument();
    expect(panel.getByRole('heading', { name: 'Source Events' })).toBeInTheDocument();
  });

  it('lists the artifacts that reference an event', async () => {
    links = {
      sourceEvents: [],
      referencedIn: [
        { slug: 'adr-1', date: '2026-10-03T11:00', type: 'adr', title: 'Decided', tags: [], author: '', archived: false, cites: true },
      ],
      brokenLinks: [],
    };
    await renderAt('/entries/evt-a');
    const panel = within(await drawer());
    expect(await panel.findByRole('heading', { name: 'Referenced In' })).toBeInTheDocument();
    expect(panel.getByRole('link', { name: 'Decided' })).toHaveAttribute('href', '/entries/adr-1');
  });

  it('shows empty-state messages when there are no links', async () => {
    links = { sourceEvents: [], referencedIn: [], brokenLinks: [] };
    await renderAt(`/entries/${SLUG}`);
    const panel = within(await drawer());
    expect(await panel.findByText('No source events.')).toBeInTheDocument();
    expect(panel.getByText('Not referenced anywhere.')).toBeInTheDocument();
  });

  it('closes and reopens without removing the document zone', async () => {
    links = { sourceEvents: [], referencedIn: [], brokenLinks: [] };
    await renderAt(`/entries/${SLUG}`);
    await drawer();

    await userEvent.click(screen.getByRole('button', { name: 'Close context drawer' }));
    expect(screen.queryByRole('complementary')).not.toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Document' })).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Context' }));
    expect(await drawer()).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Document' })).toBeInTheDocument();
  });

  describe('following a drawer link while editing', () => {
    async function startEditing() {
      links = {
        sourceEvents: [{ slug: 'evt-a', found: true, title: 'First event', date: '2026-10-01T09:00' }],
        referencedIn: [],
        brokenLinks: [],
      };
      await renderAt(`/entries/${SLUG}`);
      await userEvent.click(await screen.findByRole('button', { name: 'Edit' }));
      const editor = await screen.findByRole('textbox', { name: 'Editor' });
      expect(editor).toHaveValue(`Body of ${SLUG}`);
      return editor;
    }
    const followLink = async () =>
      userEvent.click(await within(await drawer()).findByRole('link', { name: 'First event' }));

    it('leaves edit mode without asking when nothing was changed', async () => {
      await startEditing();
      await followLink();
      expect(await screen.findByText('Body of evt-a')).toBeInTheDocument();
      expect(screen.queryByRole('textbox', { name: 'Editor' })).not.toBeInTheDocument();
    });

    it('asks before discarding unsaved changes, and keeps editing on request', async () => {
      const editor = await startEditing();
      await userEvent.type(editor, '!!');
      await followLink();

      expect(await screen.findByText('Discard your unsaved changes?')).toBeInTheDocument();
      for (const name of ['Save', 'Cancel', 'Edit']) {
        expect(screen.queryByRole('button', { name })).not.toBeInTheDocument();
      }
      await userEvent.click(screen.getByRole('button', { name: 'Keep editing' }));
      expect(screen.getByRole('button', { name: 'Save' })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Cancel' })).toBeInTheDocument();
      expect(screen.queryByText('Discard your unsaved changes?')).not.toBeInTheDocument();
      expect(screen.getByRole('textbox', { name: 'Editor' })).toHaveValue(`Body of ${SLUG}!!`);
    });

    it('opens the other entry, in reading mode, once the discard is confirmed', async () => {
      const editor = await startEditing();
      await userEvent.type(editor, '!!');
      await followLink();

      await userEvent.click(await screen.findByRole('button', { name: 'Discard' }));
      expect(await screen.findByText('Body of evt-a')).toBeInTheDocument();
      expect(screen.queryByRole('textbox', { name: 'Editor' })).not.toBeInTheDocument();
      expect(screen.queryByText('Discard your unsaved changes?')).not.toBeInTheDocument();
    });
  });

  it('is absent from the library', async () => {
    links = { sourceEvents: [], referencedIn: [], brokenLinks: [] };
    await renderAt('/');
    expect(await screen.findByRole('region', { name: 'Library' })).toBeInTheDocument();
    expect(screen.queryByRole('complementary')).not.toBeInTheDocument();
  });
});
