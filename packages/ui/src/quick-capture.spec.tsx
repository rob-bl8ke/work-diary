import { render, screen } from '@testing-library/react';
import { createMemoryHistory, RouterProvider, type RouterHistory } from '@tanstack/react-router';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { CreateEntryDto, EntryResponseDto } from '@work-diary/shared';
import { createAppRouter } from './router';
import { createAppQueryClient, Providers } from './providers';

vi.mock('./BodyEditor', () => ({
  default: ({ value, onChange }: { value: string; onChange: (v: string) => void }) => (
    <textarea aria-label="Editor" value={value} onChange={(e) => onChange(e.target.value)} />
  ),
}));

const SLUG = '2026-10-02T1430-chose-postgres';
let posts: CreateEntryDto[] = [];
let created: EntryResponseDto;

const server = setupServer(
  http.get('/api/entries', () => HttpResponse.json([])),
  http.get('/api/entries/:slug', () => HttpResponse.json(created)),
  http.post('/api/entries', async ({ request }) => {
    const dto = (await request.json()) as CreateEntryDto;
    posts.push(dto);
    created = {
      slug: SLUG,
      frontmatter: { id: SLUG, date: '2026-10-02T14:30', type: dto.type, title: dto.title, tags: dto.tags ?? [], service: dto.service ?? '', author: '' } as EntryResponseDto['frontmatter'],
      body: '',
    };
    return HttpResponse.json(created, { status: 201 });
  }),
);
beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
afterEach(() => {
  localStorage.clear();
  server.resetHandlers();
  posts = [];
});
afterAll(() => server.close());

async function renderApp(history: RouterHistory) {
  const router = createAppRouter(history);
  const view = render(
    <Providers queryClient={createAppQueryClient()}>
      <RouterProvider router={router} />
    </Providers>,
  );
  await router.load();
  return { router, unmount: view.unmount };
}

const renderAt = async (path: string) => (await renderApp(createMemoryHistory({ initialEntries: [path] }))).router;

const openModal = async () => {
  await userEvent.keyboard('{Alt>}n{/Alt}');
  return screen.findByRole('dialog', { name: 'Quick capture' });
};

async function capture(title: string) {
  await openModal();
  await userEvent.type(screen.getByLabelText('Title'), title);
  await userEvent.click(screen.getByRole('button', { name: 'Create' }));
  return screen.findByRole('textbox', { name: 'Editor' });
}

async function expectReadMode() {
  expect(await screen.findByRole('button', { name: 'Edit' })).toBeInTheDocument();
  expect(screen.queryByRole('textbox', { name: 'Editor' })).not.toBeInTheDocument();
}

describe('quick capture', () => {
  it('opens with Alt+N from the library', async () => {
    await renderAt('/');
    await screen.findByRole('region', { name: 'Library' });
    expect(await openModal()).toBeInTheDocument();
  });

  it('opens from the document view', async () => {
    created = { slug: SLUG, frontmatter: { id: SLUG, date: '2026-10-02T14:30', type: 'note', title: 'T', tags: [], service: '', author: '' }, body: '' };
    await renderAt(`/entries/${SLUG}`);
    await screen.findByRole('region', { name: 'Document' });
    expect(await openModal()).toBeInTheDocument();
  });

  it('E, A, P, N, T pre-select the entry type', async () => {
    await renderAt('/');
    await openModal();
    for (const [key, name] of [['e', 'Event'], ['a', 'ADR'], ['p', 'Plan'], ['n', 'Note'], ['t', 'Template']] as const) {
      await userEvent.keyboard(key);
      expect(screen.getByRole('radio', { name })).toBeChecked();
    }
  });

  it('keeps tags and service hidden until expanded', async () => {
    await renderAt('/');
    await openModal();
    expect(screen.queryByRole('group', { name: 'Tags' })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /more fields/i }));
    expect(screen.getByRole('group', { name: 'Tags' })).toBeInTheDocument();
    expect(screen.getByLabelText('Service')).toBeInTheDocument();
  });

  it('submits, closes, and opens the new entry in the editor', async () => {
    const router = await renderAt('/');
    await openModal();
    await userEvent.keyboard('e');
    await userEvent.type(screen.getByLabelText('Title'), 'Chose Postgres');
    await userEvent.click(screen.getByRole('button', { name: /more fields/i }));
    await userEvent.click(screen.getByRole('button', { name: 'Add tag' }));
    await userEvent.type(screen.getByRole('combobox', { name: 'New tag' }), 'db, infra');
    await userEvent.type(screen.getByLabelText('Service'), 'api');
    await userEvent.click(screen.getByRole('button', { name: 'Create' }));

    expect(await screen.findByRole('textbox', { name: 'Editor' })).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(posts).toEqual([{ type: 'event', title: 'Chose Postgres', tags: ['db', 'infra'], service: 'api' }]);
    expect(router.state.location.pathname).toBe(`/entries/${SLUG}`);
  });

  it('creates a template and opens it ready to write', async () => {
    const router = await renderAt('/');
    await openModal();
    await userEvent.click(screen.getByRole('radio', { name: 'Template' }));
    await userEvent.type(screen.getByLabelText('Title'), 'Release steps');
    await userEvent.click(screen.getByRole('button', { name: 'Create' }));

    expect(await screen.findByRole('textbox', { name: 'Editor' })).toHaveValue('');
    expect(posts).toEqual([{ type: 'template', title: 'Release steps' }]);
    expect(router.state.location.pathname).toBe(`/entries/${SLUG}`);
  });

  it('reopens the new entry in read mode on returning with Back', async () => {
    const router = await renderAt('/');
    await capture('Chose Postgres');
    await userEvent.click(screen.getByRole('link', { name: 'Settings' }));
    await screen.findByRole('button', { name: 'Change shortcut' });

    router.history.back();
    await expectReadMode();
  });

  it('reopens the new entry in read mode on returning with Forward', async () => {
    const router = await renderAt('/');
    await capture('Chose Postgres');
    router.history.back();
    await screen.findByRole('region', { name: 'Library' });

    router.history.forward();
    await expectReadMode();
  });

  it('shows the new entry in read mode after a reload', async () => {
    const history = createMemoryHistory({ initialEntries: ['/'] });
    const first = await renderApp(history);
    await capture('Chose Postgres');
    first.unmount();

    // A reload starts the app afresh on the same history entry.
    await renderApp(history);
    await expectReadMode();
  });

  it('lands in the editor when capturing from another document', async () => {
    created = { slug: 'other', frontmatter: { id: 'other', date: '2026-10-02T14:30', type: 'note', title: 'Other', tags: [], service: '', author: '' }, body: 'Other body' };
    await renderAt('/entries/other');
    await screen.findByText('Other body');

    expect(await capture('Chose Postgres')).toHaveValue('');
  });

  it('still asks before discarding unsaved changes made in the new entry', async () => {
    await renderAt('/');
    await userEvent.type(await capture('Chose Postgres'), 'half a thought');
    await userEvent.click(screen.getByRole('link', { name: 'Settings' }));

    expect(await screen.findByText('Discard your unsaved changes?')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Keep editing' }));
    expect(screen.getByRole('textbox', { name: 'Editor' })).toHaveValue('half a thought');
  });

  it('does not submit without a title', async () => {
    await renderAt('/');
    await openModal();
    expect(screen.getByRole('button', { name: 'Create' })).toBeDisabled();
  });

  it('Escape with an empty title closes silently', async () => {
    await renderAt('/');
    await openModal();
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('Escape with a title asks before discarding', async () => {
    await renderAt('/');
    await openModal();
    await userEvent.type(screen.getByLabelText('Title'), 'Half written');
    await userEvent.keyboard('{Escape}');
    expect(await screen.findByText('Discard this entry?')).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Keep editing' }));
    expect(screen.getByLabelText('Title')).toHaveValue('Half written');

    await userEvent.keyboard('{Escape}');
    await userEvent.click(await screen.findByRole('button', { name: 'Discard' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(posts).toEqual([]);
  });
});

describe('quick capture shortcut setting', () => {
  it('can be rebound in settings, and the new shortcut takes effect immediately', async () => {
    await renderAt('/settings');
    await userEvent.click(await screen.findByRole('button', { name: 'Change shortcut' }));
    await userEvent.keyboard('{Alt>}j{/Alt}');
    expect(await screen.findByText('Alt+J')).toBeInTheDocument();

    await userEvent.keyboard('{Alt>}j{/Alt}');
    expect(await screen.findByRole('dialog', { name: 'Quick capture' })).toBeInTheDocument();
  });

  it('refuses shortcuts the browser reserves', async () => {
    await renderAt('/settings');
    await userEvent.click(await screen.findByRole('button', { name: 'Change shortcut' }));
    await userEvent.keyboard('{Control>}n{/Control}');
    expect(await screen.findByRole('alert')).toHaveTextContent(/browser/i);
    expect(screen.getByText('Alt+N')).toBeInTheDocument();
  });

  it('resets to the default', async () => {
    localStorage.setItem('work-diary.shortcut.quick-capture', 'Alt+KeyJ');
    await renderAt('/settings');
    await userEvent.click(await screen.findByRole('button', { name: 'Reset to default' }));
    expect(await screen.findByText('Alt+N')).toBeInTheDocument();
  });
});

describe('quick capture cancel button', () => {
  it('closes straight away when the title is empty', async () => {
    await renderAt('/');
    await openModal();
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('asks before discarding a typed title', async () => {
    await renderAt('/');
    await openModal();
    await userEvent.type(screen.getByLabelText('Title'), 'Half written');
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(await screen.findByText('Discard this entry?')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Discard' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
});

describe('settings navigation link', () => {
  it('is marked as current on the settings page only', async () => {
    await renderAt('/settings');
    expect(await screen.findByRole('link', { name: 'Settings' })).toHaveAttribute('aria-current', 'page');
  });

  it('is not marked as current elsewhere', async () => {
    await renderAt('/');
    expect(await screen.findByRole('link', { name: 'Settings' })).not.toHaveAttribute('aria-current');
  });
});
