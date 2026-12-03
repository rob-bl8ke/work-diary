// The `[[` link menu, apart from the editor that shows it.
import { isSlug, linkPath, type EntrySummaryDto } from '@work-diary/shared';

/** `[[` and whatever has been typed after it, up to the cursor. */
const OPENED = /\[\[[^[\]]*$/;
/** The closing brackets the editor adds by itself. */
const CLOSING = /^\]{0,2}/;

/** The span of a line that choosing from the menu replaces. Columns count from 1. */
export interface LinkRange {
  startColumn: number;
  endColumn: number;
}

/** Where the menu applies with the cursor at `column` of `line`, or undefined if `[[` is not open there. */
export function openLinkAt(line: string, column: number): LinkRange | undefined {
  const opened = OPENED.exec(line.slice(0, column - 1));
  if (!opened) return undefined;
  const closing = CLOSING.exec(line.slice(column - 1))![0];
  return { startColumn: opened.index + 1, endColumn: column + closing.length };
}

export interface LinkSuggestion {
  title: string;
  /** Type and day, to tell apart entries with like titles. */
  detail: string;
  /** What the typed text, `[[` included, is matched against. */
  filterText: string;
  /** The Markdown link that replaces it. */
  insertText: string;
}

/** Keeps a title's punctuation from being read as Markdown, or from ending the link text early. */
function escapeLinkText(title: string): string {
  return title.replace(/[\\`*_~&|[\]<>]/g, '\\$&');
}

/** What the menu offers while `openSlug` is being edited, in the order given. */
export function linkSuggestions(entries: readonly EntrySummaryDto[], openSlug: string): LinkSuggestion[] {
  return entries
    .filter((entry) => entry.slug !== openSlug && entry.type !== 'snapshot' && isSlug(entry.slug))
    .map(({ slug, title, type, date }) => ({
      title,
      detail: [type, date.slice(0, 10)].filter(Boolean).join(' · '),
      filterText: `[[${title}`,
      insertText: `[${escapeLinkText(title)}](${linkPath(slug)})`,
    }));
}
