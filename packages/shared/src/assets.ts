/** The folder beside a document that holds its images. */
export const ASSETS_FOLDER = 'assets';

export const MAX_IMAGE_BYTES = 20 * 1024 * 1024;

/** The kinds of file taken as images; the API judges which a file is by its content. */
export const IMAGE_CONTENT_TYPES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/svg+xml'] as const;

/** The rule in words, for refusals. */
export const IMAGE_RULE = 'An image must be PNG, JPEG, GIF, WebP or SVG, up to 20 MB.';

/** A link into the assets folder, the file's name captured. */
const ASSET_URL = new RegExp(`^(?:\\.[/\\\\])?${ASSETS_FOLDER}[/\\\\]([^?#]*)$`);

/** Whether `name` names a file of that folder and nothing outside it. */
export function isAssetName(name: string): boolean {
  return name !== '' && !name.startsWith('.') && !/[/\\\0]/.test(name);
}

/** What POST /api/entries/:slug/assets gives: the name the image was saved under. */
export interface ImageDto {
  name: string;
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
  let decoded: string;
  try {
    decoded = decodeURIComponent(url);
  } catch {
    return undefined;
  }
  const name = ASSET_URL.exec(decoded)?.[1];
  return name !== undefined && isAssetName(name) ? name : undefined;
}
