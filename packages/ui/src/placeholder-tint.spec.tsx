import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import { createMemoryHistory, RouterProvider } from '@tanstack/react-router';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { EntryResponseDto, UpdateEntryDto } from '@work-diary/shared';
import { createAppRouter } from './router';
import { createAppQueryClient, Providers } from './providers';

const SLUG = '2026-10-02T1430-deploy';
let stored: EntryResponseDto;

// Monaco needs a real browser; a textarea stands in for its value/onChange contract.
vi.mock('./BodyEditor', () => ({
  default: ({ value, onChange }: { value: string; onChange: (v: string) => void }) => (
    <textarea aria-label="Editor" value={value} onChange={(e) => onChange(e.target.value)} />
  ),
}));
// So does Mermaid.
vi.mock('./openMermaidFrame', () => ({ openMermaidFrame: async () => async () => '<svg/>' }));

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
    stored = { ...stored, frontmatter: { ...stored.frontmatter, ...dto.frontmatter } as EntryResponseDto['frontmatter'], body: dto.body };
    return HttpResponse.json(stored);
  }),
);
beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

/** jsdom has no Custom Highlight API: a set of ranges and a registry stand in for it. */
let highlights: Map<string, Set<Range>>;
beforeEach(() => {
  highlights = new Map();
  vi.stubGlobal(
    'Highlight',
    class extends Set<Range> {
      constructor(...ranges: Range[]) {
        super(ranges);
      }
    },
  );
  vi.stubGlobal('CSS', { highlights });
});
// Unmounts first, while the stubs are still there.
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

async function open(body: string, type = 'template', fields: object = {}) {
  const frontmatter = { id: SLUG, date: '2026-10-02T14:30', type, title: 'Deploy', tags: [], author: '', ...fields };
  stored = { slug: SLUG, frontmatter: frontmatter as unknown as EntryResponseDto['frontmatter'], body, archived: false };
  const user = userEvent.setup();
  const router = createAppRouter(createMemoryHistory({ initialEntries: [`/entries/${SLUG}`] }));
  render(
    <Providers queryClient={createAppQueryClient()}>
      <RouterProvider router={router} />
    </Providers>,
  );
  await router.load();
  await screen.findByRole('heading', { level: 1, name: 'Deploy' });
  return { user, router };
}

/** The text of every marked stretch, in the order marked. */
const tinted = () => [...highlights.values()].flatMap((ranges) => [...ranges].map(String));

describe("placeholders in a template's read view", () => {
  it('are marked in prose: headings, lists, tables, link text and inline code', async () => {
    await open(
      [
        '# Deploy {{svc}}',
        '- to {{env | upper}}',
        '',
        '| Owner |',
        '| --- |',
        '| {{owner}} |',
        '',
        'See [the {{runbook}}](https://example.com) and run `ship {{tag}}`.',
      ].join('\n'),
    );

    await waitFor(() => expect(tinted()).toEqual(['{{svc}}', '{{env | upper}}', '{{owner}}', '{{runbook}}', '{{tag}}']));
  });

  it('are marked whole in code blocks, also where syntax highlighting splits them', async () => {
    const bash = '{{v | replace(".", "_")}}';
    const yaml = '{{svc | default("api")}}';
    await open(['```bash', `echo ${bash}`, '```', '', '```yaml', `name: ${yaml}`, '```', '', '```', '{{plain}}', '```'].join('\n'));

    // Highlighting has split them over several elements.
    expect(document.querySelector('.hljs-string')).not.toBeNull();
    await waitFor(() => expect(tinted()).toEqual([bash, yaml, '{{plain}}']));
  });

  it("follow the template's delimiters", async () => {
    await open('Run @{svc} with {{helm}}', 'template', { 'delimiter-prefix': '@{', 'delimiter-suffix': '}' });

    await waitFor(() => expect(tinted()).toEqual(['@{svc}']));
  });

  it('are marked when the transform is unknown', async () => {
    await open('{{svc | shout}}');

    await waitFor(() => expect(tinted()).toEqual(['{{svc | shout}}']));
  });

  it('are not marked where the text only looks like one once rendered, nor where formatting splits one', async () => {
    await open(['&#123;&#123;entity}}', '', '{{*split*}}', '', '{{real}}'].join('\n'));

    await waitFor(() => expect(tinted()).toEqual(['{{real}}']));
  });

  it('are not marked across what stands between two stretches of text', async () => {
    // The first line makes `{{a}}` a placeholder of the source; the text around the image only spells it.
    await open(['{{a}}', '', '{{a![chart](chart.png)}}'].join('\n'));

    await waitFor(() => expect(tinted()).toEqual(['{{a}}']));
  });

  it('are not marked in a Mermaid fence, drawn or shown as source', async () => {
    const { user } = await open(['{{a}}', '', '```mermaid', 'graph TD; x["{{a}}"]', '```'].join('\n'));
    await screen.findByRole('img', { name: 'Mermaid diagram' });

    await user.click(screen.getByRole('button', { name: 'Show source' }));

    expect(screen.getByText(/graph TD/)).toBeVisible();
    await waitFor(() => expect(tinted()).toEqual(['{{a}}']));
  });

  it('leave the rendered elements, and what "Copy code" copies, as they were', async () => {
    const body = ['Deploy {{svc}}', '', '```yaml', 'name: {{svc | default("api")}}', '```'].join('\n');
    const rendered = () => document.querySelector('article')!.innerHTML;
    // A note is never tinted, so it shows how the body renders without.
    await open(body, 'note');
    const untinted = rendered();
    cleanup();

    const { user } = await open(body);

    await waitFor(() => expect(tinted()).toHaveLength(2));
    expect(rendered()).toBe(untinted);
    await user.click(screen.getByRole('button', { name: 'Copy code' }));
    expect(await navigator.clipboard.readText()).toBe('name: {{svc | default("api")}}');
  });

  it('stay marked when a link turns out to be broken, which redraws it', async () => {
    let answer!: () => void;
    const answered = new Promise<void>((resolve) => (answer = resolve));
    server.use(
      http.get('/api/entries/:slug/links', async () => {
        await answered;
        return HttpResponse.json({ sourceEvents: [], referencedIn: [], brokenLinks: ['2026-01-01T0900-gone'] });
      }),
    );
    await open('See [the {{runbook}}](./2026-01-01T0900-gone.md)');
    await waitFor(() => expect(tinted()).toEqual(['{{runbook}}']));

    answer();

    const broken = await screen.findByTitle('File not found');
    await waitFor(() => expect(tinted()).toEqual(['{{runbook}}']));
    expect(broken).toContainElement([...highlights.get('template-placeholder')!][0]!.startContainer.parentElement);
  });

  it('are unmarked while another tab or the editor is shown, and marked afresh after a save', async () => {
    const { user } = await open('Deploy {{svc}}');
    await waitFor(() => expect(tinted()).toEqual(['{{svc}}']));

    await user.click(screen.getByRole('tab', { name: /^Variables/ }));
    // The preview shows the placeholder too, and is not marked.
    expect(within(screen.getByRole('region', { name: 'Preview' })).getByText('Deploy {{svc}}')).toBeVisible();
    expect(highlights.size).toBe(0);

    await user.click(screen.getByRole('tab', { name: /^Document$/ }));
    expect(tinted()).toEqual(['{{svc}}']);

    await user.click(screen.getByRole('button', { name: 'Edit' }));
    const editor = await screen.findByRole('textbox', { name: 'Editor' });
    expect(highlights.size).toBe(0);

    await user.clear(editor);
    await user.type(editor, 'Roll back {{{{release}}');
    await user.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(tinted()).toEqual(['{{release}}']));
  });

  it('follow delimiters that are changed and saved', async () => {
    const { user } = await open('Run @{svc} with {{helm}}');
    await waitFor(() => expect(tinted()).toEqual(['{{helm}}']));

    await user.click(screen.getByRole('button', { name: 'Edit' }));
    await user.click(screen.getByRole('tab', { name: /^Variables/ }));
    const section = within(screen.getByRole('group', { name: /^Delimiters/ }));
    await user.click(section.getByText('Delimiters'));
    for (const [label, written] of [['Prefix', '@{{'], ['Suffix', '}']] as const) {
      await user.clear(section.getByRole('textbox', { name: label }));
      await user.type(section.getByRole('textbox', { name: label }), written);
    }
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await screen.findByRole('button', { name: 'Edit' });
    await user.click(screen.getByRole('tab', { name: /^Document$/ }));

    expect(tinted()).toEqual(['@{svc}']);
  });

  it('give way to those of the next document opened', async () => {
    const { router } = await open('Deploy {{svc}}');
    await waitFor(() => expect(tinted()).toEqual(['{{svc}}']));
    stored = { ...stored, slug: '2026-10-03T0900-rollback', body: 'Roll back {{release}}' };

    await router.navigate({ to: '/entries/$slug', params: { slug: stored.slug } });

    await waitFor(() => expect(tinted()).toEqual(['{{release}}']));
  });

  it('are unmarked on leaving the document', async () => {
    const { router } = await open('Deploy {{svc}}');
    await waitFor(() => expect(tinted()).toEqual(['{{svc}}']));

    await router.navigate({ to: '/' });

    await waitFor(() => expect(highlights.size).toBe(0));
  });

  it.each(['note', 'event', 'starter', 'snapshot'])('are not marked in a %s', async (type) => {
    await open('Deploy {{svc}}', type);

    expect(screen.getByText('Deploy {{svc}}')).toBeVisible();
    expect(highlights.size).toBe(0);
  });

  it('read as written in a browser without the Custom Highlight API', async () => {
    vi.stubGlobal('Highlight', undefined);
    vi.stubGlobal('CSS', undefined);

    await open('Deploy {{svc}}');

    expect(screen.getByText('Deploy {{svc}}')).toBeVisible();
    expect(highlights.size).toBe(0);
  });
});
