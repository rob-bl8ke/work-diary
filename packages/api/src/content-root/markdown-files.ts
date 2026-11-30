import * as fs from 'fs/promises';
import * as path from 'path';

/** Yields the path of every .md file below `dir`, ignoring dot-directories and node_modules. */
export async function* markdownFiles(dir: string): AsyncGenerator<string> {
  for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name.startsWith('.') || entry.name === 'node_modules') continue;
      yield* markdownFiles(full);
    } else if (entry.name.endsWith('.md')) {
      yield full;
    }
  }
}
