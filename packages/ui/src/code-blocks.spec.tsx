import { render, screen } from '@testing-library/react';
import { createMemoryHistory, RouterProvider } from '@tanstack/react-router';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createAppRouter } from './router';
import { createAppQueryClient, Providers } from './providers';

vi.mock('./BodyEditor', () => ({
  default: () => <textarea aria-label="Editor" />,
}));

const SLUG = '2026-10-02T1430-notes';
let type: string;
let body: string;

const server = setupServer(
  http.get('/api/entries/:slug/assets', () => HttpResponse.json([])),
  http.get('/api/ai/status', () => HttpResponse.json({ configured: false })),
  http.get('/api/entries/:slug/links', () => HttpResponse.json({ sourceEvents: [], referencedIn: [], brokenLinks: [] })),
  http.get('/api/entries/:slug/snapshots', () => HttpResponse.json([])),
  http.get('/api/entries', () => HttpResponse.json([])),
  http.get('/api/entries/:slug', () =>
    HttpResponse.json({
      slug: SLUG,
      frontmatter: { id: SLUG, date: '2026-10-02T14:30', type, title: 'Notes', tags: [], author: '' },
      body,
    }),
  ),
);
beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
beforeEach(() => {
  type = 'note';
});
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

async function renderEntry() {
  // Installs a clipboard stub on navigator that the tests read back.
  const user = userEvent.setup();
  const router = createAppRouter(createMemoryHistory({ initialEntries: [`/entries/${SLUG}`] }));
  render(
    <Providers queryClient={createAppQueryClient()}>
      <RouterProvider router={router} />
    </Providers>,
  );
  await router.load();
  await screen.findByRole('heading', { name: 'Notes' });
  return user;
}

describe('code blocks in the reading view', () => {
  it("copies a block's text exactly and confirms with a tick", async () => {
    body = 'Run this:\n\n```\nconst a = 1;\n\n  if (a < 2) {}\n```\n';
    const user = await renderEntry();

    await user.click(screen.getByRole('button', { name: 'Copy code' }));

    expect(await navigator.clipboard.readText()).toBe('const a = 1;\n\n  if (a < 2) {}');
    expect(await screen.findByRole('button', { name: 'Copied' })).toBeInTheDocument();
    // The tick is a moment's confirmation, then the block offers copying again.
    expect(await screen.findByRole('button', { name: 'Copy code' }, { timeout: 3000 })).toBeInTheDocument();
  });

  it('labels a block with the language its fence names', async () => {
    body = '```typescript\nlet a: number;\n```';
    await renderEntry();
    expect(screen.getByText('typescript')).toBeInTheDocument();
  });

  it('shows no label when the fence names no language', async () => {
    body = '```\nplain\n```';
    await renderEntry();
    expect(document.querySelector('.code-language')).not.toBeInTheDocument();
  });

  it('colours the syntax of a fence naming a recognised language', async () => {
    body = '```typescript\nconst a = 1;\n```';
    await renderEntry();
    expect(screen.getByText('const', { selector: '.code-block .hljs-keyword' })).toBeInTheDocument();
  });

  it.each([
    ['powershell', 'if ($ready) { Get-Item . }', 'if'],
    ['ps1', 'if ($ready) { Get-Item . }', 'if'],
    ['dockerfile', 'FROM node:22', 'FROM'],
  ])('colours a %s fence', async (info, code, keyword) => {
    body = '```' + info + '\n' + code + '\n```';
    await renderEntry();
    expect(screen.getByText(keyword, { selector: '.code-block .hljs-keyword' })).toBeInTheDocument();
  });

  it.each([
    ['no language', '', null],
    ['an unrecognised language', 'nonsense', 'nonsense'],
  ])('renders a fence naming %s as plain text, still boxed and copyable', async (_, info, label) => {
    body = '```' + info + '\nconst a = 1;\n```';
    const user = await renderEntry();

    const code = screen.getByText('const a = 1;', { selector: '.code-block code' });
    expect(code.children).toHaveLength(0);
    expect(document.querySelector('.code-language')?.textContent ?? null).toBe(label);

    await user.click(screen.getByRole('button', { name: 'Copy code' }));
    expect(await navigator.clipboard.readText()).toBe('const a = 1;');
  });

  it('copies the original text of a highlighted block exactly', async () => {
    // Tabs, blank lines, trailing spaces and markup characters, which colouring must leave alone.
    const code = 'function f(a: string) {\n\n\tif (a < "<b>&amp;") return `x ${a}`;  \n    // done\n}\n';
    body = '```typescript\n' + code + '\n```';
    const user = await renderEntry();
    expect(document.querySelector('.code-block .hljs-keyword')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Copy code' }));

    expect(await navigator.clipboard.readText()).toBe(code);
  });

  it('gives inline code no copy control', async () => {
    body = 'Call `fetchEntry` first.';
    await renderEntry();
    expect(screen.getByText('fetchEntry', { selector: 'code' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Copy code' })).not.toBeInTheDocument();
  });

  it('shows no tick when the clipboard refuses the write', async () => {
    body = '```\nsecret\n```';
    const user = await renderEntry();
    const write = vi.spyOn(navigator.clipboard, 'writeText').mockRejectedValue(new Error('denied'));
    await user.click(screen.getByRole('button', { name: 'Copy code' }));
    expect(write).toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: 'Copied' })).not.toBeInTheDocument();
  });

  it("renders a snapshot's frozen text the same way while its annotations are edited", async () => {
    type = 'snapshot';
    body = '```sql\nselect 1;\n```\n\n## Annotations\n\nnote';
    const user = await renderEntry();
    await user.click(screen.getByRole('button', { name: 'Edit annotations' }));
    await screen.findByRole('textbox', { name: 'Editor' });

    expect(screen.getByText('sql')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Copy code' }));
    expect(await navigator.clipboard.readText()).toBe('select 1;');
  });
});
