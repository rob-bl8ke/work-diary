import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { createMemoryHistory, RouterProvider } from '@tanstack/react-router';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createAppRouter } from './router';
import { createAppQueryClient, Providers } from './providers';
import framePage from '../mermaid-frame.html?raw';

vi.mock('./BodyEditor', () => ({
  default: () => <textarea aria-label="Editor" />,
}));

// The stand-in for Mermaid. `downloads` counts how often the app fetched it.
const mermaidDouble = vi.hoisted(() => ({
  downloads: 0,
  // Mermaid is configured once, when first loaded, so this is a list rather than a mock that is cleared between tests.
  configs: [] as unknown[],
  render: vi.fn(),
}));
vi.mock('mermaid', () => {
  mermaidDouble.downloads += 1;
  return { default: { initialize: (config: unknown) => mermaidDouble.configs.push(config), render: mermaidDouble.render } };
});
// jsdom loads no frames, so the frame Mermaid runs in is replaced by the module it would load.
vi.mock('./openMermaidFrame', () => ({
  openMermaidFrame: async () => (await import('./mermaidFrame')).drawMermaid,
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
  mermaidDouble.render.mockReset();
  // Draws a picture that names its source, so a test can tell which diagram it is looking at.
  mermaidDouble.render.mockImplementation(async (_id: string, source: string) => {
    if (source.includes('nonsense')) throw new Error('Parse error on line 1:\nnonsense\n^');
    return { svg: `<svg xmlns="http://www.w3.org/2000/svg" width="100%" viewBox="0 0 320.5 200"><text>${source}</text></svg>` };
  });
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

const fence = (source: string) => '```mermaid\n' + source + '\n```';
const FLOW = 'graph TD\n  A --> B';

/** The SVG a drawn diagram shows. */
function picture(image: HTMLElement): Element {
  const src = image.getAttribute('src') ?? '';
  const markup = decodeURIComponent(src.slice(src.indexOf(',') + 1));
  return new DOMParser().parseFromString(markup, 'image/svg+xml').documentElement;
}

describe('Mermaid diagrams in the reading view', () => {
  // First in the file: the stand-in stays loaded once any test has drawn a diagram.
  it('does not download Mermaid for a document without diagrams', async () => {
    body = 'Prose, `mermaid` in passing, and:\n\n```typescript\nconst a = 1;\n```';
    await renderEntry();

    expect(screen.getByText('typescript')).toBeInTheDocument();
    expect(screen.queryByRole('img')).not.toBeInTheDocument();
    expect(mermaidDouble.downloads).toBe(0);
  });

  it('draws a mermaid fence as a diagram', async () => {
    body = fence(FLOW);
    await renderEntry();

    const image = await screen.findByRole('img', { name: 'Mermaid diagram' });
    expect(picture(image).textContent).toBe(FLOW);
    expect(screen.queryByRole('button', { name: 'Copy code' })).not.toBeInTheDocument();
  });

  // As an image an SVG can neither run script nor load anything.
  it('shows the diagram only as an image, never as markup in the page', async () => {
    body = fence(FLOW);
    await renderEntry();

    const image = await screen.findByRole('img', { name: 'Mermaid diagram' });
    expect(image.tagName).toBe('IMG');
    expect(image.getAttribute('src')).toMatch(/^data:image\/svg\+xml/);
    expect(document.querySelector('.diagram text')).not.toBeInTheDocument();
  });

  it('runs Mermaid at its strict security level', async () => {
    body = fence(FLOW);
    await renderEntry();

    await screen.findByRole('img', { name: 'Mermaid diagram' });
    expect(mermaidDouble.configs).toEqual([expect.objectContaining({ securityLevel: 'strict', startOnLoad: false })]);
  });

  // jsdom loads no frames and enforces no policy, so this only guards the policy a browser was seen to enforce.
  it('draws under a policy that loads nothing remote and runs no inline script', () => {
    const page = new DOMParser().parseFromString(framePage, 'text/html');
    const policy = page.querySelector('meta[http-equiv="Content-Security-Policy"]')?.getAttribute('content');
    expect(policy?.split('; ')).toEqual(
      expect.arrayContaining(["default-src 'none'", "script-src 'self'", "style-src 'unsafe-inline'", 'img-src data:', 'font-src data:']),
    );
  });

  it('shows a diagram at its own size, so a wide one scrolls instead of shrinking', async () => {
    body = fence(FLOW);
    await renderEntry();

    const svg = picture(await screen.findByRole('img', { name: 'Mermaid diagram' }));
    expect(svg.getAttribute('width')).toBe('320.5');
    expect(svg.getAttribute('height')).toBe('200');
    const area = screen.getByRole('group', { name: 'Mermaid diagram' });
    expect(area).toHaveAttribute('tabindex', '0');
  });

  it('switches between the diagram and its source', async () => {
    body = fence(FLOW);
    const user = await renderEntry();
    await screen.findByRole('img', { name: 'Mermaid diagram' });

    await user.click(screen.getByRole('button', { name: 'Show source' }));

    expect(screen.queryByRole('img')).not.toBeInTheDocument();
    expect(document.querySelector('.diagram pre')?.textContent).toBe(FLOW);

    await user.click(screen.getByRole('button', { name: 'Show diagram' }));

    expect(screen.getByRole('img', { name: 'Mermaid diagram' })).toBeInTheDocument();
    expect(document.querySelector('.diagram pre')).not.toBeInTheDocument();
  });

  it('copies the source from either view', async () => {
    body = fence(FLOW);
    const user = await renderEntry();
    await screen.findByRole('img', { name: 'Mermaid diagram' });

    await user.click(screen.getByRole('button', { name: 'Copy source' }));
    expect(await navigator.clipboard.readText()).toBe(FLOW);

    await navigator.clipboard.writeText('');
    await user.click(screen.getByRole('button', { name: 'Show source' }));
    await user.click(screen.getByRole('button', { name: /Copy source|Copied/ }));
    expect(await navigator.clipboard.readText()).toBe(FLOW);
  });

  it('shows the error with the source when a diagram cannot be drawn, and renders the rest', async () => {
    body = `Before.\n\n${fence('nonsense')}\n\n${fence(FLOW)}\n\nAfter.`;
    const user = await renderEntry();

    const error = await screen.findByRole('alert');
    expect(error).toHaveTextContent('This diagram could not be drawn.');
    expect(error).toHaveTextContent('Parse error on line 1:');
    expect(document.querySelector('.diagram pre')?.textContent).toBe('nonsense');
    expect(await screen.findByRole('img', { name: 'Mermaid diagram' })).toBeInTheDocument();
    expect(screen.getByText('Before.')).toBeInTheDocument();
    expect(screen.getByText('After.')).toBeInTheDocument();

    await user.click(screen.getAllByRole('button', { name: 'Copy source' })[0]);
    expect(await navigator.clipboard.readText()).toBe('nonsense');
  });

  it('shows the error when the browser cannot display what was drawn', async () => {
    body = fence(FLOW);
    await renderEntry();

    fireEvent.error(await screen.findByRole('img', { name: 'Mermaid diagram' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('This diagram could not be drawn.');
    expect(document.querySelector('.diagram pre')?.textContent).toBe(FLOW);
  });

  it('draws every diagram in a document, each from its own source', async () => {
    const sources = ['graph TD\n  A --> B', 'sequenceDiagram\n  A->>B: hi', 'pie\n  "a" : 1'];
    body = sources.map(fence).join('\n\n');
    await renderEntry();

    await waitFor(() => expect(screen.getAllByRole('img', { name: 'Mermaid diagram' })).toHaveLength(3));
    expect(screen.getAllByRole('img').map((image) => picture(image).textContent)).toEqual(sources);
    const ids = mermaidDouble.render.mock.calls.map(([id]) => id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("draws a snapshot's frozen diagrams, also while its annotations are edited", async () => {
    type = 'snapshot';
    body = `${fence(FLOW)}\n\n## Annotations\n\nnote`;
    const user = await renderEntry();
    expect(await screen.findByRole('img', { name: 'Mermaid diagram' })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Edit annotations' }));
    await screen.findByRole('textbox', { name: 'Editor' });

    expect(await screen.findByRole('img', { name: 'Mermaid diagram' })).toBeInTheDocument();
  });
});
