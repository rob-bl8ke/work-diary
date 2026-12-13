import { render, screen, waitFor, within } from '@testing-library/react';
import { createMemoryHistory, RouterProvider } from '@tanstack/react-router';
import userEvent from '@testing-library/user-event';
import { delay, http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  normaliseTag,
  reconcileTags,
  type CreateEntryDto,
  type EntryResponseDto,
  type FacetsDto,
  type UpdateEntryDto,
  type SearchResponseDto,
  type UpdateTagsDto,
} from '@work-diary/shared';
import { createAppRouter } from './router';
import { createAppQueryClient, Providers } from './providers';

vi.mock('./BodyEditor', () => ({
  default: ({ value, onChange }: { value: string; onChange: (v: string) => void }) => (
    <textarea aria-label="Editor" value={value} onChange={(e) => onChange(e.target.value)} />
  ),
}));

const SLUG = '2026-10-02T1430-decided-on-react';
let stored: EntryResponseDto;
let tagPuts: string[][] = [];
let bodyPuts: UpdateEntryDto[] = [];
let posts: CreateEntryDto[] = [];
let listRequests = 0;

const entry = (type: string, tags: unknown) =>
  ({
    slug: SLUG,
    frontmatter: { id: SLUG, date: '2026-10-02T14:30', type, title: 'Decided on React', tags, author: '' },
    body: 'We chose React.',
    archived: false,
  }) as EntryResponseDto;

const summary = (slug: string, tags: string[]) => ({ slug, date: '2026-10-01T09:00', type: 'note', title: slug, tags, author: '', archived: false });
const OTHERS = [summary('one', ['frontend', 'testing']), summary('two', ['testing']), summary('three', ['Front End'])];
const library = () => [...OTHERS, { ...summary(SLUG, stored.frontmatter.tags), title: 'Decided on React' }];
/** What GET /api/facets reports for the library: only tags matter to these tests. */
function facets(): FacetsDto {
  const counts = new Map<string, number>();
  for (const { tags } of library()) {
    for (const tag of new Set(tags.map(normaliseTag))) counts.set(tag, (counts.get(tag) ?? 0) + 1);
  }
  const tags = [...counts]
    .map(([value, count]) => ({ value, count }))
    .sort((a, b) => b.count - a.count || a.value.localeCompare(b.value));
  return { tags, types: [] };
}

const server = setupServer(
  http.get('/api/entries/:slug/assets', () => HttpResponse.json([])),
  http.get('/api/entries', () => {
    listRequests++;
    return HttpResponse.json(library());
  }),
  http.get('/api/facets', () => HttpResponse.json(facets())),
  http.get('/api/search', () => {
    const items = library().map((summary) => ({ ...summary, snippet: '' }));
    return HttpResponse.json({ items, total: items.length } satisfies SearchResponseDto);
  }),
  http.get('/api/entries/:slug', () => HttpResponse.json(stored)),
  http.get('/api/entries/:slug/links', () => HttpResponse.json({ sourceEvents: [], referencedIn: [], brokenLinks: [] })),
  http.get('/api/entries/:slug/snapshots', () => HttpResponse.json([])),
  http.get('/api/ai/status', () => HttpResponse.json({ configured: false })),
  http.put('/api/entries/:slug/tags', async ({ request }) => {
    const { tags } = (await request.json()) as UpdateTagsDto;
    tagPuts.push(tags);
    await delay(10);
    const next = reconcileTags(stored.frontmatter.tags, tags);
    stored = { ...stored, frontmatter: { ...stored.frontmatter, tags: next } };
    return HttpResponse.json(stored);
  }),
  http.put('/api/entries/:slug', async ({ request }) => {
    const dto = (await request.json()) as UpdateEntryDto;
    bodyPuts.push(dto);
    stored = { ...stored, frontmatter: { ...stored.frontmatter, ...dto.frontmatter } as EntryResponseDto['frontmatter'], body: dto.body };
    return HttpResponse.json(stored);
  }),
  http.post('/api/entries', async ({ request }) => {
    const dto = (await request.json()) as CreateEntryDto;
    posts.push(dto);
    return HttpResponse.json(stored, { status: 201 });
  }),
);
beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
beforeEach(() => {
  stored = entry('adr', ['architecture', 'frontend']);
  tagPuts = [];
  bodyPuts = [];
  posts = [];
  listRequests = 0;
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
async function tagList() {
  return within(await documentZone()).findByRole('group', { name: 'Tags' });
}
const shownTags = (group: HTMLElement) => within(group).queryAllByRole('link').map((a) => a.textContent);
const expectTags = async (...tags: string[]) => {
  const group = await tagList();
  await waitFor(() => expect(shownTags(group)).toEqual(tags));
};
async function openBox() {
  await userEvent.click(within(await tagList()).getByRole('button', { name: 'Add tag' }));
  return screen.getByRole('combobox', { name: 'New tag' });
}
// Those of the tag suggestions: quick capture has a select with options of its own.
const options = () =>
  screen.queryAllByRole('listbox').flatMap((list) => within(list).queryAllByRole('option').map((o) => o.textContent));
/** Opens the library's Tags menu from the trigger reading the one tag filtered on, and returns its tags. */
async function openTagFilter(tag: string) {
  await userEvent.click(await screen.findByRole('button', { name: `Tags: ${tag}` }));
  return screen.getByRole('group', { name: 'Tags' });
}

describe('tags on a document', () => {
  it('shows them under the title', async () => {
    await renderAt();
    await expectTags('architecture', 'frontend');
  });

  it('removes one at once, without edit mode', async () => {
    await renderAt();
    await userEvent.click(within(await tagList()).getByRole('button', { name: 'Remove tag architecture' }));
    await expectTags('frontend');
    expect(tagPuts).toEqual([['frontend']]);
    expect(bodyPuts).toEqual([]);
  });

  it('adds with Enter or a comma, keeping the box open, and closes it on Escape', async () => {
    await renderAt();
    const box = await openBox();
    await userEvent.type(box, 'Front Door{Enter}');
    expect(box).toHaveValue('');
    await userEvent.type(box, 'API,');
    await expectTags('architecture', 'frontend', 'front-door', 'api');
    expect(box).toHaveFocus();

    await userEvent.type(box, 'unfinished{Escape}');
    expect(screen.queryByRole('combobox', { name: 'New tag' })).not.toBeInTheDocument();
    expect(within(await tagList()).getByRole('button', { name: 'Add tag' })).toHaveFocus();
    expect(stored.frontmatter.tags).toEqual(['architecture', 'frontend', 'front-door', 'api']);
  });

  it('adds several pasted at once', async () => {
    await renderAt();
    await userEvent.click(await openBox());
    await userEvent.paste('db, infra,');
    await expectTags('architecture', 'frontend', 'db', 'infra');
  });

  it('can be used by keyboard alone', async () => {
    await renderAt();
    const remove = within(await tagList()).getByRole('button', { name: 'Remove tag frontend' });
    remove.focus();
    await userEvent.keyboard('{Enter}');
    await expectTags('architecture');

    within(await tagList()).getByRole('button', { name: 'Add tag' }).focus();
    await userEvent.keyboard('{Enter}');
    await screen.findByRole('option', { name: /testing/ });
    await userEvent.keyboard('{ArrowDown}{Enter}');
    await expectTags('architecture', 'testing');
  });

  it('suggests existing tags with their usage counts, narrowing as you type', async () => {
    await renderAt();
    const box = await openBox();
    // "Front End" in a hand-written file counts as front-end; tags already on the document are left out.
    await waitFor(() => expect(options()).toEqual(['testing2', 'front-end1']));

    await userEvent.type(box, 'Front');
    expect(options()).toEqual(['front-end1', 'Create “front”']);

    await userEvent.click(screen.getByRole('option', { name: /front-end/ }));
    await expectTags('architecture', 'frontend', 'front-end');
    expect(box).toHaveValue('');
  });

  it('takes its suggestions from the tags in use, not the full entry list', async () => {
    await renderAt();
    await openBox();
    await waitFor(() => expect(options()).toEqual(['testing2', 'front-end1']));
    expect(listRequests).toBe(0);
  });

  it('refreshes the counts once a tag is removed or added', async () => {
    await renderAt();
    await openBox();
    await waitFor(() => expect(options()).toEqual(['testing2', 'front-end1']));

    // frontend was on this document and one other; now only the other.
    await userEvent.click(within(await tagList()).getByRole('button', { name: 'Remove tag frontend' }));
    await expectTags('architecture');
    const box = await openBox();
    await waitFor(() => expect(options()).toEqual(['testing2', 'front-end1', 'frontend1']));

    await userEvent.type(box, 'testing{Enter}{Escape}');
    await expectTags('architecture', 'testing');
    // Quick capture's box hides none of them.
    await userEvent.keyboard('{Alt>}n{/Alt}');
    const dialog = await screen.findByRole('dialog', { name: 'Quick capture' });
    await userEvent.click(within(dialog).getByRole('button', { name: /more fields/i }));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Add tag' }));
    await waitFor(() => expect(options()).toEqual(['testing3', 'architecture1', 'front-end1', 'frontend1']));
  });

  it('offers to create only a tag that does not exist yet', async () => {
    await renderAt();
    const box = await openBox();
    await userEvent.type(box, 'testing');
    await waitFor(() => expect(options()).toEqual(['testing2']));
    await userEvent.clear(box);
    await userEvent.type(box, 'New Thing');
    await userEvent.click(screen.getByRole('option', { name: 'Create “new-thing”' }));
    await expectTags('architecture', 'frontend', 'new-thing');
  });

  it('ignores a duplicate', async () => {
    await renderAt();
    await userEvent.type(await openBox(), 'Frontend{Enter}');
    await expectTags('architecture', 'frontend');
    expect(tagPuts).toEqual([]);
  });

  it('keeps a tag that was added to the file since the page loaded', async () => {
    await renderAt();
    await expectTags('architecture', 'frontend');
    stored = entry('adr', ['architecture', 'frontend', 'from-elsewhere']);

    await userEvent.type(await openBox(), 'mine{Enter}');

    await expectTags('architecture', 'frontend', 'from-elsewhere', 'mine');
  });

  it('re-adds a tag retyped before its removal has been saved', async () => {
    let release = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    server.use(
      http.put('/api/entries/:slug/tags', async ({ request }) => {
        const { tags } = (await request.json()) as UpdateTagsDto;
        tagPuts.push(tags);
        if (tagPuts.length === 1) await held;
        stored = { ...stored, frontmatter: { ...stored.frontmatter, tags } };
        return HttpResponse.json(stored);
      }),
    );
    await renderAt();
    const box = await openBox();
    await userEvent.click(within(await tagList()).getByRole('button', { name: 'Remove tag frontend' }));
    await userEvent.type(box.isConnected ? box : await openBox(), 'frontend{Enter}');
    release();
    await waitFor(() => expect(tagPuts).toEqual([['architecture'], ['architecture', 'frontend']]));
    await expectTags('architecture', 'frontend');
  });

  it('puts the suggestions away while the box is not in use', async () => {
    await renderAt();
    await userEvent.type(await openBox(), 'half');
    expect(options()).toEqual(['Create “half”']);
    await userEvent.click(screen.getByRole('heading', { level: 1 }));
    expect(options()).toEqual([]);
    expect(tagPuts).toEqual([]);
  });

  it('keeps an unsaved draft, and a later Save does not undo the change', async () => {
    await renderAt();
    await userEvent.click(await screen.findByRole('button', { name: 'Edit' }));
    await userEvent.type(await screen.findByRole('textbox', { name: 'Editor' }), ' Mostly.');

    await userEvent.type(await openBox(), 'testing{Enter}');
    await expectTags('architecture', 'frontend', 'testing');
    expect(screen.getByRole('textbox', { name: 'Editor' })).toHaveValue('We chose React. Mostly.');

    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    await screen.findByText('We chose React. Mostly.', { selector: 'p' });
    expect(bodyPuts).toEqual([{ frontmatter: {}, body: 'We chose React. Mostly.' }]);
    await expectTags('architecture', 'frontend', 'testing');
  });

  it('reports a failed save and shows what is on disk', async () => {
    server.use(
      http.put('/api/entries/:slug/tags', () => {
        // Say the file changed underneath, too.
        stored = entry('adr', ['on-disk']);
        return HttpResponse.json({}, { status: 500 });
      }),
    );
    await renderAt();
    await userEvent.type(await openBox(), 'nope{Enter}');
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not save your tags.');
    await expectTags('on-disk');
  });

  it('opens the library filtered to a clicked tag', async () => {
    const router = await renderAt();
    await userEvent.click(within(await tagList()).getByRole('link', { name: 'frontend' }));
    expect(await screen.findByRole('region', { name: 'Library' })).toBeInTheDocument();
    expect(router.state.location.search).toEqual({ tags: ['frontend'] });
  });

  it('links a tag written by hand under its normalised name, so the library filters on one tag', async () => {
    stored = entry('note', ['Front End']);
    const router = await renderAt();
    await userEvent.click(within(await tagList()).getByRole('link', { name: 'Front End' }));
    expect(router.state.location.search).toEqual({ tags: ['front-end'] });
    const filter = await openTagFilter('front-end');
    expect(within(filter).getAllByRole('button', { name: /^Remove tag/ }).map((b) => b.getAttribute('aria-label'))).toEqual([
      'Remove tag front-end',
    ]);
  });

  it('shows the change in the library and its filters without a reload', async () => {
    const router = await renderAt('/?q=react');
    await screen.findByRole('link', { name: /Decided on React/ });
    await router.navigate({ to: '/entries/$slug', params: { slug: SLUG } });
    await userEvent.type(await openBox(), 'brand-new{Enter}');
    await expectTags('architecture', 'frontend', 'brand-new');

    await userEvent.click(within(await tagList()).getByRole('link', { name: 'brand-new' }));
    const filter = await openTagFilter('brand-new');
    expect(within(filter).getByRole('button', { name: 'Remove tag brand-new' })).toBeInTheDocument();
    expect(await screen.findByRole('heading', { level: 2, name: 'Decided on React' })).toBeInTheDocument();
  });

  it('is editable on an event', async () => {
    stored = entry('event', []);
    await renderAt();
    await userEvent.type(await openBox(), 'x{Enter}');
    await expectTags('x');
  });

  it('is read-only on a snapshot', async () => {
    stored = entry('snapshot', ['architecture']);
    await renderAt();
    await expectTags('architecture');
    expect(within(await tagList()).queryByRole('button')).not.toBeInTheDocument();
  });

  it.each([
    ['a single value', 'solo', ['solo']],
    ['a number', [2026], ['2026']],
  ])('shows a hand-written tags field holding %s', async (_name, written, shown) => {
    stored = entry('note', written);
    await renderAt();
    await expectTags(...shown);
  });
});

describe('tags in quick capture', () => {
  async function openCapture() {
    await renderAt('/');
    await screen.findByRole('region', { name: 'Library' });
    await userEvent.keyboard('{Alt>}n{/Alt}');
    const dialog = await screen.findByRole('dialog', { name: 'Quick capture' });
    await userEvent.type(within(dialog).getByLabelText('Title'), 'New');
    await userEvent.click(within(dialog).getByRole('button', { name: /more fields/i }));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Add tag' }));
    return { dialog, box: within(dialog).getByRole('combobox', { name: 'New tag' }) };
  }

  it('uses the same input and normalisation, without submitting or closing the dialog', async () => {
    const { dialog, box } = await openCapture();
    await userEvent.type(box, 'Front End{Enter}front-end,db,gone{Enter}');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Remove tag gone' }));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Add tag' }));
    await userEvent.keyboard('{Escape}');
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(screen.queryByText('Discard this entry?')).not.toBeInTheDocument();
    expect(posts).toEqual([]);

    await userEvent.click(within(dialog).getByRole('button', { name: 'Create' }));
    await waitFor(() => expect(posts).toEqual([{ type: 'note', title: 'New', tags: ['front-end', 'db'] }]));
  });

  it('keeps a tag still being typed when Create is pressed', async () => {
    const { dialog, box } = await openCapture();
    await userEvent.type(box, 'infra');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Create' }));
    await waitFor(() => expect(posts).toEqual([{ type: 'note', title: 'New', tags: ['infra'] }]));
  });
});
