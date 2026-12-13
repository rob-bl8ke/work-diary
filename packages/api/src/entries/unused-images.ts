import * as fs from 'fs/promises';
import * as path from 'path';
import { ASSETS_FOLDER, pathsBefore, referenceTexts } from '@work-diary/shared';
import { parseMarkdown } from '../content-root/frontmatter';
import { markdownFiles } from '../content-root/markdown-files';
import { assetLinksIn, readAsset } from './asset-files';
import { imageTypeOf } from './image-type';

/** An image of an assets folder. */
export interface Image {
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
  const linked: Image[] = [];
  for (const file of going) linked.push(...(await imagesLinkedBy(file)));
  // Once each: on some file systems two spellings are one file.
  const once = new Map(linked.map((image) => [path.join(image.folder, image.name).toLowerCase(), image]));
  const unused = await unreferencedImages(root, [...once.values()], going);
  return unused.map(({ folder, name }) => path.join(folder, name));
}

/** Those of `images` that no Markdown file under `root` refers to, the files in `ignoring` aside. */
export async function unreferencedImages<T extends Image>(
  root: string,
  images: readonly T[],
  ignoring: ReadonlySet<string> = new Set(),
): Promise<T[]> {
  const unused = new Set(images);

  for await (const file of markdownFiles(root)) {
    if (unused.size === 0) break;
    if (ignoring.has(path.resolve(file))) continue;
    const texts = referenceTexts(await readText(file));
    const folder = path.dirname(file);
    for (const image of unused) {
      if (texts.some((text) => mayReferTo(text, folder, image))) unused.delete(image);
    }
  }

  return [...unused];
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

/** A relative path into an assets folder, written so plainly that where it leads is certain. */
const ASSETS_PATH = /^(?=\.\.?\/|assets\/)(?:(?:\.\.?|\d{4}|\d{2}|assets)\/)+$/;

/**
 * Whether `text`, one of the `referenceTexts` of a file in `folder`, names the image in any way
 * that is not certainly another file: a longer name, or a relative path leading to another folder.
 */
export function mayReferTo(text: string, folder: string, image: Image): boolean {
  const target = path.resolve(image.folder).toLowerCase();
  for (const before of pathsBefore(text, image.name)) {
    if (ASSETS_PATH.test(before) && path.resolve(folder, before).toLowerCase() !== target) continue;
    return true;
  }
  return false;
}
