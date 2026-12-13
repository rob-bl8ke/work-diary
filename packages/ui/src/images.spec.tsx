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
  http.get('/api/entries/:slug/assets', () => HttpResponse.json([])),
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

// jsdom can neither decode nor encode a picture. This stands in for the browser doing so: each try
// at a WebP comes out at the next of these sizes, or cannot be made.
let webpSizes: (number | null)[];
vi.mock('./webp', () => ({
  openImage: async () => ({
    width: 3840,
    encode: async () => {
      const size = webpSizes.length > 1 ? webpSizes.shift() : webpSizes[0];
      return size == null ? null : new Blob([new Uint8Array(size)], { type: 'image/webp' });
    },
    close: () => {},
  }),
}));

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
        onReady?.({ markCursor: () => markAt(box.current!.selectionEnd), focus: () => box.current!.focus() });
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

beforeAll(() => {
  server.listen({ onUnhandledRequest: 'error' });
  // Not in jsdom, and needed to show a preview.
  URL.createObjectURL = (of) => `blob:${(of as File).name}`;
  URL.revokeObjectURL = () => {};
});
beforeEach(() => {
  stored = entry('Before. After.');
  uploads = [];
  held = Promise.resolve();
  refused = [];
  refusal = 415;
  webpSizes = [100 * 1024];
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
  return { user, zone, router };
}

const png = (name: string) => new File(['png!'], name, { type: 'image/png' });

/** Opens the editor with the cursor after "Before. ". */
async function edit() {
  const { user, zone, router } = await open();
  await user.click(await within(zone).findByRole('button', { name: 'Edit' }));
  const body = await within(zone).findByRole<HTMLTextAreaElement>('textbox', { name: 'Body' });
  body.setSelectionRange(8, 8);
  const pick = async (...files: File[]) => {
    await within(zone).findByRole('button', { name: 'Insert image' });
    await user.upload(within(zone).getByTestId('image-files'), files);
  };
  return { user, zone, router, body, pick };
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

/** A file of that many bytes that starts as its kind does. */
function image(name: string, size: number, start = '\x89PNG\r\n\x1a\n') {
  const bytes = new Uint8Array(size);
  bytes.set(Array.from(start, (c) => c.charCodeAt(0)));
  return new File([bytes], name, { type: 'image/png' });
}

/** Over the size asked about, at 300 KB. */
const large = (name: string) => image(name, 300 * 1024);

const findDialog = (name: string) => screen.findByRole('alertdialog', { name: `${name} is large` });
const dialog = () => screen.queryByRole('alertdialog');
const choices = (box: HTMLElement) => within(box).getAllByRole('button').map((button) => button.textContent);

describe('adding a large image', () => {
  it('asks, showing the optimized copy and both sizes, before anything is saved', async () => {
    const { zone, pick } = await edit();

    await pick(large('Shot.png'));

    const box = await findDialog('Shot.png');
    expect(box).toHaveTextContent('Original: 300 KB');
    expect(box).toHaveTextContent('Optimized: 100 KB');
    expect(box).not.toHaveTextContent('still over');
    expect(within(box).getByRole('img', { name: 'Preview of the optimized copy' })).toHaveAttribute('src', 'blob:Shot.webp');
    expect(choices(box)).toEqual(['Cancel', 'Keep original', 'Use optimized']);
    expect(within(box).getByRole('button', { name: 'Use optimized' })).toHaveFocus();
    expect(within(zone).getByRole('button', { name: 'Save' })).toBeDisabled();
    expect(uploads).toEqual([]);
  });

  it.each([
    ['Use optimized', 'Shot.webp', 100 * 1024, '![Shot.webp](./assets/shot.webp)'],
    ['Keep original', 'Shot.png', 300 * 1024, '![Shot.png](./assets/shot.png)'],
  ])('saves what %s says to', async (choice, name, size, link) => {
    const { user, body, pick } = await edit();
    await pick(large('Shot.png'));

    await user.click(within(await findDialog('Shot.png')).getByRole('button', { name: choice }));

    await waitFor(() => expect(body).toHaveValue(`Before. ${link}After.`));
    expect(uploads.map((upload) => [upload.name, upload.size])).toEqual([[name, size]]);
    expect(dialog()).not.toBeInTheDocument();
  });

  it.each(['Cancel', 'Escape'])('saves and links nothing on %s', async (how) => {
    const { user, zone, body, pick } = await edit();
    await pick(large('Shot.png'));
    const box = await findDialog('Shot.png');

    if (how === 'Escape') await user.keyboard('{Escape}');
    else await user.click(within(box).getByRole('button', { name: 'Cancel' }));

    await waitFor(() => expect(within(zone).getByRole('button', { name: 'Save' })).toBeEnabled());
    expect(dialog()).not.toBeInTheDocument();
    expect(uploads).toEqual([]);
    expect(body).toHaveValue('Before. After.');
  });

  it('goes back to the editor when the only image chosen is cancelled', async () => {
    const { user, body, pick } = await edit();
    await pick(large('Shot.png'));

    await user.click(within(await findDialog('Shot.png')).getByRole('button', { name: 'Cancel' }));

    await waitFor(() => expect(body).toHaveFocus());
  });

  it('asks about a pasted screenshot under the name it will have', async () => {
    const { user, body } = await edit();
    paste(body, large('image.png'));

    await user.click(within(await findDialog('Decided on React.png')).getByRole('button', { name: 'Use optimized' }));

    await waitFor(() => expect(uploads.map((upload) => upload.name)).toEqual(['Decided on React.webp']));
  });

  it('says when the optimized copy is still large', async () => {
    webpSizes = [250 * 1024];
    const { pick } = await edit();

    await pick(large('Shot.png'));

    expect(await findDialog('Shot.png')).toHaveTextContent('The optimized copy is still over 200 KB.');
  });

  it.each([
    ['a GIF', 'GIF89a', [1], 'GIF images are not optimized.'],
    ['a browser without WebP', undefined, [null], 'This browser could not make a WebP copy.'],
    ['a copy no smaller', undefined, [300 * 1024], 'Optimizing would not make it smaller.'],
  ])('only warns for %s', async (_, start, sizes, why) => {
    webpSizes = sizes;
    const { user, body, pick } = await edit();

    await pick(image('Shot.png', 300 * 1024, start));

    const box = await findDialog('Shot.png');
    expect(box).toHaveTextContent(why);
    expect(box).toHaveTextContent('Original: 300 KB');
    expect(choices(box)).toEqual(['Cancel', 'Keep original']);
    await user.click(within(box).getByRole('button', { name: 'Keep original' }));
    await waitFor(() => expect(body.value).toContain('![Shot.png](./assets/shot.png)'));
  });

  it('asks about each large file of several, and only those', async () => {
    const { user, body, pick } = await edit();
    await pick(large('a.png'), png('small.png'), large('b.png'), large('c.png'));

    await user.click(within(await findDialog('a.png')).getByRole('button', { name: 'Use optimized' }));
    await user.click(within(await findDialog('b.png')).getByRole('button', { name: 'Cancel' }));
    expect(uploads).toEqual([]);
    await user.click(within(await findDialog('c.png')).getByRole('button', { name: 'Keep original' }));

    await waitFor(() =>
      expect(body).toHaveValue(
        'Before. ![a.webp](./assets/a.webp)\n\n![small.png](./assets/small.png)\n\n![c.png](./assets/c.png)After.',
      ),
    );
    expect(uploads.map((upload) => upload.name)).toEqual(['a.webp', 'small.png', 'c.png']);
  });

  it('inserts an image of 200 KB without asking', async () => {
    const { body, pick } = await edit();

    await pick(image('Shot.png', 200 * 1024));

    await waitFor(() => expect(body.value).toContain('![Shot.png](./assets/shot.png)'));
    expect(dialog()).not.toBeInTheDocument();
  });

  it('drops the question when the document is left, and takes images again on return', async () => {
    const { router, body } = await edit();
    paste(body, large('a.png'));
    await findDialog('a.png');

    await router.navigate({ to: '/settings' });
    await waitFor(() => expect(dialog()).not.toBeInTheDocument());
    await router.navigate({ to: '/entries/$slug', params: { slug: SLUG } });
    const user = userEvent.setup();
    const zone = await screen.findByRole('region', { name: 'Document' });
    await user.click(await within(zone).findByRole('button', { name: 'Edit' }));
    const again = await within(zone).findByRole<HTMLTextAreaElement>('textbox', { name: 'Body' });
    again.setSelectionRange(8, 8);
    paste(again, png('b.png'));

    await waitFor(() => expect(again).toHaveValue('Before. ![b.png](./assets/b.png)After.'));
    expect(uploads.map((upload) => upload.name)).toEqual(['b.png']);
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
