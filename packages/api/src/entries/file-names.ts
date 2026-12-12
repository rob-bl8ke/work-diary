/** Keeps file names well within file-system limits, including Windows' 260-character paths. */
const MAX_LENGTH = 80;

/**
 * `text` as part of a file name: lower-case words joined by hyphens, cut between words where it is
 * too long. Empty where it has no Latin letters or digits.
 */
export function kebabName(text: string): string {
  const kebab = text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
  if (kebab.length <= MAX_LENGTH) return kebab;
  // One character past the limit, so a word that ends exactly on it is kept.
  const lastBreak = kebab.slice(0, MAX_LENGTH + 1).lastIndexOf('-');
  return kebab.slice(0, lastBreak > 0 ? lastBreak : MAX_LENGTH);
}
