import { render, screen, within, waitFor } from '@testing-library/react';
import { createMemoryHistory, RouterProvider, type RouterHistory } from '@tanstack/react-router';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { CreateEntryDto, EntryResponseDto, EntrySummaryDto } from '@work-diary/shared';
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
/** The starters the API has, archived ones left out as it leaves them out unless asked. */
let starters: EntrySummaryDto[] = [];
let searches: string[] = [];

const starter = (slug: string, title: string): EntrySummaryDto => ({
  slug, date: '2026-10-01T09:00', type: 'starter', title, tags: [], author: '', archived: false,
});
const INCIDENT = '2026-10-01T0900-incident-review';

const server = setupServer(
  http.get('/api/entries', () => HttpResponse.json([])),
  http.get('/api/search', ({ request }) => {
    searches.push(new URL(request.url).search);
    return HttpResponse.json({ items: starters.map((s) => ({ ...s, snippet: '' })), total: starters.length });
  }),
  http.get('/api/entries/:slug', () => HttpResponse.json(created)),
  http.post('/api/entries', async ({ request }) => {
    const dto = (await request.json()) as CreateEntryDto;
    posts.push(dto);
    created = {
      slug: SLUG,
      frontmatter: { id: SLUG, date: '2026-10-02T14:30', type: dto.type, title: dto.title, tags: dto.tags ?? [], author: '' } as EntryResponseDto['frontmatter'],
      body: dto.starter ? '## What happened' : '',
      archived: false,
    };
    return HttpResponse.json(created, { status: 201 });
  }),
);
beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
afterEach(() => {
  localStorage.clear();
  server.resetHandlers();
  posts = [];
  starters = [];
  searches = [];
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
    created = { slug: SLUG, frontmatter: { id: SLUG, date: '2026-10-02T14:30', type: 'note', title: 'T', tags: [], author: '' }, body: '', archived: false };
    await renderAt(`/entries/${SLUG}`);
    await screen.findByRole('region', { name: 'Document' });
    expect(await openModal()).toBeInTheDocument();
  });

  it('offers Event, Note, Starter and Template, and no other types', async () => {
    await renderAt('/');
    await openModal();
    const types = within(screen.getByRole('group', { name: 'Type (press E, N, S or T)' }));
    expect(types.getAllByRole('radio').map((radio) => radio.closest('label')?.textContent)).toEqual([
      'Event',
      'Note',
      'Starter',
      'Template',
    ]);
  });

  it('E, N, S, T pre-select the entry type', async () => {
    await renderAt('/');
    await openModal();
    for (const [key, name] of [['e', 'Event'], ['n', 'Note'], ['s', 'Starter'], ['t', 'Template']] as const) {
      await userEvent.keyboard(key);
      expect(screen.getByRole('radio', { name })).toBeChecked();
    }
  });

  it('keeps tags hidden until expanded, and offers no Service field', async () => {
    await renderAt('/');
    await openModal();
    expect(screen.queryByRole('group', { name: 'Tags' })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /more fields/i }));
    expect(screen.getByRole('group', { name: 'Tags' })).toBeInTheDocument();
    expect(screen.queryByLabelText('Service')).not.toBeInTheDocument();
  });

  it('submits, closes, and opens the new entry in the editor', async () => {
    const router = await renderAt('/');
    await openModal();
    await userEvent.keyboard('e');
    await userEvent.type(screen.getByLabelText('Title'), 'Chose Postgres');
    await userEvent.click(screen.getByRole('button', { name: /more fields/i }));
    await userEvent.click(screen.getByRole('button', { name: 'Add tag' }));
    await userEvent.type(screen.getByRole('combobox', { name: 'New tag' }), 'db, infra');
    await userEvent.click(screen.getByRole('button', { name: 'Create' }));

    expect(await screen.findByRole('textbox', { name: 'Editor' })).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(posts).toEqual([{ type: 'event', title: 'Chose Postgres', tags: ['db', 'infra'] }]);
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

  it('creates a starter and opens it ready to write', async () => {
    const router = await renderAt('/');
    await openModal();
    await userEvent.keyboard('s');
    await userEvent.type(screen.getByLabelText('Title'), 'Incident review');
    await userEvent.click(screen.getByRole('button', { name: 'Create' }));

    expect(await screen.findByRole('textbox', { name: 'Editor' })).toHaveValue('');
    expect(posts).toEqual([{ type: 'starter', title: 'Incident review' }]);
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
    created = { slug: 'other', frontmatter: { id: 'other', date: '2026-10-02T14:30', type: 'note', title: 'Other', tags: [], author: '' }, body: 'Other body', archived: false };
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

describe('quick capture starter choice', () => {
  const choice = () => screen.getByRole('combobox', { name: 'Start from' });
  const pick = async (title: string) => {
    await screen.findByRole('option', { name: title });
    await userEvent.selectOptions(choice(), title);
  };

  it('offers the starters that are not archived to a note, with none chosen', async () => {
    starters = [starter(INCIDENT, 'Incident review'), starter('2026-10-01T0901-retro', 'Retro')];
    await renderAt('/');
    await openModal();

    await screen.findByRole('option', { name: 'Retro' });
    expect(screen.getAllByRole('option').map((o) => o.textContent)).toEqual(['None', 'Incident review', 'Retro']);
    expect(choice()).toHaveDisplayValue('None');
    expect(searches).toEqual(['?type=starter']);
  });

  it('creates a note from the chosen starter and opens it in the editor', async () => {
    starters = [starter(INCIDENT, 'Incident review')];
    await renderAt('/');
    await openModal();
    await userEvent.type(screen.getByLabelText('Title'), 'Queue outage');
    await pick('Incident review');
    await userEvent.click(screen.getByRole('button', { name: 'Create' }));

    expect(await screen.findByRole('textbox', { name: 'Editor' })).toHaveValue('## What happened');
    expect(posts).toEqual([{ type: 'note', title: 'Queue outage', starter: INCIDENT }]);
  });

  it('creates a plain note when the choice is put back to none', async () => {
    starters = [starter(INCIDENT, 'Incident review')];
    await renderAt('/');
    await openModal();
    await pick('Incident review');
    await userEvent.selectOptions(choice(), 'None');
    await userEvent.type(screen.getByLabelText('Title'), 'Plain');
    await userEvent.click(screen.getByRole('button', { name: 'Create' }));

    await screen.findByRole('textbox', { name: 'Editor' });
    expect(posts).toEqual([{ type: 'note', title: 'Plain' }]);
  });

  it('is offered to a note only, and is not sent with another type', async () => {
    starters = [starter(INCIDENT, 'Incident review')];
    await renderAt('/');
    await openModal();
    await pick('Incident review');
    await userEvent.click(screen.getByRole('radio', { name: 'Event' }));
    expect(screen.queryByRole('combobox', { name: 'Start from' })).not.toBeInTheDocument();

    await userEvent.type(screen.getByLabelText('Title'), 'Standup');
    await userEvent.click(screen.getByRole('button', { name: 'Create' }));
    await screen.findByRole('textbox', { name: 'Editor' });
    expect(posts).toEqual([{ type: 'event', title: 'Standup' }]);
  });

  it('keeps letters typed on the choice from changing the type', async () => {
    starters = [starter(INCIDENT, 'Incident review')];
    await renderAt('/');
    await openModal();
    choice().focus();
    await userEvent.keyboard('e');

    expect(screen.getByRole('radio', { name: 'Note' })).toBeChecked();
  });

  it('lists the starters afresh each time it opens', async () => {
    await renderAt('/');
    await openModal();
    await waitFor(() => expect(searches).toHaveLength(1));
    await userEvent.keyboard('{Escape}');

    // Written since, perhaps outside the app.
    starters = [starter(INCIDENT, 'Incident review')];
    await openModal();
    expect(await screen.findByRole('option', { name: 'Incident review' })).toBeInTheDocument();
  });

  it('says so when the chosen starter has gone by the time of creating', async () => {
    starters = [starter(INCIDENT, 'Incident review')];
    server.use(
      http.post('/api/entries', () => {
        // Archived since it was listed.
        starters = [];
        return new HttpResponse(null, { status: 400 });
      }),
    );
    await renderAt('/');
    await openModal();
    await userEvent.type(screen.getByLabelText('Title'), 'Queue outage');
    await pick('Incident review');
    await userEvent.click(screen.getByRole('button', { name: 'Create' }));

    expect(await screen.findByText('The chosen starter is no longer available.')).toHaveAttribute('role', 'alert');
    expect(choice()).toHaveDisplayValue('None');
  });

  it('says so when the starters cannot be listed, and still creates a note', async () => {
    server.use(http.get('/api/search', () => new HttpResponse(null, { status: 500 })));
    await renderAt('/');
    await openModal();
    expect(await screen.findByRole('alert', {}, { timeout: 5000 })).toHaveTextContent('Could not load starters.');

    await userEvent.type(screen.getByLabelText('Title'), 'Plain');
    await userEvent.click(screen.getByRole('button', { name: 'Create' }));
    await screen.findByRole('textbox', { name: 'Editor' });
    expect(posts).toEqual([{ type: 'note', title: 'Plain' }]);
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
