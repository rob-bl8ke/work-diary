import { describe, expect, it } from 'vitest';
import type { EntrySummaryDto } from '@work-diary/shared';
import { linkSuggestions, openLinkAt } from './linkMenu';

const entry = (slug: string, title: string, type = 'event'): EntrySummaryDto => ({
  slug,
  title,
  type,
  date: `${slug.slice(0, 10)}T09:00`,
  tags: [],
  author: '',
  archived: false,
});

const OPEN = '2026-11-04T1200-a-note';
const TARGET = '2026-10-02T1430-decided-on-react';

describe('the [[ link menu', () => {
  // Columns count from 1, as the editor's do.
  it('opens after [[ and covers what has been typed since', () => {
    expect(openLinkAt('See [[', 7)).toEqual({ startColumn: 5, endColumn: 7 });
    expect(openLinkAt('See [[decided on', 17)).toEqual({ startColumn: 5, endColumn: 17 });
  });

  it('takes in the closing brackets the editor adds', () => {
    expect(openLinkAt('[[re]] rest', 5)).toEqual({ startColumn: 1, endColumn: 7 });
    expect(openLinkAt('[[re] rest', 5)).toEqual({ startColumn: 1, endColumn: 6 });
  });

  it.each([
    ['a single bracket', 'See [', 6],
    ['plain text', 'See this', 9],
    ['a closed pair', '[[a]] b', 8],
    ['brackets after the cursor', 'See [[', 5],
  ])('stays shut after %s', (_name, line, column) => {
    expect(openLinkAt(line, column)).toBeUndefined();
  });

  it('offers events and artifacts by title, leaving out snapshots, the open document and unlinkable files', () => {
    const suggestions = linkSuggestions(
      [
        entry(TARGET, 'Decided on React', 'adr'),
        entry('2025-12-01T0900-an-event', 'An event'),
        entry(OPEN, 'Open one', 'note'),
        entry('2026-10-03T0900-frozen', 'Frozen', 'snapshot'),
        entry('README', 'Read me', 'note'),
      ],
      OPEN,
    );
    expect(suggestions.map((s) => s.title)).toEqual(['Decided on React', 'An event']);
    expect(suggestions[0]!.filterText).toBe('[[Decided on React');
    expect(suggestions[0]!.insertText).toBe(`[Decided on React](../../2026/10/${TARGET}.md)`);
  });

  it.each([
    ['2026/10', 'the same month'],
    ['2026/03', 'another month'],
    ['2024/10', 'another year'],
  ])('writes a path that resolves from a file in %s (%s)', (folder) => {
    const insertText = linkSuggestions([entry(TARGET, 'T')], OPEN)[0]!.insertText;
    const href = /\((.*)\)$/.exec(insertText)![1]!;
    expect(new URL(href, `file:///vault/${folder}/source.md`).pathname).toBe(`/vault/2026/10/${TARGET}.md`);
  });

  it('keeps a title from being struck through, emphasised, decoded or split across table cells', () => {
    const [suggestion] = linkSuggestions([entry(TARGET, '~a~ _b_ &copy; c|d')], OPEN);
    expect(suggestion!.insertText).toBe(
      `[\\~a\\~ \\_b\\_ \\&copy; c\\|d](../../2026/10/${TARGET}.md)`,
    );
  });

  it('keeps a title with Markdown punctuation from breaking the link', () => {
    const [suggestion] = linkSuggestions([entry(TARGET, 'Use [x] *now* `ok` <b> \\o')], OPEN);
    expect(suggestion!.insertText).toBe(
      `[Use \\[x\\] \\*now\\* \\\`ok\\\` \\<b\\> \\\\o](../../2026/10/${TARGET}.md)`,
    );
  });
});
