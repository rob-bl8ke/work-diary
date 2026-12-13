import { render, screen, waitFor, within } from '@testing-library/react';
import { createMemoryHistory, RouterProvider } from '@tanstack/react-router';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createAppRouter } from './router';
import { createAppQueryClient, Providers } from './providers';

vi.mock('./BodyEditor', () => ({
  default: ({ value, onChange }: { value: string; onChange: (v: string) => void }) => (
    <textarea aria-label="Editor" value={value} onChange={(e) => onChange(e.target.value)} />
  ),
}));

const SLUG = '2026-10-03T1100-queue-outage';
const STARTER = '2026-10-01T0900-incident-review';
const BARE = '2026-10-01T0901-retro';

interface Entry {
  type: string;
  title: string;
  guidance?: string;
  archived?: boolean;
}

let entries: Record<string, Entry>;
let configured: boolean;
let saves: { slug: string; guidance: string }[];
let bodyWrites: number;
let failSave: boolean;

function response(slug: string) {
  const { type, title, guidance, archived = false } = entries[slug];
  return {
    slug,
    frontmatter: { id: slug, date: '2026-10-03T11:00', type, title, tags: [], author: '', 'enhance-instruction': guidance },
    body: 'Live body',
    archived,
  };
}

const server = setupServer(
  http.get('/api/entries/:slug/assets', () => HttpResponse.json([])),
  http.get('/api/entries/:slug/file', () => HttpResponse.json({ path: '/diary/entry.md' })),
  http.get('/api/ai/status', () => HttpResponse.json({ configured })),
  http.post('/api/ai/enhance/:slug', () =>
    new HttpResponse('data: {"text":"Better"}\n\nevent: done\ndata: {}\n\n', {
      headers: { 'Content-Type': 'text/event-stream' },
    }),
  ),
  http.get('/api/entries/:slug/links', () => HttpResponse.json({ sourceEvents: [], referencedIn: [], brokenLinks: [] })),
  http.get('/api/entries/:slug/snapshots', () => HttpResponse.json([])),
  http.get('/api/entries/:slug/delete-check', () => HttpResponse.json({ referrers: [], snapshotCount: 0, imageCount: 0 })),
  http.delete('/api/entries/:slug', () => new HttpResponse(null, { status: 204 })),
  http.put('/api/entries/:slug/guidance', async ({ params, request }) => {
    if (failSave) return new HttpResponse(null, { status: 500 });
    const slug = params.slug as string;
    const { guidance } = (await request.json()) as { guidance: string };
    saves.push({ slug, guidance });
    entries[slug] = { ...entries[slug], guidance: guidance.trim() || undefined };
    return HttpResponse.json(response(slug));
  }),
  http.put('/api/entries/:slug', ({ params }) => {
    bodyWrites++;
    return HttpResponse.json(response(params.slug as string));
  }),
  http.get('/api/entries/:slug', ({ params }) => HttpResponse.json(response(params.slug as string))),
  http.get('/api/entries', () => HttpResponse.json([])),
  http.get('/api/search', ({ request }) => {
    const wanted = new URL(request.url).searchParams.get('type');
    const items = Object.entries(entries)
      .filter(([, e]) => wanted === 'starter' && e.type === 'starter')
      .map(([slug, e]) => ({ slug, date: '2026-10-01T09:00', type: e.type, title: e.title, tags: [], author: '', archived: false, snippet: '' }));
    return HttpResponse.json({ items, total: items.length });
  }),
  http.get('/api/facets', () => HttpResponse.json({ tags: [], types: [] })),
);

beforeAll(() => {
  server.listen({ onUnhandledRequest: 'error' });
  // jsdom's AbortSignal is not the one Node's fetch expects, so passing `signal` throws.
  const patched = globalThis.fetch;
  globalThis.fetch = (input, init) => patched(input, init && { ...init, signal: undefined });
});
beforeEach(() => {
  entries = {
    [SLUG]: { type: 'note', title: 'Queue outage', guidance: 'Keep it blameless.' },
    [STARTER]: { type: 'starter', title: 'Incident review', guidance: 'This is an incident review.' },
    [BARE]: { type: 'starter', title: 'Retro' },
  };
  configured = true;
  saves = [];
  bodyWrites = 0;
  failSave = false;
});
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

async function open(slug = SLUG) {
  const router = createAppRouter(createMemoryHistory({ initialEntries: [`/entries/${slug}`] }));
  render(
    <Providers queryClient={createAppQueryClient()}>
      <RouterProvider router={router} />
    </Providers>,
  );
  await router.load();
  await screen.findByText('Live body');
  return router;
}

const drawer = () => within(screen.getByRole('complementary', { name: 'Context drawer' }));
const field = () => drawer().findByRole('textbox', { name: 'Guidance' });
const saveButton = () => drawer().getByRole('button', { name: 'Save guidance' });
const enhanceButton = () => drawer().findByRole('button', { name: 'Enhance' });
const unfold = () => userEvent.click(drawer().getByText('Guidance', { selector: 'summary span' }));

async function retype(text: string) {
  const box = await field();
  await userEvent.clear(box);
  if (text) await userEvent.type(box, text);
}

const goToLibrary = () =>
  userEvent.click(within(screen.getByRole('navigation', { name: 'Navigation' })).getByRole('link', { name: 'Library' }));
const COPY = 'Copy guidance from starter';
const PICK = 'Starter to copy guidance from';
const prompt = () => screen.queryByText('Discard your unsaved guidance?');

describe('Guidance', () => {
  it.each([SLUG, STARTER])('is shown folded away, holding what is saved: %s', async (slug) => {
    await open(slug);

    const box = await field();
    expect(box).toHaveValue(entries[slug].guidance);
    expect(box.closest('details')).not.toHaveAttribute('open');
    await unfold();
    expect(box.closest('details')).toHaveAttribute('open');
  });

  it.each(['template', 'event', 'snapshot', 'runbook'])('is not offered on type %s', async (type) => {
    entries[SLUG].type = type;
    await open();
    if (type === 'template') await enhanceButton();

    expect(drawer().queryByRole('textbox', { name: 'Guidance' })).not.toBeInTheDocument();
  });

  it('is saved on request, leaving the body alone', async () => {
    await open();
    await unfold();
    expect(saveButton()).toBeDisabled();

    await retype('Be brief.');
    expect(saves).toEqual([]);
    await userEvent.click(saveButton());

    await waitFor(() => expect(saveButton()).toBeDisabled());
    expect(await field()).toHaveValue('Be brief.');
    expect(saves).toEqual([{ slug: SLUG, guidance: 'Be brief.' }]);
    expect(bodyWrites).toBe(0);
  });

  it('is removed by saving it empty', async () => {
    await open();
    await unfold();
    await retype('');
    await userEvent.click(saveButton());

    await waitFor(() => expect(saveButton()).toBeDisabled());
    expect(saves).toEqual([{ slug: SLUG, guidance: '' }]);
    expect(await field()).toHaveValue('');
  });

  it('keeps the text and says so when it cannot be saved', async () => {
    failSave = true;
    await open();
    await unfold();
    await retype('Be brief.');
    await userEvent.click(saveButton());

    expect(await drawer().findByRole('alert')).toHaveTextContent('Could not save the guidance.');
    expect(await field()).toHaveValue('Be brief.');
    expect(saveButton()).toBeEnabled();
  });

  it('is read-only on an archived artifact', async () => {
    entries[SLUG].archived = true;
    await open();
    await unfold();

    expect(await field()).toHaveAttribute('readonly');
    expect(saveButton()).toBeDisabled();
  });

  it('cannot be copied from a starter into an archived artifact', async () => {
    entries[SLUG].archived = true;
    entries[SLUG].guidance = undefined;
    await open();
    await unfold();

    expect(await drawer().findByRole('button', { name: COPY })).toBeDisabled();
    expect(drawer().getByRole('combobox', { name: PICK })).toBeDisabled();
  });

  it('can be read and written with no AI provider, Enhance staying disabled', async () => {
    configured = false;
    await open();
    await unfold();
    await retype('Be brief.');
    await userEvent.click(saveButton());

    await waitFor(() => expect(saves).toHaveLength(1));
    await waitFor(() => expect(saveButton()).toBeDisabled());
    expect(await enhanceButton()).toBeDisabled();
    expect(await enhanceButton()).toHaveAccessibleDescription('Configure AI in .env to enable');
  });

  it('is there even when the AI status cannot be read', async () => {
    server.use(http.get('/api/ai/status', () => new HttpResponse(null, { status: 500 })));
    await open();

    expect(await field()).toHaveValue('Keep it blameless.');
  });
});

describe('unsaved guidance', () => {
  it('disables Enhance until it is saved', async () => {
    await open();
    expect(await enhanceButton()).toBeEnabled();
    await unfold();

    await retype('Be brief.');

    expect(await enhanceButton()).toBeDisabled();
    expect(await enhanceButton()).toHaveAccessibleDescription('Save the guidance to enhance');
    await userEvent.click(saveButton());
    await waitFor(async () => expect(await enhanceButton()).toBeEnabled());
  });

  it('is no longer unsaved once typed back to what is saved', async () => {
    await open();
    await unfold();
    await retype('Be brief.');
    await retype('Keep it blameless.');

    expect(await enhanceButton()).toBeEnabled();
    expect(saveButton()).toBeDisabled();
  });

  it('disables Regenerate on a reply already there', async () => {
    await open();
    await userEvent.click(await enhanceButton());
    const regenerate = await drawer().findByRole('button', { name: 'Regenerate' });
    await unfold();
    await retype('Be brief.');

    expect(regenerate).toBeDisabled();
  });

  it('is asked about on leaving the entry, and kept or discarded as answered', async () => {
    const router = await open();
    await unfold();
    await retype('Be brief.');

    await goToLibrary();
    await userEvent.click(await drawer().findByRole('button', { name: 'Keep editing' }));
    expect(router.state.location.pathname).toBe(`/entries/${SLUG}`);
    expect(prompt()).not.toBeInTheDocument();
    expect(await field()).toHaveValue('Be brief.');

    await goToLibrary();
    await userEvent.click(await drawer().findByRole('button', { name: 'Discard' }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/'));
    expect(saves).toEqual([]);

    await router.navigate({ to: '/entries/$slug', params: { slug: SLUG } });
    await waitFor(async () => expect(await field()).toHaveValue('Keep it blameless.'));
  });

  it('outlives closing the drawer, which opens again to ask on leaving', async () => {
    const router = await open();
    await unfold();
    await retype('Be brief.');
    await userEvent.click(drawer().getByRole('button', { name: 'Close context drawer' }));

    await goToLibrary();

    expect(await screen.findByText('Discard your unsaved guidance?')).toBeInTheDocument();
    expect(router.state.location.pathname).toBe(`/entries/${SLUG}`);
    expect(await field()).toHaveValue('Be brief.');
    expect((await field()).closest('details')).toHaveAttribute('open');
  });

  it('opens the drawer again for a second try at leaving, if it was closed on the question', async () => {
    await open();
    await unfold();
    await retype('Be brief.');
    await goToLibrary();
    await userEvent.click(await drawer().findByRole('button', { name: 'Close context drawer' }));
    expect(screen.queryByRole('complementary', { name: 'Context drawer' })).not.toBeInTheDocument();

    await goToLibrary();

    expect(await screen.findByText('Discard your unsaved guidance?')).toBeInTheDocument();
  });

  // The two questions come one after the other, in either order.
  it.each(['body first', 'guidance first'])('is not lost by staying for the body, edited %s', async (order) => {
    const router = await open();
    await unfold();
    const editBody = async () => {
      await userEvent.click(screen.getByRole('button', { name: 'Edit' }));
      await userEvent.type(await screen.findByRole('textbox', { name: 'Editor' }), ' More.');
    };
    if (order === 'body first') await editBody();
    await retype('Be brief.');
    if (order === 'guidance first') await editBody();

    await goToLibrary();
    // Discards the guidance whenever asked, and keeps the body.
    const answer = async () => {
      const body = screen.queryByText('Discard your unsaved changes?');
      if (body) return userEvent.click(within(body.parentElement!).getByRole('button', { name: 'Keep editing' }));
      return userEvent.click(within(prompt()!.parentElement!).getByRole('button', { name: 'Discard' }));
    };
    const asked = () => screen.queryByText('Discard your unsaved changes?') ?? prompt();
    await waitFor(() => expect(asked()).toBeInTheDocument());
    const first = asked()!.textContent;
    await answer();
    if (first === 'Discard your unsaved guidance?') {
      await screen.findByText('Discard your unsaved changes?');
      await answer();
    }

    await waitFor(() => expect(asked()).not.toBeInTheDocument());
    expect(router.state.location.pathname).toBe(`/entries/${SLUG}`);
    expect(await field()).toHaveValue('Be brief.');
  });

  it('goes on its way when a save under way finishes during the question', async () => {
    let finish = () => {};
    server.use(
      http.put('/api/entries/:slug/guidance', async () => {
        await new Promise<void>((resolve) => (finish = resolve));
        return HttpResponse.json(response(SLUG));
      }),
    );
    const router = await open();
    await unfold();
    await retype('Be brief.');
    await userEvent.click(saveButton());
    await goToLibrary();
    await screen.findByText('Discard your unsaved guidance?');

    finish();

    await waitFor(() => expect(router.state.location.pathname).toBe('/'));
  });

  it('can be thrown away on an artifact archived meanwhile', async () => {
    await open();
    await unfold();
    await retype('Be brief.');
    server.use(
      http.post('/api/entries/:slug/archive', () => {
        entries[SLUG].archived = true;
        return HttpResponse.json(response(SLUG));
      }),
    );
    await userEvent.click(screen.getByRole('button', { name: 'More actions' }));
    await userEvent.click(within(screen.getByRole('group', { name: 'Actions' })).getByRole('button', { name: 'Archive' }));

    await userEvent.click(await drawer().findByRole('button', { name: 'Discard edits' }));

    expect(await field()).toHaveValue('Keep it blameless.');
  });

  it('does not stand in the way of leaving once saved', async () => {
    const router = await open();
    await unfold();
    await retype('Be brief.');
    await userEvent.click(saveButton());
    await waitFor(() => expect(saveButton()).toBeDisabled());

    await goToLibrary();

    await waitFor(() => expect(router.state.location.pathname).toBe('/'));
  });

  it('is not asked about when the entry is deleted', async () => {
    const router = await open();
    await unfold();
    await retype('Be brief.');
    await userEvent.click(screen.getByRole('button', { name: 'More actions' }));
    await userEvent.click(within(screen.getByRole('group', { name: 'Actions' })).getByRole('button', { name: 'Delete' }));
    await userEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Delete' }));

    await waitFor(() => expect(router.state.location.pathname).toBe('/'));
    expect(prompt()).not.toBeInTheDocument();
  });
});

describe('Copy guidance from a starter', () => {
  async function copy(title: string) {
    await drawer().findByRole('option', { name: title });
    await userEvent.selectOptions(drawer().getByRole('combobox', { name: PICK }), title);
    await userEvent.click(drawer().getByRole('button', { name: COPY }));
  }

  // A note made from a starter has its guidance already, so the way to get it is for notes without.
  beforeEach(() => {
    entries[SLUG].guidance = undefined;
  });

  it('is offered, with what it does, on a note with no guidance', async () => {
    await open();
    await unfold();

    expect(await drawer().findByRole('button', { name: COPY })).toBeDisabled();
    expect(drawer().getByText(/Nothing is saved until you save/)).toBeInTheDocument();
  });

  it('is not offered on a note that has guidance, and is again once the field is cleared', async () => {
    entries[SLUG].guidance = 'Keep it blameless.';
    await open();
    await unfold();
    await field();

    expect(drawer().queryByRole('button', { name: COPY })).not.toBeInTheDocument();
    expect(drawer().queryByRole('combobox', { name: PICK })).not.toBeInTheDocument();
    await retype('');
    expect(await drawer().findByRole('button', { name: COPY })).toBeInTheDocument();
  });

  it('goes once copied, as the field then has guidance', async () => {
    await open();
    await unfold();
    await copy('Incident review');

    await waitFor(() => expect(drawer().queryByRole('button', { name: COPY })).not.toBeInTheDocument());
  });

  it("fills the field with the chosen starter's guidance and saves nothing", async () => {
    await open();
    await unfold();
    await copy('Incident review');

    await waitFor(async () => expect(await field()).toHaveValue('This is an incident review.'));
    expect(saves).toEqual([]);
    expect(bodyWrites).toBe(0);
    expect(saveButton()).toBeEnabled();
  });

  it('leaves the field alone, saying why, when the starter has no guidance', async () => {
    await open();
    await unfold();
    await copy('Retro');

    expect(await drawer().findByText('That starter has no guidance.')).toBeInTheDocument();
    expect(await field()).toHaveValue('');
  });

  it('says so when the starter cannot be read', async () => {
    await open();
    await unfold();
    await drawer().findByRole('option', { name: 'Retro' });
    server.use(http.get('/api/entries/:slug', () => new HttpResponse(null, { status: 404 })));
    await copy('Retro');

    expect(await drawer().findByRole('alert')).toHaveTextContent('Could not read that starter.');
  });

  it('is not offered on a starter', async () => {
    await open(STARTER);
    await unfold();

    expect(drawer().queryByRole('button', { name: COPY })).not.toBeInTheDocument();
  });
});
