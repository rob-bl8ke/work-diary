import { render, screen, within } from '@testing-library/react';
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

const TABLE = '| Service | Port |\n| :--- | ---: |\n| api | 3001 |\n| ui | 5173 |';

describe('GitHub Flavored Markdown in the reading view', () => {
  it('renders a table with its header and rows', async () => {
    body = TABLE;
    await renderEntry();

    const table = screen.getByRole('table');
    expect(within(table).getAllByRole('columnheader').map((cell) => cell.textContent)).toEqual(['Service', 'Port']);
    expect(within(table).getAllByRole('cell').map((cell) => cell.textContent)).toEqual(['api', '3001', 'ui', '5173']);
  });

  it('keeps the column alignment the table asks for', async () => {
    body = TABLE;
    await renderEntry();
    expect(screen.getByRole('cell', { name: '3001' })).toHaveStyle({ textAlign: 'right' });
  });

  it('gives a table its own scroll area, reachable by keyboard', async () => {
    body = TABLE;
    await renderEntry();

    const area = screen.getByRole('group', { name: 'Table' });
    expect(within(area).getByRole('table')).toBeInTheDocument();
    expect(area).toHaveAttribute('tabindex', '0');
  });

  it('shows task lists as read-only checkboxes reflecting their state', async () => {
    body = '- [x] shipped\n- [ ] announced';
    const user = await renderEntry();

    const [done, open] = screen.getAllByRole('checkbox');
    expect(done).toBeChecked();
    expect(open).not.toBeChecked();
    expect(done).toBeDisabled();
    expect(open).toBeDisabled();
    await user.click(open);
    expect(open).not.toBeChecked();
  });

  it('strikes through deleted text', async () => {
    body = 'Ship on ~~Friday~~ Monday.';
    await renderEntry();
    expect(screen.getByText('Friday', { selector: 'del' })).toBeInTheDocument();
  });

  it("renders a snapshot's frozen text the same way while its annotations are edited", async () => {
    type = 'snapshot';
    body = `${TABLE}\n\n- [x] shipped\n\n~~Friday~~\n\n## Annotations\n\nnote`;
    const user = await renderEntry();
    await user.click(screen.getByRole('button', { name: 'Edit annotations' }));
    await screen.findByRole('textbox', { name: 'Editor' });

    expect(screen.getByRole('group', { name: 'Table' })).toBeInTheDocument();
    expect(screen.getByRole('checkbox')).toBeChecked();
    expect(screen.getByText('Friday', { selector: 'del' })).toBeInTheDocument();
  });
});
