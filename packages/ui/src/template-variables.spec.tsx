import { cleanup, render, screen, within } from '@testing-library/react';
import { createMemoryHistory, RouterProvider } from '@tanstack/react-router';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { EntryResponseDto, UpdateEntryDto } from '@work-diary/shared';
import { createAppRouter } from './router';
import { createAppQueryClient, Providers } from './providers';

// Monaco needs a real browser; a textarea stands in for its value/onChange contract.
vi.mock('./BodyEditor', () => ({
  default: ({ value, onChange, delimiters }: { value: string; onChange: (v: string) => void; delimiters?: object }) => (
    <textarea aria-label="Editor" data-delimiters={JSON.stringify(delimiters)} value={value} onChange={(e) => onChange(e.target.value)} />
  ),
}));
// So does Mermaid.
vi.mock('./openMermaidFrame', () => ({ openMermaidFrame: async () => async () => '<svg/>' }));

const SLUG = '2026-10-02T1430-deploy';
let stored: EntryResponseDto;
let puts: UpdateEntryDto[];

const server = setupServer(
  http.get('/api/entries/:slug/assets', () => HttpResponse.json([])),
  http.get('/api/ai/status', () => HttpResponse.json({ configured: false })),
  http.get('/api/entries/:slug/links', () => HttpResponse.json({ sourceEvents: [], referencedIn: [], brokenLinks: [] })),
  http.get('/api/entries/:slug/snapshots', () => HttpResponse.json([])),
  http.get('/api/entries', () => HttpResponse.json([])),
  http.get('/api/facets', () => HttpResponse.json({ tags: [], types: [] })),
  http.get('/api/entries/:slug', () => HttpResponse.json(stored)),
  http.put('/api/entries/:slug', async ({ request }) => {
    const dto = (await request.json()) as UpdateEntryDto;
    puts.push(dto);
    // As the API does: a field sent empty is removed.
    const frontmatter = Object.fromEntries(
      Object.entries({ ...stored.frontmatter, ...dto.frontmatter }).filter(([name, value]) => !name.startsWith('delimiter-') || value !== ''),
    ) as unknown as EntryResponseDto['frontmatter'];
    stored = { ...stored, frontmatter, body: dto.body };
    return HttpResponse.json(stored);
  }),
);
beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
beforeEach(() => {
  puts = [];
});
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

function entryOf(type: string, body: string): EntryResponseDto {
  const frontmatter = { id: SLUG, date: '2026-10-02T14:30', type, title: 'Deploy', tags: [], author: '' };
  return { slug: SLUG, frontmatter: frontmatter as unknown as EntryResponseDto['frontmatter'], body, archived: false };
}

let router: ReturnType<typeof createAppRouter>;

async function open(body: string, type = 'template', fields: object = {}) {
  stored = entryOf(type, body);
  Object.assign(stored.frontmatter, fields);
  return show();
}

/** Loads the app afresh on whatever is stored. */
async function show() {
  // Installs a clipboard stub on navigator that the tests read back.
  const user = userEvent.setup();
  router = createAppRouter(createMemoryHistory({ initialEntries: [`/entries/${SLUG}`] }));
  render(
    <Providers queryClient={createAppQueryClient()}>
      <RouterProvider router={router} />
    </Providers>,
  );
  await router.load();
  await screen.findByRole('heading', { level: 1, name: 'Deploy' });
  return user;
}

type User = ReturnType<typeof userEvent.setup>;

const tab = (name: RegExp) => screen.getByRole('tab', { name });
const showVariables = (user: User) => user.click(tab(/^Variables/));
const panel = () => screen.getByRole('tabpanel', { name: /^Variables/ });
/** The variables' own fields, not those that set the delimiters. */
const fields = () => within(panel()).queryAllByRole('textbox').filter((box) => !box.closest('details'));
const field = (name: string) => within(panel()).getByRole('textbox', { name });
const preview = () => within(panel()).getByRole('region', { name: 'Preview' });
const copy = async (user: User) => {
  await user.click(within(preview()).getByRole('button', { name: 'Copy rendered Markdown' }));
  return navigator.clipboard.readText();
};

async function edit(user: User) {
  await user.click(screen.getByRole('button', { name: 'Edit' }));
  return screen.findByRole('textbox', { name: 'Editor' });
}

describe('the tabs of a document', () => {
  it('are Document and Variables for a template, which reads as written', async () => {
    await open('Deploy {{svc}}');

    expect(screen.getAllByRole('tab')).toHaveLength(2);
    expect(tab(/^Document$/)).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('tabpanel', { name: 'Document' })).toHaveTextContent('Deploy {{svc}}');
  });

  it.each(['note', 'event', 'starter', 'snapshot'])('are absent for a %s, braces and all', async (type) => {
    await open('Deploy {{svc}}', type);

    expect(screen.queryByRole('tablist')).not.toBeInTheDocument();
    expect(screen.getByText('Deploy {{svc}}')).toBeVisible();
    expect(within(screen.getByRole('region', { name: 'Document' })).queryByRole('textbox')).not.toBeInTheDocument();
  });

  it('badges Variables with the number of variables, however often each is placed', async () => {
    await open('{{svc}} {{env}} {{svc}}');

    expect(tab(/^Variables/)).toHaveAccessibleName('Variables 2');
  });
});

describe('the Variables tab', () => {
  it('has one field per distinct name', async () => {
    const user = await open('{{svc}} {{env}} {{svc}}');
    await showVariables(user);

    expect(fields()).toHaveLength(2);
    expect(field('svc')).toHaveValue('');
    expect(field('env')).toHaveValue('');
  });

  it('is tabbed through from the fields, to the Delimiters, to the Preview', async () => {
    const user = await open('{{svc}} {{env}}');
    await showVariables(user);

    await user.click(field('svc'));
    await user.tab();
    expect(field('env')).toHaveFocus();
    await user.tab();
    expect(within(panel()).getByText('Delimiters').closest('summary')).toHaveFocus();
    await user.tab();
    expect(within(preview()).getByRole('button', { name: 'Copy rendered Markdown' })).toHaveFocus();
  });

  it('previews the rendered Markdown as values are typed, leaving blank ones as written', async () => {
    const user = await open('Deploy **{{svc}}** to {{env}} as {{svc}}');
    await showVariables(user);

    await user.type(field('svc'), 'api');

    expect(within(preview()).getByText('api', { selector: 'strong' })).toBeInTheDocument();
    expect(preview()).toHaveTextContent('Deploy api to {{env}} as api');
  });

  it('copies the rendered Markdown', async () => {
    const user = await open('# {{svc}}\n\n```bash\nkubectl get {{svc}} -n {{env}}\n```');
    await showVariables(user);
    await user.type(field('svc'), 'api');

    expect(await copy(user)).toBe('# api\n\n```bash\nkubectl get api -n {{env}}\n```');
  });

  it('asks nothing of PowerShell hashtables, spaced names or Mermaid, and alters none', async () => {
    const body = '`@{ Force = $true }` {{a b}}\n\n```mermaid\ngraph TD\n  A{{hexagon}}\n```';
    const user = await open(body);
    expect(tab(/^Variables/)).toHaveAccessibleName('Variables 0');
    await showVariables(user);

    expect(fields()).toHaveLength(0);
    expect(panel()).toHaveTextContent('No placeholders yet');
    expect(await copy(user)).toBe(body);
  });
});

describe('piped placeholders', () => {
  it('share one field, and preview through their transforms', async () => {
    const user = await open('{{svc | upper}} then {{svc | lower}}');
    await showVariables(user);

    expect(fields()).toHaveLength(1);
    await user.type(field('svc'), 'Api');

    expect(preview()).toHaveTextContent('API then api');
  });

  it('preview a default while the field is blank', async () => {
    const user = await open('Owner: {{opt | default("N/A")}}');
    await showVariables(user);

    expect(field('opt')).toHaveValue('');
    expect(preview()).toHaveTextContent('Owner: N/A');
  });

  it('stay as written for an unknown transform, which the tab names', async () => {
    const user = await open('{{svc | nonexistent}}');
    await showVariables(user);
    await user.type(field('svc'), 'api');

    expect(preview()).toHaveTextContent('{{svc | nonexistent}}');
    expect(within(panel()).getByRole('status')).toHaveTextContent('Unknown transform: nonexistent');
  });

  it('are not flagged when every transform is known', async () => {
    const user = await open('{{svc | upper}}');
    await showVariables(user);

    expect(within(panel()).getByRole('status')).toBeEmptyDOMElement();
  });
});

describe('while the template is edited', () => {
  it('reads the unsaved draft, so a placeholder just typed has a field', async () => {
    const user = await open('Deploy ');
    const editor = await edit(user);
    await user.type(editor, '{{{{svc}}');
    await showVariables(user);

    await user.type(field('svc'), 'api');

    expect(preview()).toHaveTextContent('Deploy api');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(puts).toHaveLength(0);
  });

  it('keeps the values of names that still exist as the body changes', async () => {
    const user = await open('{{svc}} {{env}}');
    await showVariables(user);
    await user.type(field('svc'), 'api');
    await user.type(field('env'), 'qa');

    await user.click(tab(/^Document$/));
    const editor = await edit(user);
    await user.clear(editor);
    await user.type(editor, '{{{{svc}} {{{{region}}');
    await showVariables(user);

    expect(fields()).toHaveLength(2);
    expect(field('svc')).toHaveValue('api');
    expect(field('region')).toHaveValue('');
  });

  it('saves the template as written, never the values', async () => {
    const user = await open('{{svc}}');
    await showVariables(user);
    await user.type(field('svc'), 'api');
    await user.click(tab(/^Document$/));
    await user.type(await edit(user), ' now');
    await showVariables(user);

    await user.click(screen.getByRole('button', { name: 'Save' }));
    await screen.findByRole('button', { name: 'Edit' });

    expect(puts).toEqual([{ frontmatter: {}, body: '{{svc}} now' }]);
    expect(field('svc')).toHaveValue('api');
    expect(preview()).toHaveTextContent('api now');
  });

  it('brings the editor into view when Edit is pressed on the Variables tab', async () => {
    const user = await open('{{svc}}');
    await showVariables(user);

    expect(await edit(user)).toBeVisible();
    expect(tab(/^Document$/)).toHaveAttribute('aria-selected', 'true');
  });
});

const CUSTOM = { 'delimiter-prefix': '@{', 'delimiter-suffix': '}' };
const section = () => within(panel()).getByRole('group', { name: /^Delimiters/ });
const prefix = () => within(section()).getByRole('textbox', { name: 'Prefix' });
const suffix = () => within(section()).getByRole('textbox', { name: 'Suffix' });
const unfold = (user: User) => user.click(within(section()).getByText('Delimiters'));
const save = () => screen.getByRole('button', { name: 'Save' });

/** Edits the template and replaces its delimiters, leaving the Variables tab showing. */
async function setDelimiters(user: User, opening: string, closing: string) {
  await edit(user);
  await showVariables(user);
  await unfold(user);
  for (const [box, value] of [[prefix(), opening], [suffix(), closing]] as const) {
    await user.clear(box);
    // To user-event an opening brace or bracket starts a key name, unless doubled.
    if (value) await user.type(box, value.replace(/[{[]/g, '$&$&'));
  }
}

describe('the Delimiters section', () => {
  it('is folded, and shows the defaults of a template that sets none', async () => {
    const user = await open('{{svc}}');
    await showVariables(user);

    expect(section()).toHaveTextContent('{{ }}');
    expect(prefix()).not.toBeVisible();

    await unfold(user);
    expect(prefix()).toBeVisible();
    expect(prefix()).toHaveValue('{{');
    expect(suffix()).toHaveValue('}}');
  });

  it('holds the defaults as text to edit, so one end can be changed on its own', async () => {
    const user = await open('{{svc%}');
    await edit(user);
    await showVariables(user);
    await unfold(user);
    expect(prefix()).toHaveValue('{{');

    await user.type(suffix(), '{Backspace}{Backspace}%}');

    expect(within(panel()).queryByRole('alert')).not.toBeInTheDocument();
    expect(field('svc')).toBeInTheDocument();
    await user.click(save());
    await screen.findByRole('button', { name: 'Edit' });
    expect(puts[0]!.frontmatter).toEqual({ 'delimiter-prefix': '{{', 'delimiter-suffix': '%}' });
  });

  it.each([
    ['typed out', '{{', '}}'],
    ['left blank', '', ''],
  ])('counts the defaults %s as no change to a template that sets none', async (_, opening, closing) => {
    const user = await open('{{svc}}');
    await setDelimiters(user, opening, closing);
    await user.click(tab(/^Document$/));
    await user.type(screen.getByRole('textbox', { name: 'Editor' }), '!');

    await user.click(save());
    await screen.findByRole('button', { name: 'Edit' });

    expect(puts).toEqual([{ frontmatter: {}, body: '{{svc}}!' }]);
  });

  it('removes a template’s own pair when the defaults are typed in its place', async () => {
    const user = await open('{{svc}}', 'template', CUSTOM);
    await setDelimiters(user, '{{', '}}');

    await user.click(save());
    await screen.findByRole('button', { name: 'Edit' });

    expect(puts[0]!.frontmatter).toEqual({ 'delimiter-prefix': '', 'delimiter-suffix': '' });
  });

  it('shows a template’s own delimiters, which only editing can change', async () => {
    const user = await open('@{svc}', 'template', CUSTOM);
    await showVariables(user);
    await unfold(user);

    expect(section()).toHaveTextContent('@{ }');
    expect(prefix()).toHaveValue('@{');
    expect(prefix()).toBeDisabled();
    expect(suffix()).toBeDisabled();

    await edit(user);
    await showVariables(user);
    expect(prefix()).toBeEnabled();
    expect(suffix()).toBeEnabled();
  });

  it('applies to the draft at once, and is saved to the frontmatter, where a reload finds it', async () => {
    const user = await open('Deploy @{svc} with {{helm}}');
    expect(tab(/^Variables/)).toHaveAccessibleName('Variables 1');

    await setDelimiters(user, '@{', '}');
    await user.type(field('svc'), 'api');
    expect(fields()).toHaveLength(1);
    expect(preview()).toHaveTextContent('Deploy api with {{helm}}');
    expect(puts).toHaveLength(0);

    await user.click(save());
    await screen.findByRole('button', { name: 'Edit' });
    expect(puts).toEqual([{ frontmatter: CUSTOM, body: 'Deploy @{svc} with {{helm}}' }]);

    cleanup();
    const again = await show();
    await showVariables(again);
    expect(section()).toHaveTextContent('@{ }');
    expect(field('svc')).toHaveValue('');
    expect(preview()).toHaveTextContent('Deploy @{svc} with {{helm}}');
  });

  it('returns the template to {{ }} when both are cleared', async () => {
    const user = await open('@{svc} {{env}}', 'template', CUSTOM);

    await setDelimiters(user, '', '');
    expect(fields()).toHaveLength(1);
    expect(field('env')).toBeInTheDocument();
    await user.click(save());
    await screen.findByRole('button', { name: 'Edit' });

    expect(puts[0]!.frontmatter).toEqual({ 'delimiter-prefix': '', 'delimiter-suffix': '' });
    expect(section()).toHaveTextContent('{{ }}');
  });

  it.each([
    ['@{', '', 'Set both delimiters, or neither.'],
    ['%%', '%%', 'The prefix and suffix must differ.'],
    ['01234567890', '}', 'A delimiter may be at most 10 characters.'],
  ])('says why %j and %j cannot be used, and will not save them', async (opening, closing, reason) => {
    const user = await open('{{svc}}');

    await setDelimiters(user, opening, closing);

    expect(within(panel()).getByRole('alert')).toHaveTextContent(reason);
    expect(save()).toBeDisabled();
    // Folding the section away does not hide why.
    await unfold(user);
    expect(prefix()).not.toBeVisible();
    expect(within(panel()).getByRole('alert')).toBeVisible();
    // The defaults stand until the pair is usable.
    expect(field('svc')).toBeInTheDocument();
  });

  it('does not stop the body of a file with a hand-written bad pair being saved', async () => {
    const user = await open('{{svc}}', 'template', { 'delimiter-prefix': '@{' });
    await user.type(await edit(user), ' now');

    await user.click(save());
    await screen.findByRole('button', { name: 'Edit' });

    expect(puts).toEqual([{ frontmatter: {}, body: '{{svc}} now' }]);
  });

  it('is guarded like the body against leaving with a change unsaved', async () => {
    const user = await open('{{svc}}');
    await setDelimiters(user, '@{', '}');

    void router.navigate({ to: '/' });

    expect(await screen.findByText('Discard your unsaved changes?')).toBeVisible();
  });

  it('is dropped by Cancel', async () => {
    const user = await open('{{svc}}');
    await setDelimiters(user, '@{', '}');

    await user.click(screen.getByRole('button', { name: 'Cancel' }));

    expect(section()).toHaveTextContent('{{ }}');
    expect(field('svc')).toBeInTheDocument();
  });
});

describe('editor help', () => {
  /** The delimiters the editor is given to help with placeholders, if any. */
  const helpedWith = async () => (await screen.findByRole('textbox', { name: 'Editor' })).getAttribute('data-delimiters');

  it.each([
    ['the defaults', {}, { prefix: '{{', suffix: '}}' }],
    ['its own delimiters', { 'delimiter-prefix': '<<', 'delimiter-suffix': '>>' }, { prefix: '<<', suffix: '>>' }],
  ])('is given to a template editor with %s', async (_name, fields, expected) => {
    const user = await open('Body', 'template', fields);
    await user.click(screen.getByRole('button', { name: 'Edit' }));

    expect(JSON.parse((await helpedWith())!)).toEqual(expected);
  });

  it('follows the delimiters as they are changed', async () => {
    const user = await open('Body');
    await user.click(screen.getByRole('button', { name: 'Edit' }));
    await screen.findByRole('textbox', { name: 'Editor' });
    await showVariables(user);
    await user.click(within(panel()).getByText('Delimiters'));
    for (const [name, text] of [['Prefix', '<<'], ['Suffix', '>>']] as const) {
      await user.clear(field(name));
      await user.type(field(name), text);
    }
    await user.click(tab(/^Document/));

    expect(JSON.parse((await helpedWith())!)).toEqual({ prefix: '<<', suffix: '>>' });
  });

  it('is not given to the editor of a note', async () => {
    const user = await open('Body {{svc}}', 'note');
    await user.click(screen.getByRole('button', { name: 'Edit' }));

    expect(await helpedWith()).toBeNull();
  });
});
