import { readFileSync } from 'fs';
import * as path from 'path';
import { parseEnv } from 'util';

/** Variables holding paths. In a .env file, relative ones start at the file's own folder. */
const PATH_VARIABLES = new Set(['WORK_DIARY_ROOT']);

function readIfPresent(file: string): string {
  try {
    return readFileSync(file, 'utf-8');
  } catch (err) {
    if (err instanceof Error && 'code' in err && err.code === 'ENOENT') return '';
    throw err;
  }
}

/** Adds the variables in a .env file to the environment. Variables already set take priority. */
export function loadEnv(file: string): void {
  for (const [name, value] of Object.entries(parseEnv(readIfPresent(file)))) {
    if (!value || process.env[name] !== undefined) continue;
    process.env[name] = PATH_VARIABLES.has(name) ? path.resolve(path.dirname(file), value) : value;
  }
}
