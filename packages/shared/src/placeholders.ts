import { fromMarkdown } from 'mdast-util-from-markdown';
import { gfmFromMarkdown } from 'mdast-util-gfm';
import { gfm } from 'micromark-extension-gfm';

/** One `{{name}}` in a body. */
export interface Placeholder {
  name: string;
  /** Where it starts in the body, and where the text after it starts. */
  start: number;
  end: number;
}

/** A name that looks like an identifier, with any spaces or tabs inside the delimiters. */
const PLACEHOLDER = /\{\{[ \t]*([A-Za-z_][\w.-]*)[ \t]*\}\}/g;

type MarkdownNode = ReturnType<typeof fromMarkdown> | ReturnType<typeof fromMarkdown>['children'][number];

/**
 * Where the body's Mermaid fences are. The body is parsed as the reading view parses it, so that
 * what is skipped is exactly what is drawn as a diagram.
 */
function mermaidFences(body: string): { start: number; end: number }[] {
  const found: { start: number; end: number }[] = [];
  // A stack, not recursion: nesting in a body has no limit.
  const unvisited: MarkdownNode[] = [fromMarkdown(body, { extensions: [gfm()], mdastExtensions: [gfmFromMarkdown()] })];
  for (let node = unvisited.pop(); node; node = unvisited.pop()) {
    // The language is the first word: a space written as an entity stays in `lang`.
    if (node.type === 'code' && node.lang?.split(/\s+/)[0] === 'mermaid') {
      found.push({ start: node.position!.start.offset!, end: node.position!.end.offset! });
    }
    if ('children' in node) for (const child of node.children) unvisited.push(child);
  }
  return found;
}

/** Every placeholder of a template's body, in the order written. Mermaid fences hold none. */
export function findPlaceholders(body: string): Placeholder[] {
  const matches = [...body.matchAll(PLACEHOLDER)];
  // Parsing is only worth it when there is something it could rule out.
  if (matches.length === 0) return [];
  const skipped = mermaidFences(body);
  return matches
    .map((match) => ({ name: match[1]!, start: match.index!, end: match.index! + match[0].length }))
    .filter(({ start }) => !skipped.some((fence) => start >= fence.start && start < fence.end));
}

/** The variables a body asks for: each distinct placeholder name, in the order first written. */
export function extractVariables(body: string): string[] {
  return [...new Set(findPlaceholders(body).map((placeholder) => placeholder.name))];
}

/**
 * The body with each variable's value put into its placeholders. A variable with no value, or a
 * blank one, leaves its placeholders as written.
 */
export function renderPlaceholders(body: string, values: ReadonlyMap<string, string>): string {
  let rendered = '';
  let copied = 0;
  for (const { name, start, end } of findPlaceholders(body)) {
    const value = values.get(name);
    if (value === undefined || value.trim() === '') continue;
    rendered += body.slice(copied, start) + value;
    copied = end;
  }
  return rendered + body.slice(copied);
}
