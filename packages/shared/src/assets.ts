import { markdownDestinations } from './markdown';

/** The folder beside a document that holds its images. */
export const ASSETS_FOLDER = 'assets';

export const MAX_IMAGE_BYTES = 20 * 1024 * 1024;

/** The kinds of file taken as images; the API judges which a file is by its content. */
export const IMAGE_CONTENT_TYPES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/svg+xml'] as const;

/** The rule in words, for refusals. */
export const IMAGE_RULE = 'An image must be PNG, JPEG, GIF, WebP or SVG, up to 20 MB.';

/** A link into the assets folder, the file's name captured. */
const ASSET_URL = new RegExp(`^(?:\\.[/\\\\])?${ASSETS_FOLDER}[/\\\\]([\\s\\S]*)$`);

/** Whether `name` names a file of that folder and nothing outside it. */
export function isAssetName(name: string): boolean {
  return name !== '' && !name.startsWith('.') && !/[/\\\0]/.test(name);
}

/** What POST /api/entries/:slug/assets gives: the name the image was saved under. */
export interface ImageDto {
  name: string;
}

/** One item of GET /api/entries/:slug/assets: an image of the folder beside the document. */
export interface FolderImageDto {
  name: string;
  /** In bytes. */
  size: number;
  /** The document's saved body refers to it. */
  inDocument: boolean;
  /** A Markdown file of the diary, this document and snapshots included, refers to it, so it cannot be deleted. */
  used: boolean;
}

/** A name as part of a link's destination, where a space or a bracket would end it. */
export function nameInLink(name: string): string {
  return encodeURIComponent(name).replace(/\(/g, '%28').replace(/\)/g, '%29');
}

/** The link a document writes to an image of its folder. */
export function assetLink(name: string): string {
  return `./${ASSETS_FOLDER}/${name}`;
}

/**
 * The file a link in a body points to, if it points into the document's assets folder: written
 * with `/` or `\`, with or without the leading `./`, and possibly percent-encoded.
 */
export function linkedAsset(url: string): string | undefined {
  // A query or fragment, as written. Encoded, `?` and `#` are part of the name.
  if (/[?#]/.test(url)) return undefined;
  let decoded: string;
  try {
    decoded = decodeURIComponent(url);
  } catch {
    return undefined;
  }
  const name = ASSET_URL.exec(decoded)?.[1];
  return name !== undefined && isAssetName(name) ? name : undefined;
}

/** With every percent-encoding read, `/` for `\` and no capitals, to be searched for names. */
function normalisedForSearch(text: string): string {
  return text
    .replace(/(?:%[0-9a-f]{2})+/gi, (encoded) => {
      try {
        return decodeURIComponent(encoded);
      } catch {
        return encoded;
      }
    })
    .replace(/\\/g, '/')
    .toLowerCase();
}

/** Where a text can name a file: as written, and as its links read. */
export function referenceTexts(raw: string): string[] {
  return [raw, ...markdownDestinations(raw).map(({ url }) => url)].map(normalisedForSearch);
}

/** The path written just before a name: what runs up to it unbroken by space, bracket or quote. */
const PATH_BEFORE = /[^\s()<>[\]"'`]*$/;
/** Ends the start of a longer file name. */
const NAME_CHARACTER = /[\p{L}\p{N}_.-]$/u;

/**
 * For each mention of the file in one of the `referenceTexts`, the path written before it. A
 * mention that is only the end of a longer name is not one.
 */
export function* pathsBefore(text: string, name: string): Generator<string, void, void> {
  const sought = name.toLowerCase();
  for (let at = text.indexOf(sought); at !== -1; at = text.indexOf(sought, at + 1)) {
    const before = PATH_BEFORE.exec(text.slice(Math.max(0, at - 200), at))![0];
    if (!NAME_CHARACTER.test(before)) yield before;
  }
}
