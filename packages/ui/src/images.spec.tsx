import { createEvent, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { createMemoryHistory, RouterProvider } from '@tanstack/react-router';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { useEffect, useRef } from 'react';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { EntryResponseDto } from '@work-diary/shared';
import type { BodyEditorProps, CursorMark } from './BodyEditor';
import { createAppRouter } from './router';
import { createAppQueryClient, Providers } from './providers';

const SLUG = '2026-10-02T1430-decided-on-react';

function entry(body: string, type = 'note', archived = false): EntryResponseDto {
  const frontmatter = { id: SLUG, date: '2026-10-02T14:30', type, title: 'Decided on React', tags: [], author: '' };
  return { slug: SLUG, frontmatter: frontmatter as EntryResponseDto['frontmatter'], body, archived };
}

let stored: EntryResponseDto;
let uploads: { slug: string; name: string | null; contentType: string | null; size: number }[];
/** Holds uploads back until the test lets them answer. */
let held: Promise<void>;
let refused: string[];
let refusal: number;

const server = setupServer(
  http.get('/api/entries/:slug', () => HttpResponse.json(stored)),
  http.post('/api/entries/:slug/assets', async ({ params, request }) => {
    const name = new URL(request.url).searchParams.get('name');
    const size = (await request.arrayBuffer()).byteLength;
    uploads.push({ slug: String(params.slug), name, contentType: request.headers.get('content-type'), size });
    await held;
    if (refused.includes(name!)) return new HttpResponse(null, { status: refusal });
    return HttpResponse.json({ name: name!.toLowerCase().replace(/ /g, '-') }, { status: 201 });
  }),
  http.get('/api/entries/:slug/links', () => HttpResponse.json({ sourceEvents: [], referencedIn: [], brokenLinks: [] })),
  http.get('/api/entries/:slug/snapshots', () => HttpResponse.json([])),
  http.get('/api/ai/status', () => HttpResponse.json({ configured: false })),
  http.get('/api/facets', () => HttpResponse.json({ types: [], tags: [] })),
);

// Monaco does not run here. This stands in for it, marking a spot as it does: typing at the mark
// goes after it.
// It takes pasted and dropped files with the real module, a drop landing at the offset its x gives.
vi.mock('./BodyEditor', async () => {
  const { catchFiles } = await import('./editorFiles');
  const { placeImages } = await import('./placeImages');
  return {
    default: function FakeEditor({ value, onChange, onReady, onFiles, readOnly }: BodyEditorProps) {
      const box = useRef<HTMLTextAreaElement>(null);
      const latest = useRef(value);
      latest.current = value;
      const markAt = (at: number): CursorMark => ({
        insert: (text, select) => {
          const placed = placeImages(latest.current, at, text);
          onChange(latest.current.slice(0, placed.offset) + placed.text + latest.current.slice(placed.offset));
          const from = placed.offset + placed.lead;
          // After React has put the new text in the box.
          setTimeout(() => box.current!.setSelectionRange(from + select.start, from + select.end));
        },
      });
      useEffect(() => {
        onReady?.({ markCursor: () => markAt(box.current!.selectionEnd) });
        return () => onReady?.(null);
      }, []);
      const take = useRef(onFiles);
      take.current = onFiles;
      useEffect(
        () =>
          catchFiles(box.current!.parentElement!, (files, arrival) => {
            if (!readOnly) take.current?.(files, markAt(arrival.from === 'drop' ? arrival.x : box.current!.selectionEnd), arrival.from);
          }),
        [readOnly],
      );
      return (
        <div>
          <textarea aria-label="Body" ref={box} value={value} onChange={(e) => onChange(e.target.value)} />
        </div>
      );
    },
  };
});

beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
beforeEach(() => {
  stored = entry('Before. After.');
  uploads = [];
  held = Promise.resolve();
  refused = [];
  refusal = 415;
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
  const zone = await screen.findByRole('region', { name: 'Document' });
  return { user, zone };
}

const png = (name: string) => new File(['png!'], name, { type: 'image/png' });

/** Opens the editor with the cursor after "Before. ". */
async function edit() {
  const { user, zone } = await open();
  await user.click(await within(zone).findByRole('button', { name: 'Edit' }));
  const body = await within(zone).findByRole<HTMLTextAreaElement>('textbox', { name: 'Body' });
  body.setSelectionRange(8, 8);
  const pick = async (...files: File[]) => {
    await within(zone).findByRole('button', { name: 'Insert image' });
    await user.upload(within(zone).getByTestId('image-files'), files);
  };
  return { user, zone, body, pick };
}

const selected = (box: HTMLTextAreaElement) => box.value.slice(box.selectionStart, box.selectionEnd);

describe('inserting an image', () => {
  it('uploads the chosen file and links it at the cursor, the alt text selected', async () => {
    const { body, pick } = await edit();

    await pick(png('Login Screen.png'));

    await waitFor(() => expect(body).toHaveValue('Before. ![Login Screen.png](./assets/login-screen.png)After.'));
    expect(uploads).toEqual([{ slug: SLUG, name: 'Login Screen.png', contentType: 'application/octet-stream', size: 4 }]);
    await waitFor(() => expect(selected(body)).toBe('Login Screen.png'));
  });

  it('keeps the link where it was chosen while typing goes on', async () => {
    let answer!: () => void;
    held = new Promise((resolve) => (answer = resolve));
    const { user, zone, body, pick } = await edit();

    await pick(png('a.png'));
    await user.type(body, 'More.', { initialSelectionStart: 14 });
    expect(within(zone).getByRole('button', { name: 'Save' })).toBeDisabled();
    answer();

    await waitFor(() => expect(body).toHaveValue('Before. ![a.png](./assets/a.png)After.More.'));
    expect(within(zone).getByRole('button', { name: 'Save' })).toBeEnabled();
  });

  it('links several files, one to a paragraph', async () => {
    const { body, pick } = await edit();

    await pick(png('a.png'), png('b [1].png'));

    await waitFor(() =>
      expect(body).toHaveValue('Before. ![a.png](./assets/a.png)\n\n![b \\[1\\].png](./assets/b-[1].png)After.'),
    );
  });

  it.each([
    [415, 'Could not insert bad.png. An image must be PNG, JPEG, GIF, WebP or SVG, up to 20 MB.'],
    [413, 'Could not insert bad.png. An image must be PNG, JPEG, GIF, WebP or SVG, up to 20 MB.'],
    [500, 'Could not insert bad.png. Please try again.'],
  ])('says so and inserts nothing when an upload is answered %i', async (status, message) => {
    refused = ['bad.png'];
    refusal = status;
    const { zone, body, pick } = await edit();

    await pick(png('good.png'), png('bad.png'));

    expect(await within(zone).findByRole('alert')).toHaveTextContent(message);
    expect(body).toHaveValue('Before. After.');
  });

  it('takes the file types the API does', async () => {
    const { zone } = await edit();

    expect(await within(zone).findByTestId('image-files')).toHaveAttribute(
      'accept',
      'image/png,image/jpeg,image/gif,image/webp,image/svg+xml',
    );
  });

  it('is offered only while editing', async () => {
    const { zone } = await open();
    await within(zone).findByRole('button', { name: 'Edit' });

    expect(within(zone).queryByRole('button', { name: 'Insert image' })).not.toBeInTheDocument();
  });
});

const paste = (box: HTMLElement, ...files: File[]) =>
  fireEvent.paste(box, { clipboardData: { files, getData: () => '' } });

/** Drops the files at that offset of the text. */
function drop(box: HTMLElement, at: number, ...files: File[]) {
  const event = createEvent.drop(box, { dataTransfer: { files, getData: () => '' } });
  Object.defineProperty(event, 'clientX', { value: at });
  fireEvent(box, event);
}

describe('pasting and dropping an image', () => {
  it('links a pasted image at the cursor', async () => {
    const { body } = await edit();

    paste(body, png('shot.png'));

    await waitFor(() => expect(body).toHaveValue('Before. ![shot.png](./assets/shot.png)After.'));
    await waitFor(() => expect(selected(body)).toBe('shot.png'));
  });

  it('links a dropped image where it was dropped', async () => {
    const { body } = await edit();

    drop(body, 0, png('shot.png'));

    await waitFor(() => expect(body).toHaveValue('![shot.png](./assets/shot.png)Before. After.'));
  });

  it.each(['paste', 'drop'])('links several files at once on a %s', async (how) => {
    const { body } = await edit();

    if (how === 'paste') paste(body, png('a.png'), png('b.png'));
    else drop(body, 8, png('a.png'), png('b.png'));

    await waitFor(() => expect(body).toHaveValue('Before. ![a.png](./assets/a.png)\n\n![b.png](./assets/b.png)After.'));
  });

  // The browser calls every picture on the clipboard image.png.
  it("names a pasted screenshot after the document's title", async () => {
    const { body } = await edit();

    paste(body, png('image.png'));

    await waitFor(() => expect(body).toHaveValue('Before. ![Decided on React.png](./assets/decided-on-react.png)After.'));
    expect(uploads.map((upload) => upload.name)).toEqual(['Decided on React.png']);
  });

  it('names it after the title as edited, without what a file name cannot hold', async () => {
    const { user, zone, body } = await edit();
    const title = within(zone).getByRole('textbox', { name: 'Title' });
    await user.clear(title);
    await user.type(title, 'Read/write paths');

    paste(body, png('image.png'));

    await waitFor(() => expect(uploads.map((upload) => upload.name)).toEqual(['Read-write paths.png']));
  });

  it('keeps the name of a dropped file, whatever it is', async () => {
    const { body } = await edit();

    drop(body, 8, png('image.png'));

    await waitFor(() => expect(uploads.map((upload) => upload.name)).toEqual(['image.png']));
  });

  it('keeps every image pasted while another is on its way, and waits for all to save', async () => {
    let answer!: () => void;
    held = new Promise((resolve) => (answer = resolve));
    const { zone, body } = await edit();

    paste(body, png('a.png'));
    body.setSelectionRange(0, 0);
    paste(body, png('b.png'));
    await waitFor(() => expect(uploads).toHaveLength(1));
    expect(within(zone).getByRole('button', { name: 'Save' })).toBeDisabled();
    answer();

    await waitFor(() => expect(body.value).toContain('![a.png](./assets/a.png)'));
    await waitFor(() => expect(body.value).toContain('![b.png](./assets/b.png)'));
    await waitFor(() => expect(within(zone).getByRole('button', { name: 'Save' })).toBeEnabled());
  });

  // The first one's alt text is left selected, with the cursor inside its link.
  it('puts a second paste after the first image, not inside its link', async () => {
    const { body } = await edit();
    paste(body, png('a.png'));
    await waitFor(() => expect(selected(body)).toBe('a.png'));

    paste(body, png('b.png'));

    await waitFor(() => expect(body).toHaveValue('Before. ![a.png](./assets/a.png)\n\n![b.png](./assets/b.png)After.'));
    await waitFor(() => expect(selected(body)).toBe('b.png'));
  });

  it('keeps apart two images pasted at one place before either is saved', async () => {
    const { body } = await edit();

    paste(body, png('a.png'));
    paste(body, png('b.png'));

    await waitFor(() => expect(body.value).toContain('a.png)'));
    await waitFor(() => expect(body.value).toMatch(/png\)\n\n!\[/));
  });

  it('says why a pasted file was not taken', async () => {
    refused = ['bad.png'];
    const { zone, body } = await edit();

    paste(body, png('bad.png'));

    expect(await within(zone).findByRole('alert')).toHaveTextContent('Could not insert bad.png.');
    expect(body).toHaveValue('Before. After.');
  });

  it('inserts nothing once the document is archived under the editor', async () => {
    const { user, zone, body } = await edit();
    server.use(
      http.put('/api/entries/:slug', () => {
        stored = entry(stored.body, 'note', true);
        return new HttpResponse(null, { status: 409 });
      }),
    );
    await user.click(within(zone).getByRole('button', { name: 'Save' }));
    await within(zone).findByRole('status', { name: 'Archived' });

    paste(body, png('a.png'));
    drop(body, 0, png('b.png'));

    expect(uploads).toEqual([]);
    expect(body).toHaveValue('Before. After.');
  });
});

describe('the images of a document', () => {
  const url = (name: string) => `/api/entries/${SLUG}/assets/${name}`;

  it.each([
    ['./assets/shot.png', 'shot.png'],
    ['assets/shot.png', 'shot.png'],
    ['assets\\shot.png', 'shot.png'],
    ['.\\assets\\shot.png', 'shot.png'],
    ['<./assets/my shot.png>', 'my%20shot.png'],
  ])('are shown from %s', async (link, name) => {
    stored = entry(`![A shot](${link})`);
    const { zone } = await open();

    expect(await within(zone).findByRole('img', { name: 'A shot' })).toHaveAttribute('src', url(name));
  });

  it('can be linked to', async () => {
    stored = entry('[The diagram](assets\\flow.svg)');
    const { zone } = await open();

    expect(await within(zone).findByRole('link', { name: 'The diagram' })).toHaveAttribute('href', url('flow.svg'));
  });

  it.each(['https://example.com/assets/a.png', 'assets/../secret.png', 'other/a.png'])(
    'leave %s as it was written',
    async (link) => {
      stored = entry(`![Other](${link})`);
      const { zone } = await open();

      expect(await within(zone).findByRole('img', { name: 'Other' })).toHaveAttribute('src', link);
    },
  );

  it("are shown in a template's preview", async () => {
    stored = entry('![A shot](assets/shot.png) {{who}}', 'template');
    const { user, zone } = await open();

    await user.click(await within(zone).findByRole('tab', { name: /Variables/ }));

    const preview = within(within(zone).getByRole('tabpanel'));
    expect(await preview.findByRole('img', { name: 'A shot' })).toHaveAttribute('src', url('shot.png'));
  });
});
