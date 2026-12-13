import { openImage } from './webp';

/** An image over this many bytes is offered a smaller copy before it is saved. */
export const OPTIMIZE_OVER_BYTES = 200 * 1024;

/** The widest a copy is scaled down to, so that the text of a screenshot stays legible. */
const SCALED_WIDTH = 1920;
const QUALITY = 0.9;

/** A decoded image that can be encoded as WebP. */
export interface OpenedImage {
  width: number;
  /** The image at that width, its shape kept; null where WebP cannot be made. Quality 1 is lossless. */
  encode: (width: number, quality: number) => Promise<Blob | null>;
  close: () => void;
}

export type OpenImage = (file: File) => Promise<OpenedImage>;

/** A smaller copy of an image, or why there is none. */
export type Optimized = { optimized: File } | { why: string };

type Kind = 'PNG' | 'JPEG' | 'WebP' | 'GIF' | 'SVG';

const NO_WEBP = { why: 'This browser could not make a WebP copy.' };

/** The bytes as characters, one each. */
const textAt = (bytes: Uint8Array, start: number, length: number) =>
  String.fromCharCode(...bytes.subarray(start, start + length));

/** Judged by content, as the API does. An SVG, which is text, by what the browser calls it. */
function kindOf(bytes: Uint8Array, type: string): Kind | undefined {
  if (textAt(bytes, 0, 8) === '\x89PNG\r\n\x1a\n') return 'PNG';
  if (textAt(bytes, 0, 3) === '\xff\xd8\xff') return 'JPEG';
  if (textAt(bytes, 0, 4) === 'RIFF' && textAt(bytes, 8, 4) === 'WEBP') return 'WebP';
  if (textAt(bytes, 0, 4) === 'GIF8') return 'GIF';
  return type === 'image/svg+xml' ? 'SVG' : undefined;
}

/** Whether a PNG or WebP moves, which a copy drawn from it would not. */
function isAnimated(kind: Kind, bytes: Uint8Array): boolean {
  if (kind === 'WebP') return textAt(bytes, 12, 4) === 'VP8X' && (bytes[20]! & 0x02) !== 0;
  if (kind !== 'PNG') return false;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  // Chunks of length, name, data and checksum. An animation is declared before the picture data.
  for (let at = 8; at + 8 <= bytes.length; at += 12 + view.getUint32(at)) {
    const name = textAt(bytes, at + 4, 4);
    if (name === 'acTL') return true;
    if (name === 'IDAT') break;
  }
  return false;
}

/** Tries each way of making the image smaller until one is small enough, else keeps the smallest. */
async function shrink(image: OpenedImage, lossless: boolean): Promise<Blob | null> {
  const scaled = Math.min(image.width, SCALED_WIDTH);
  const steps = [
    ...(lossless ? [{ width: image.width, quality: 1 }] : []),
    { width: image.width, quality: QUALITY },
    ...(scaled < image.width ? [{ width: scaled, quality: QUALITY }] : []),
  ];
  let best: Blob | null = null;
  for (const { width, quality } of steps) {
    const copy = await image.encode(width, quality);
    if (!copy) continue;
    if (copy.size <= OPTIMIZE_OVER_BYTES) return copy;
    if (!best || copy.size < best.size) best = copy;
  }
  return best;
}

/** A WebP copy of a PNG, JPEG or WebP that is smaller than it. Undefined for a file that is no image. */
export async function optimizeImage(file: File, open: OpenImage = openImage): Promise<Optimized | undefined> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const kind = kindOf(bytes, file.type);
  if (!kind) return undefined;
  if (kind === 'GIF' || kind === 'SVG') return { why: `${kind} images are not optimized.` };
  if (isAnimated(kind, bytes)) return { why: 'Animated images are not optimized.' };

  let copy: Blob | null;
  try {
    const image = await open(file);
    try {
      copy = await shrink(image, kind === 'PNG');
    } finally {
      image.close();
    }
  } catch {
    return NO_WEBP;
  }
  if (!copy) return NO_WEBP;
  if (copy.size >= file.size) return { why: 'Optimizing would not make it smaller.' };
  const name = `${file.name.replace(/\.[^.]*$/, '')}.webp`;
  return { optimized: new File([copy], name, { type: 'image/webp' }) };
}

/** A file's size as it is shown, rounded up so that one over a limit never reads as the limit. */
export const sizeOf = (bytes: number) =>
  bytes < 1024 * 1024 ? `${Math.ceil(bytes / 1024)} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`;
