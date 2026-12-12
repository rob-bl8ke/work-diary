import { render, screen } from '@testing-library/react';
import { createMemoryHistory, RouterProvider } from '@tanstack/react-router';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import type { PlantUmlRenderDto, RenderPlantUmlDto } from '@work-diary/shared';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createAppRouter } from './router';
import { createAppQueryClient, Providers } from './providers';

vi.mock('./BodyEditor', () => ({
  default: () => <textarea aria-label="Editor" />,
}));

const SLUG = '2026-10-02T1430-notes';
let type: string;
let body: string;
/** The sources the app asked to have drawn. */
let asked: string[];
let answer: (source: string) => PlantUmlRenderDto;

// Draws a picture that names its source, so a test can tell which diagram it is looking at.
const draw = (source: string): PlantUmlRenderDto => ({
  outcome: 'rendered',
  svg: `<svg xmlns="http://www.w3.org/2000/svg" width="320px" height="200px"><text>${source}</text></svg>`,
});

const server = setupServer(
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
  http.post('/api/plantuml/svg', async ({ request }) => {
    const { source } = (await request.json()) as RenderPlantUmlDto;
    asked.push(source);
    return HttpResponse.json(answer(source));
  }),
);
beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
beforeEach(() => {
  type = 'note';
  asked = [];
  answer = draw;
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

const fence = (source: string, language = 'plantuml') => '```' + language + '\n' + source + '\n```';
const SEQUENCE = '@startuml\nAlice -> Bob\n@enduml';
const image = () => screen.findByRole('img', { name: 'PlantUML diagram' });
const shownSource = () => document.querySelector('.diagram pre')?.textContent;

describe('PlantUML diagrams in the reading view', () => {
  it.each(['plantuml', 'puml'])('draws a %s fence as a picture, never as markup in the page', async (language) => {
    body = fence(SEQUENCE, language);
    await renderEntry();

    const picture = await image();
    expect(picture.tagName).toBe('IMG');
    expect(decodeURIComponent(picture.getAttribute('src') ?? '')).toContain(SEQUENCE);
    expect(asked).toContain(SEQUENCE);
    expect(document.querySelector('.diagram text')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Copy code' })).not.toBeInTheDocument();
    expect(screen.getByRole('group', { name: 'PlantUML diagram' })).toHaveAttribute('tabindex', '0');
  });

  it('switches to the source and copies it', async () => {
    body = fence(SEQUENCE);
    const user = await renderEntry();
    await image();

    await user.click(screen.getByRole('button', { name: 'Show source' }));
    expect(screen.queryByRole('img')).not.toBeInTheDocument();
    expect(shownSource()).toBe(SEQUENCE);
    await user.click(screen.getByRole('button', { name: 'Copy source' }));
    expect(await navigator.clipboard.readText()).toBe(SEQUENCE);

    await user.click(screen.getByRole('button', { name: 'Show diagram' }));
    expect(await image()).toBeInTheDocument();
  });

  it.each<[string, PlantUmlRenderDto, string]>([
    ['a rejected diagram', { outcome: 'rejected', message: 'Syntax Error?', line: 2 }, 'Line 2: Syntax Error?'],
    ['a rejection with no line', { outcome: 'rejected', message: 'Cannot open URL' }, 'Cannot open URL'],
    ['no server', { outcome: 'unconfigured' }, 'No PlantUML server is configured. Set WORK_DIARY_PLANTUML_URL'],
    ['a server that is down', { outcome: 'unavailable' }, 'The PlantUML server is unavailable.'],
    ['a misconfigured server', { outcome: 'misconfigured', message: 'The server answered HTTP 404.' }, 'The server answered HTTP 404.'],
  ])('shows why, with the source, for %s', async (_case, outcome, message) => {
    answer = () => outcome;
    body = `Before.\n\n${fence(SEQUENCE)}`;
    await renderEntry();

    expect(await screen.findByRole('alert')).toHaveTextContent(message);
    expect(shownSource()).toBe(SEQUENCE);
    expect(screen.queryByRole('img')).not.toBeInTheDocument();
    expect(screen.getByText('Before.')).toBeInTheDocument();
  });

  it('shows the source when the Work Diary API itself fails', async () => {
    server.use(http.post('/api/plantuml/svg', () => new HttpResponse(null, { status: 500 })));
    body = fence(SEQUENCE);
    await renderEntry();

    expect(await screen.findByRole('alert')).toHaveTextContent('responded 500');
    expect(shownSource()).toBe(SEQUENCE);
  });

  it('asks for nothing where a document has no diagram', async () => {
    body = 'Prose, `plantuml` in passing, and:\n\n```typescript\nconst a = 1;\n```';
    await renderEntry();

    expect(screen.getByText('typescript')).toBeInTheDocument();
    expect(asked).toEqual([]);
  });

  it("draws a snapshot's frozen diagrams, also while its annotations are edited", async () => {
    type = 'snapshot';
    body = `${fence(SEQUENCE)}\n\n## Annotations\n\nnote`;
    const user = await renderEntry();
    expect(await image()).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Edit annotations' }));
    await screen.findByRole('textbox', { name: 'Editor' });

    expect(await image()).toBeInTheDocument();
  });
});
