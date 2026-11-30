import matter from 'gray-matter';
import * as path from 'path';
import type { EntrySummaryDto } from '@work-diary/shared';

export interface ParsedEntry extends EntrySummaryDto {
  body: string;
  sourceEvents: string[];
}

function rejectJavaScript(): never {
  throw new Error('JavaScript frontmatter is not supported');
}

// gray-matter evals `---js` frontmatter by default, and indexing reads every file in the vault.
// Passing options also disables its cache, which returns unparsed data after a failed parse.
const MATTER_OPTIONS = { engines: { javascript: rejectJavaScript } };

const WRITTEN_DATE = /^(\d{4}-\d{2}-\d{2})(?:[T ](\d{2}:\d{2}))?/;
const SLUG_TIMESTAMP =/^(\d{4}-\d{2}-\d{2})T(\d{2})(\d{2})-/;

function toText(value: unknown): string {
  return typeof value === 'string' || typeof value === 'number' ? String(value) : '';
}

/** Accepts a YAML list or a single value. */
function toList(value: unknown): string[] {
  return (Array.isArray(value) ? value : [value]).map(toText).filter((item) => item !== '');
}

/**
 * Normalises to YYYY-MM-DDTHH:MM, because the index orders dates as text. A missing or
 * unrecognised date falls back to the timestamp in the slug.
 */
function toDate(value: unknown, slug: string): string {
  // YAML reads unquoted dates as `Date`s, treating one without a UTC offset as UTC, so the
  // ISO form gives back the time as written.
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return value.toISOString().slice(0, 16);
  }
  const written = typeof value === 'string' ? WRITTEN_DATE.exec(value) : null;
  if (written) return `${written[1]}T${written[2] ?? '00:00'}`;
  const stamp = SLUG_TIMESTAMP.exec(slug);
  return stamp ? `${stamp[1]}T${stamp[2]}:${stamp[3]}` : '';
}

/** Reads a markdown file into its indexable fields. Throws if the frontmatter cannot be parsed. */
export function parseEntry(filePath: string, raw: string): ParsedEntry {
  const { data, content } = matter(raw, MATTER_OPTIONS);
  const slug = path.basename(filePath, '.md');

  return {
    slug,
    date: toDate(data['date'], slug),
    type: toText(data['type']),
    title: toText(data['title']) || slug,
    tags: toList(data['tags']),
    service: Array.isArray(data['service']) ? toList(data['service']) : toText(data['service']),
    author: toText(data['author']),
    body: content.trim(),
    sourceEvents: toList(data['source-events']),
  };
}

/** Stand-in for a file whose frontmatter is invalid: its whole text stays searchable. */
export function parseUnreadableEntry(filePath: string, raw: string): ParsedEntry {
  // Parsing an empty document yields the same defaults as a file with no frontmatter.
  return { ...parseEntry(filePath, ''), body: raw.trim() };
}
