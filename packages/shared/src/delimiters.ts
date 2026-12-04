/** What opens and closes a placeholder. */
export interface Delimiters {
  prefix: string;
  suffix: string;
}

/** The frontmatter fields a template sets its own delimiters in. */
export interface DelimiterFields {
  'delimiter-prefix'?: string;
  'delimiter-suffix'?: string;
}

export const DELIMITER_FIELDS = ['delimiter-prefix', 'delimiter-suffix'] as const;

export const DEFAULT_DELIMITERS: Readonly<Delimiters> = { prefix: '{{', suffix: '}}' };

export const MAX_DELIMITER_LENGTH = 10;

/** Whether a delimiter field holds nothing, so that it sets no delimiter. */
export function isUnsetDelimiter(value: unknown): boolean {
  return value === undefined || value === null || value === '';
}

/** Why a pair cannot be used as delimiters, or undefined if it can. Setting neither is fine. */
export function delimiterProblem(prefix: unknown, suffix: unknown): string | undefined {
  if (isUnsetDelimiter(prefix) && isUnsetDelimiter(suffix)) return undefined;
  if (isUnsetDelimiter(prefix) || isUnsetDelimiter(suffix)) return 'Set both delimiters, or neither.';
  if (typeof prefix !== 'string' || typeof suffix !== 'string') return 'Delimiters must be text.';
  if (Math.max(prefix.length, suffix.length) > MAX_DELIMITER_LENGTH) {
    return `A delimiter may be at most ${MAX_DELIMITER_LENGTH} characters.`;
  }
  if (/[\r\n]/.test(prefix + suffix)) return 'A delimiter cannot contain a line break.';
  if (prefix === suffix) return 'The prefix and suffix must differ.';
  return undefined;
}

/** The delimiter fields as a frontmatter writes them, '' for one it leaves out or gives no text. */
export function writtenDelimiters(frontmatter: object): Delimiters {
  const fields = frontmatter as Record<string, unknown>;
  const text = (value: unknown) => (typeof value === 'string' ? value : '');
  return { prefix: text(fields['delimiter-prefix']), suffix: text(fields['delimiter-suffix']) };
}

/** The delimiters a written pair puts in force: itself, or the defaults if it is blank or unusable. */
export function delimitersInForce({ prefix, suffix }: Delimiters): Delimiters {
  const own = prefix !== '' && delimiterProblem(prefix, suffix) === undefined;
  return own ? { prefix, suffix } : { ...DEFAULT_DELIMITERS };
}

/** The delimiters of the template with this frontmatter. */
export function delimitersOf(frontmatter: object): Delimiters {
  return delimitersInForce(writtenDelimiters(frontmatter));
}
