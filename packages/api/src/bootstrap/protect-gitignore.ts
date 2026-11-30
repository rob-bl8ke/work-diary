import * as fs from 'fs/promises';
import * as path from 'path';

const PROTECTED_ENTRIES = ['.work-diary/', '.env'];
const HEADER = '# work-diary — generated index and local config';

function isNotFound(err: unknown): boolean {
  return err instanceof Error && 'code' in err && err.code === 'ENOENT';
}

async function exists(target: string): Promise<boolean> {
  try {
    await fs.access(target);
    return true;
  } catch (err) {
    if (isNotFound(err)) return false;
    throw err;
  }
}

/**
 * The closest .gitignore at or above `root`, without leaving the enclosing git
 * repository. Falls back to `root/.gitignore` when there is none, or when `root`
 * is not inside a repository.
 */
async function findGitignore(root: string): Promise<string> {
  const fallback = path.join(root, '.gitignore');
  let nearest: string | undefined;

  for (let dir = root; ; dir = path.dirname(dir)) {
    const candidate = path.join(dir, '.gitignore');
    if (!nearest && (await exists(candidate))) nearest = candidate;
    // `.git` is a directory in a normal clone and a file in a worktree.
    if (await exists(path.join(dir, '.git'))) return nearest ?? fallback;
    if (path.dirname(dir) === dir) return fallback;
  }
}

async function readIfPresent(file: string): Promise<string> {
  try {
    return await fs.readFile(file, 'utf-8');
  } catch (err) {
    if (isNotFound(err)) return '';
    throw err;
  }
}

/** Appends any missing protected entries; never rewrites existing lines. */
export async function protectGitignore(root: string): Promise<void> {
  const file = await findGitignore(root);
  const current = await readIfPresent(file);

  // Trailing whitespace only: git treats leading whitespace as part of the pattern.
  const present = new Set(current.split('\n').map((line) => line.trimEnd()));
  const missing = PROTECTED_ENTRIES.filter((entry) => !present.has(entry));
  if (missing.length === 0) return;

  const eol = current.includes('\r\n') ? '\r\n' : '\n';
  const separator = current === '' || current.endsWith('\n') ? '' : eol;
  const block = [HEADER, ...missing].map((line) => line + eol).join('');

  await fs.appendFile(file, separator + block, 'utf-8');
}
