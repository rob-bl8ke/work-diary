import { describe, expect, it } from 'vitest';
import { OPTIMIZE_OVER_BYTES, optimizeImage, type OpenImage } from './optimizeImage';

/** The smaller copy offered, if one is. */
async function copyOf(source: File, open: OpenImage): Promise<File | undefined> {
  const result = await optimizeImage(source, open);
  return result && 'optimized' in result ? result.optimized : undefined;
}

const SIGNATURES = {
  png: '\x89PNG\r\n\x1a\n',
  jpeg: '\xff\xd8\xff\xe0',
  webp: 'RIFF\0\0\0\0WEBPVP8 ',
  gif: 'GIF89a',
} as const;

/** A file of that many bytes that starts as its kind does. */
function file(name: string, start: string, size = 500_000): File {
  const bytes = new Uint8Array(size);
  bytes.set(Array.from(start, (c) => c.charCodeAt(0)));
  return new File([bytes], name);
}

/** An image whose encodings come out at the given sizes, in the order asked for. */
function encoding(width: number, ...sizes: (number | null)[]) {
  const asked: { width: number; quality: number }[] = [];
  let closed = false;
  const open: OpenImage = async () => ({
    width,
    encode: async (to, quality) => {
      const size = sizes[asked.length];
      asked.push({ width: to, quality });
      return size == null ? null : new Blob([new Uint8Array(size)], { type: 'image/webp' });
    },
    close: () => {
      closed = true;
    },
  });
  return { open, asked, closed: () => closed };
}

describe('optimizing an image', () => {
  it('takes a lossless WebP of a PNG that is small enough', async () => {
    const image = encoding(2560, 100_000);

    const optimized = await copyOf(file('Login.png', SIGNATURES.png), image.open);

    expect(image.asked).toEqual([{ width: 2560, quality: 1 }]);
    expect(optimized).toMatchObject({ name: 'Login.webp', type: 'image/webp', size: 100_000 });
    expect(image.closed()).toBe(true);
  });

  // Text is what a screenshot is read for: neither the quality nor the width goes lower than this.
  it('keeps a large screenshot legible, going no lower than quality 0.9 at 1920 px', async () => {
    const image = encoding(3840, 900_000, 600_000, OPTIMIZE_OVER_BYTES);

    const optimized = await copyOf(file('shot.png', SIGNATURES.png), image.open);

    expect(image.asked).toEqual([
      { width: 3840, quality: 1 },
      { width: 3840, quality: 0.9 },
      { width: 1920, quality: 0.9 },
    ]);
    expect(optimized?.size).toBe(OPTIMIZE_OVER_BYTES);
  });

  it.each(['jpeg', 'webp'] as const)('does not try lossless for a %s source', async (kind) => {
    const image = encoding(3000, 100_000);

    await optimizeImage(file(`photo.${kind}`, SIGNATURES[kind]), image.open);

    expect(image.asked).toEqual([{ width: 3000, quality: 0.9 }]);
  });

  it('never enlarges, nor encodes the same thing twice', async () => {
    const image = encoding(1280, 400_000, 300_000);

    await optimizeImage(file('small.png', SIGNATURES.png), image.open);

    expect(image.asked).toEqual([
      { width: 1280, quality: 1 },
      { width: 1280, quality: 0.9 },
    ]);
  });

  it('offers the smallest try when none is small enough', async () => {
    const image = encoding(3840, 300_000, 450_000, 350_000);

    const optimized = await copyOf(file('shot.png', SIGNATURES.png), image.open);

    expect(optimized?.size).toBe(300_000);
  });

  it('gives up when no try is smaller than the original', async () => {
    const image = encoding(1000, 500_000);

    const result = await optimizeImage(file('photo.jpg', SIGNATURES.jpeg), image.open);

    expect(result).toEqual({ why: 'Optimizing would not make it smaller.' });
  });

  it('gives up where WebP cannot be encoded', async () => {
    const image = encoding(1000, null);

    const result = await optimizeImage(file('photo.jpg', SIGNATURES.jpeg), image.open);

    expect(result).toEqual({ why: 'This browser could not make a WebP copy.' });
    expect(image.closed()).toBe(true);
  });

  it('gives up on a picture that cannot be read', async () => {
    const result = await optimizeImage(file('broken.png', SIGNATURES.png), () => Promise.reject(new Error('decode')));

    expect(result).toEqual({ why: 'This browser could not make a WebP copy.' });
  });

  // Judged by content, as the API does, whatever the file is called.
  it.each([
    ['a GIF called .png', file('moving.png', SIGNATURES.gif), 'GIF images are not optimized.'],
    ['an SVG', new File(['<svg/>'], 'flow.svg', { type: 'image/svg+xml' }), 'SVG images are not optimized.'],
    ['an animated PNG', file('spin.png', `${SIGNATURES.png}\0\0\0\x08acTL`), 'Animated images are not optimized.'],
    ['an animated WebP', file('spin.webp', 'RIFF\0\0\0\0WEBPVP8X\x0a\0\0\0\x02'), 'Animated images are not optimized.'],
  ])('leaves %s alone', async (_, source, why) => {
    const image = encoding(1000, 100);

    expect(await optimizeImage(source, image.open)).toEqual({ why });
    expect(image.asked).toEqual([]);
  });

  it('has nothing to say about a file that is no image', async () => {
    expect(await optimizeImage(file('report.png', '%PDF-1.7'), encoding(1).open)).toBeUndefined();
  });
});
