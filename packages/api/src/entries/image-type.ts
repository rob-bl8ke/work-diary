import { IMAGE_CONTENT_TYPES } from '@work-diary/shared';

export interface ImageType {
  contentType: (typeof IMAGE_CONTENT_TYPES)[number];
  /** The first is what a file is given when its own name has none of these. */
  extensions: readonly [string, ...string[]];
}

const PNG: ImageType = { contentType: 'image/png', extensions: ['png'] };
const JPEG: ImageType = { contentType: 'image/jpeg', extensions: ['jpg', 'jpeg'] };
const GIF: ImageType = { contentType: 'image/gif', extensions: ['gif'] };
const WEBP: ImageType = { contentType: 'image/webp', extensions: ['webp'] };
const SVG: ImageType = { contentType: 'image/svg+xml', extensions: ['svg'] };

/** What may come before an SVG's root element: space, the XML declaration, comments and a doctype. */
const PROLOGUE = [/^\s+/, /^<\?[^>]*\?>/, /^<!DOCTYPE[^[>]*(\[[^\]]*\]\s*)?>/i];

function isSvg(content: Buffer): boolean {
  let rest = content.toString('utf-8').replace(/^\uFEFF/, '');
  for (;;) {
    // Found by hand: a pattern for comments backtracks badly on one that never ends.
    const commentEnd = rest.startsWith('<!--') ? rest.indexOf('-->', 4) : -1;
    if (commentEnd !== -1) {
      rest = rest.slice(commentEnd + 3);
      continue;
    }
    const skipped = PROLOGUE.map((pattern) => pattern.exec(rest)?.[0]).find((match) => match !== undefined);
    if (skipped === undefined) return /^<svg[\s/>]/.test(rest);
    rest = rest.slice(skipped.length);
  }
}

const startsWith = (content: Buffer, bytes: string, at = 0) =>
  content.subarray(at, at + bytes.length).equals(Buffer.from(bytes, 'latin1'));

/** The kind of image the content is, whatever it is called; undefined for anything not taken. */
export function imageTypeOf(content: Buffer): ImageType | undefined {
  if (startsWith(content, '\x89PNG\r\n\x1a\n')) return PNG;
  if (startsWith(content, '\xff\xd8\xff')) return JPEG;
  if (startsWith(content, 'GIF87a') || startsWith(content, 'GIF89a')) return GIF;
  if (startsWith(content, 'RIFF') && startsWith(content, 'WEBP', 8)) return WEBP;
  return isSvg(content) ? SVG : undefined;
}
