import { render, screen, waitFor, within } from '@testing-library/react';
import { createMemoryHistory, RouterProvider } from '@tanstack/react-router';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { useEffect, useRef } from 'react';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { EntryResponseDto, FolderImageDto } from '@work-diary/shared';
import type { BodyEditorProps } from './BodyEditor';
import { createAppRouter } from './router';
import { createAppQueryClient, Providers } from './providers';

// Stands in for Monaco: a textarea that writes at its cursor.
vi.mock('./BodyEditor', () => ({
  default: function FakeEditor({ value, onChange, onReady }: BodyEditorProps) {
    const box = useRef<HTMLTextAreaElement>(null);
    const latest = useRef(value);
    latest.current = value;
    useEffect(() => {
      onReady?.({
        markCursor: () => {
          const at = box.current!.selectionEnd;
          return { insert: (text) => onChange(latest.current.slice(0, at) + text + latest.current.slice(at)) };
        },
        focus: () => box.current!.focus(),
      });
      return () => onReady?.(null);
    }, []);
    return <textarea aria-label="Body" ref={box} value={value} onChange={(e) => onChange(e.target.value)} />;
  },
}));

const SLUG = '2026-10-02T1430-decided-on-react';

function entry(body: string, archived = false): EntryResponseDto {
  const frontmatter = { id: SLUG, date: '2026-10-02T14:30', type: 'note', title: 'Decided on React', tags: [], author: '' };
  return { slug: SLUG, frontmatter: frontmatter as EntryResponseDto['frontmatter'], body, archived };
}

const image = (name: string, more: Partial<FolderImageDto> = {}): FolderImageDto => ({
  name,
  size: 1000,
  inDocument: false,
  used: false,
  ...more,
});
const mine = image('mine.png', { inDocument: true, used: true });

let stored: EntryResponseDto;
let images: FolderImageDto[];
let deleted: string[];
let revealed: string[];
let deleteStatus: number;

const server = setupServer(
  http.get('/api/entries/:slug', () => HttpResponse.json(stored)),
  http.put('/api/entries/:slug', async ({ request }) => {
    const { body } = (await request.json()) as { body: string };
    stored = entry(body);
    images = images.map((one) => ({ ...one, inDocument: body.includes(one.name), used: body.includes(one.name) }));
    return HttpResponse.json(stored);
  }),
  http.get('/api/entries/:slug/assets', () => HttpResponse.json(images)),
  http.delete('/api/entries/:slug/assets/:name', ({ params }) => {
    if (deleteStatus !== 204) return new HttpResponse(null, { status: deleteStatus });
    deleted.push(String(params.name));
    images = images.filter((one) => one.name !== params.name);
    return new HttpResponse(null, { status: 204 });
  }),
  http.post('/api/entries/:slug/assets/:name/reveal', ({ params }) => {
    revealed.push(String(params.name));
    return new HttpResponse(null, { status: 204 });
  }),
  http.get('/api/entries/:slug/links', () => HttpResponse.json({ sourceEvents: [], referencedIn: [], brokenLinks: [] })),
  http.get('/api/entries/:slug/snapshots', () => HttpResponse.json([])),
  http.get('/api/ai/status', () => HttpResponse.json({ configured: false })),
  http.get('/api/facets', () => HttpResponse.json({ types: [], tags: [] })),
);

beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
beforeEach(() => {
  stored = entry('![](./assets/mine.png)');
  images = [mine, image('loose one.png', { size: 300 * 1024 })];
  deleted = [];
  revealed = [];
  deleteStatus = 204;
});
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

async function open() {
  const user = userEvent.setup();
  const router = createAppRouter(createMemoryHistory({ initialEntries: [`/entries/${SLUG}`] }));
  render(
    <Providers queryClient={createAppQueryClient()}>
      <RouterProvider router={router} />
    </Providers>,
  );
  await router.load();
  const drawer = within(await screen.findByRole('complementary', { name: 'Context drawer' }));
  const zone = within(await screen.findByRole('region', { name: 'Document' }));
  const panel = within(await drawer.findByRole('region', { name: 'Images' }));
  const group = (name: 'In this document' | 'Unused in this folder') => within(panel.getByRole('list', { name }));
  const row = async (name: string) => within((await panel.findByText(name)).closest('li')!);
  const edit = async () => {
    await user.click(await zone.findByRole('button', { name: 'Edit' }));
    return zone.findByRole<HTMLTextAreaElement>('textbox', { name: 'Body' });
  };
  return { user, zone, panel, group, row, edit };
}

describe('the images in the context drawer', () => {
  it('lists those in the document and those unused, with thumbnail and size', async () => {
    images.push(image('theirs.png', { used: true }));
    const { panel, group, row } = await open();
    await panel.findByText('mine.png');

    expect(group('In this document').getByText('mine.png')).toBeInTheDocument();
    expect(group('Unused in this folder').getByText('loose one.png')).toBeInTheDocument();
    // Another document's image is in neither.
    expect(panel.queryByText('theirs.png')).not.toBeInTheDocument();
    expect((await row('loose one.png')).getByRole('presentation')).toHaveAttribute(
      'src',
      `/api/entries/${SLUG}/assets/loose%20one.png`,
    );
  });

  it('marks a size over 200 KB, and no other', async () => {
    images = [image('small.png', { size: 200 * 1024 }), image('big.png', { size: 200 * 1024 + 1 })];
    const { row } = await open();

    expect((await row('big.png')).getByText('201 KB, large')).toBeInTheDocument();
    expect((await row('small.png')).getByText('200 KB')).toBeInTheDocument();
  });

  it('says so when there are none', async () => {
    images = [];
    const { panel } = await open();

    expect(await panel.findByText('No images.')).toBeInTheDocument();
  });

  it('copies the link to an image', async () => {
    const { user, row, panel } = await open();

    await user.click((await row('loose one.png')).getByRole('button', { name: 'Copy link to loose one.png' }));

    expect(await navigator.clipboard.readText()).toBe('![loose one.png](./assets/loose%20one.png)');
    expect(await panel.findByRole('status')).toHaveTextContent('Link copied.');
  });

  it('shows an image in its folder', async () => {
    const { user, row } = await open();

    await user.click((await row('loose one.png')).getByRole('button', { name: 'Show loose one.png in folder' }));

    await waitFor(() => expect(revealed).toEqual(['loose one.png']));
  });

  it('inserts an image at the cursor, only while editing', async () => {
    const { user, row, edit, group } = await open();
    expect((await row('loose one.png')).queryByRole('button', { name: /Insert/ })).not.toBeInTheDocument();

    const body = await edit();
    body.setSelectionRange(0, 0);
    await user.click(await (await row('loose one.png')).findByRole('button', { name: 'Insert loose one.png' }));

    await waitFor(() => expect(body).toHaveValue('![loose one.png](./assets/loose%20one.png)![](./assets/mine.png)'));
    expect(group('In this document').getByText('loose one.png')).toBeInTheDocument();
  });

  it('does not delete an image the unsaved draft refers to', async () => {
    const { user, row, edit, group } = await open();
    const body = await edit();

    await user.type(body, ' ![[](assets/loose%20one.png)', { initialSelectionStart: body.value.length });

    await waitFor(() => expect(group('In this document').getByText('loose one.png')).toBeInTheDocument());
    expect((await row('loose one.png')).getByRole('button', { name: 'Delete loose one.png' })).toBeDisabled();
  });

  it.each([
    ['an HTML tag', 'loose one.png', '<img src="assets/loose one.png">'],
    ['a path by way of the month', 'loose one.png', '![](../10/assets/loose%20one.png)'],
    ['a link to a name with a # in it', 'shot #1.png', '![](./assets/shot%20%231.png)'],
  ])('does not delete an image the draft refers to by %s', async (_, name, reference) => {
    images = [image(name)];
    const { row, edit, user, group } = await open();
    const body = await edit();

    await user.click(body);
    await user.paste(reference);

    await waitFor(() => expect(group('In this document').getByText(name)).toBeInTheDocument());
    expect((await row(name)).getByRole('button', { name: `Delete ${name}` })).toBeDisabled();
  });

  it('keeps an image taken out of the draft until the draft is saved', async () => {
    const { user, zone, row, edit, group } = await open();
    const body = await edit();

    await user.clear(body);
    expect(group('In this document').getByText('mine.png')).toBeInTheDocument();
    expect((await row('mine.png')).getByRole('button', { name: 'Delete mine.png' })).toBeDisabled();
    await user.click(zone.getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(group('Unused in this folder').getByText('mine.png')).toBeInTheDocument());
  });

  it('deletes an unused image once confirmed', async () => {
    const { user, panel, row } = await open();

    await user.click((await row('loose one.png')).getByRole('button', { name: 'Delete loose one.png' }));
    const dialog = within(screen.getByRole('alertdialog', { name: 'Delete image' }));
    expect(dialog.getByRole('button', { name: 'Cancel' })).toHaveFocus();
    expect(deleted).toEqual([]);
    await user.click(dialog.getByRole('button', { name: 'Delete' }));

    await waitFor(() => expect(panel.queryByText('loose one.png')).not.toBeInTheDocument());
    expect(deleted).toEqual(['loose one.png']);
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
  });

  it('deletes nothing when cancelled', async () => {
    const { user, row } = await open();

    await user.click((await row('loose one.png')).getByRole('button', { name: 'Delete loose one.png' }));
    await user.keyboard('{Escape}');

    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    expect(deleted).toEqual([]);
  });

  it('cannot delete an image of the saved document', async () => {
    const { row } = await open();

    expect((await row('mine.png')).getByRole('button', { name: 'Delete mine.png' })).toBeDisabled();
  });

  it('says why where a delete is refused', async () => {
    deleteStatus = 409;
    const { user, panel, row } = await open();

    await user.click((await row('loose one.png')).getByRole('button', { name: 'Delete loose one.png' }));
    await user.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Delete' }));

    expect(await panel.findByRole('alert')).toHaveTextContent(
      'Could not delete loose one.png: a document now refers to it.',
    );
  });

  it('deletes nothing while an image is being inserted', async () => {
    let answer!: () => void;
    const held = new Promise<void>((resolve) => (answer = resolve));
    server.use(
      http.post('/api/entries/:slug/assets', async () => {
        await held;
        return HttpResponse.json({ name: 'new.png' }, { status: 201 });
      }),
    );
    const { user, zone, row, edit } = await open();
    await edit();
    const remove = (await row('loose one.png')).getByRole('button', { name: 'Delete loose one.png' });

    await user.upload(zone.getByTestId('image-files'), new File(['png!'], 'new.png', { type: 'image/png' }));

    await waitFor(() => expect(remove).toBeDisabled());
    answer();
    await waitFor(() => expect(remove).toBeEnabled());
  });

  it('says that the document has been archived where that is why', async () => {
    const { user, panel, row } = await open();
    await user.click((await row('loose one.png')).getByRole('button', { name: 'Delete loose one.png' }));
    deleteStatus = 409;
    stored = entry('![](./assets/mine.png)', true);

    await user.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Delete' }));

    await waitFor(() =>
      expect(panel.getByRole('alert')).toHaveTextContent('Could not delete loose one.png: this document is archived.'),
    );
    expect(panel.getByRole('heading', { name: 'Images' })).toHaveFocus();
  });

  it('neither inserts nor deletes on an archived document', async () => {
    stored = entry('![](./assets/mine.png)', true);
    const { row } = await open();

    expect((await row('loose one.png')).getByRole('button', { name: 'Delete loose one.png' })).toBeDisabled();
    expect((await row('loose one.png')).queryByRole('button', { name: /Insert/ })).not.toBeInTheDocument();
  });
});
