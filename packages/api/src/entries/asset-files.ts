import * as fs from 'fs/promises';
import * as path from 'path';
import { assetLink, linkedAsset, markdownDestinations } from '@work-diary/shared';

/** What reading a file fails with where there is no file to read under that name. */
const NO_SUCH_FILE = new Set(['ENOENT', 'EISDIR', 'ENOTDIR', 'EINVAL', 'ENAMETOOLONG']);

/** A file of an assets folder, or nothing where there is none of that name. */
export async function readAsset(folder: string, name: string): Promise<Buffer | undefined> {
  try {
    return await fs.readFile(path.join(folder, name));
  } catch (err: unknown) {
    if (NO_SUCH_FILE.has((err as NodeJS.ErrnoException).code ?? '')) return undefined;
    throw err;
  }
}

/**
 * Saves a file in an assets folder as `stem` + `extension`, and returns the name it got. An
 * identical file of the name is reused; a different one is left alone and the new one numbered
 * `-2`, `-3`, …
 */
export async function saveAsset(folder: string, stem: string, extension: string, content: Buffer): Promise<string> {
  await fs.mkdir(folder, { recursive: true });
  for (let n = 1; ; n++) {
    const name = `${n === 1 ? stem : `${stem}-${n}`}${extension}`;
    const file = path.join(folder, name);
    try {
      // 'wx' fails rather than replaces an existing file.
      await fs.writeFile(file, content, { flag: 'wx' });
      return name;
    } catch (err: unknown) {
      if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err;
    }
    if (content.equals(await fs.readFile(file))) return name;
  }
}

/** A name as part of a link's destination, where a space or a bracket would end it. */
function inLink(name: string): string {
  return encodeURIComponent(name).replace(/\(/g, '%28').replace(/\)/g, '%29');
}

/** The links of a body into the assets folder beside it: the file each names, and where it is written. */
export function assetLinksIn(body: string): { start: number; end: number; name: string }[] {
  return markdownDestinations(body).flatMap(({ start, end, url }) => {
    const name = linkedAsset(url);
    return name === undefined ? [] : [{ start, end, name }];
  });
}

/**
 * Copies the files `body` links in the assets folder `from` into `to`, and returns the body as it
 * is to be written beside `to`: unchanged but for the links to a file that had to take another
 * name. A link to a file that is not there is left as it is.
 */
export async function copyLinkedAssets(body: string, from: string, to: string): Promise<string> {
  // Documents of one month share a folder. Parsing costs far more than these checks.
  if (from === to || !body.includes('assets')) return body;

  const links = assetLinksIn(body);
  const savedAs = new Map<string, string>();
  for (const { name } of links) {
    if (savedAs.has(name)) continue;
    const content = await readAsset(from, name);
    if (content === undefined) continue;
    const { name: stem, ext } = path.posix.parse(name);
    savedAs.set(name, await saveAsset(to, stem, ext, content));
  }

  let copied = '';
  let done = 0;
  for (const { start, end, name } of links) {
    const saved = savedAs.get(name);
    if (saved === undefined || saved === name) continue;
    copied += body.slice(done, start) + assetLink(inLink(saved));
    done = end;
  }
  return copied + body.slice(done);
}
