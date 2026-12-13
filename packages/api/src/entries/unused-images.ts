import * as fs from 'fs/promises';
import * as path from 'path';
import { ASSETS_FOLDER, markdownDestinations } from '@work-diary/shared';
import { parseMarkdown } from '../content-root/frontmatter';
import { markdownFiles } from '../content-root/markdown-files';
import { assetLinksIn, readAsset } from './asset-files';
import { imageTypeOf } from './image-type';

/** An image of an assets folder. */
interface Image {
  folder: string;
  name: string;
}

/**
 * The images that would be left unused without `documents`: the files each links in the assets
 * folder beside it that no other Markdown file under `root` refers to. Where that cannot be told,
 * an image is left out, so that it is kept.
 */
export async function imagesUsedOnlyBy(root: string, documents: readonly string[]): Promise<string[]> {
  const going = new Set(documents.map((file) => path.resolve(file)));
  // Keyed without capitals: on some file systems two spellings are one file.
  const unused = new Map<string, Image>();
  for (const file of going) {
    for (const image of await imagesLinkedBy(file)) {
      unused.set(path.join(image.folder, image.name).toLowerCase(), image);
    }
  }

  for await (const file of markdownFiles(root)) {
    if (unused.size === 0) break;
    if (going.has(path.resolve(file))) continue;
    const texts = referenceTexts(await readText(file));
    const folder = path.dirname(file);
    for (const [key, image] of unused) {
      if (texts.some((text) => mayReferTo(text, folder, image))) unused.delete(key);
    }
  }

  return [...unused.values()].map(({ folder, name }) => path.join(folder, name));
}

/**
 * A file's text, or '' if it has gone. NULs are dropped, so that names are still found in a file
 * saved as UTF-16.
 */
async function readText(file: string): Promise<string> {
  try {
    return (await fs.readFile(file, 'utf-8')).replace(/\0/g, '');
  } catch (err: unknown) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return '';
    throw err;
  }
}

/** The images the document's body links in the assets folder beside it. */
async function imagesLinkedBy(file: string): Promise<Image[]> {
  const raw = await readText(file);
  let body = raw;
  try {
    body = parseMarkdown(raw).content;
  } catch {
    // Frontmatter that cannot be parsed: the whole text is read for links.
  }
  const folder = path.join(path.dirname(file), ASSETS_FOLDER);
  const images: Image[] = [];
  for (const { name } of assetLinksIn(body)) {
    const content = await readAsset(folder, name);
    if (content && imageTypeOf(content)) images.push({ folder, name });
  }
  return images;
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

/** Where a file can name an image: its text as written, and what its links read as. */
function referenceTexts(raw: string): string[] {
  return [raw, ...markdownDestinations(raw).map(({ url }) => url)].map(normalisedForSearch);
}

/** The path written just before a name: what runs up to it unbroken by space, bracket or quote. */
const PATH_BEFORE = /[^\s()<>[\]"'`]*$/;
/** Ends the start of a longer file name. */
const NAME_CHARACTER = /[\p{L}\p{N}_.-]$/u;
/** A relative path into an assets folder, written so plainly that where it leads is certain. */
const ASSETS_PATH = /^(?=\.\.?\/|assets\/)(?:(?:\.\.?|\d{4}|\d{2}|assets)\/)+$/;

/**
 * Whether `text`, of a file in `folder`, names the image in any way that is not certainly another
 * file: a longer name, or a relative path leading to another folder.
 */
function mayReferTo(text: string, folder: string, image: Image): boolean {
  const name = image.name.toLowerCase();
  const target = path.resolve(image.folder).toLowerCase();
  for (let at = text.indexOf(name); at !== -1; at = text.indexOf(name, at + 1)) {
    const before = PATH_BEFORE.exec(text.slice(Math.max(0, at - 200), at))![0];
    if (NAME_CHARACTER.test(before)) continue;
    if (ASSETS_PATH.test(before) && path.resolve(folder, before).toLowerCase() !== target) continue;
    return true;
  }
  return false;
}
