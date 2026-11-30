const HAS_WORD_CHARACTER = /[\p{L}\p{N}]/u;

/**
 * Turns what a user typed into an FTS5 MATCH expression: every word must match, each as a
 * prefix. Quoting keeps FTS5 from reading punctuation or AND/OR/NOT as query syntax.
 * Returns undefined when there is nothing to search for.
 */
export function toMatchQuery(input: string): string | undefined {
  const terms = input
    // Control characters split words too: FTS5 rejects a string containing NUL.
    .split(/[\s\p{Cc}]+/u)
    .filter((word) => HAS_WORD_CHARACTER.test(word))
    .map((word) => `"${word.replace(/"/g, '""')}"*`);
  return terms.length > 0 ? terms.join(' ') : undefined;
}
