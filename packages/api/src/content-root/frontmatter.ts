// The only module that should import gray-matter: its defaults execute `---js` frontmatter.
import matter from 'gray-matter';

function rejectJavaScript(): never {
  throw new Error('JavaScript frontmatter is not supported');
}

// Passing options also disables gray-matter's cache, which returns unparsed data after a
// failed parse.
const OPTIONS = { engines: { javascript: rejectJavaScript } };

/** Splits a markdown document into frontmatter and body. Throws if it cannot be parsed. */
export function parseMarkdown(raw: string) {
  const { data, content } = matter(raw, OPTIONS);
  return { data, content };
}

/** Builds a markdown document. The body is written as given, never parsed for frontmatter. */
export function stringifyMarkdown(body: string, data: object): string {
  // Given a string, matter.stringify would parse it first; given an object, it does not.
  return matter.stringify({ content: body }, data);
}
