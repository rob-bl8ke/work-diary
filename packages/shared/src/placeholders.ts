import { fromMarkdown } from 'mdast-util-from-markdown';
import { gfmFromMarkdown } from 'mdast-util-gfm';
import { gfm } from 'micromark-extension-gfm';
import { DEFAULT_DELIMITERS, type Delimiters } from './delimiters';
import { applyTransforms, isTransform, parsePipeline, type TransformCall } from './transforms';

/** One `{{name}}` in a body, or `{{name | fn | fn(arg)}}`, between whichever delimiters are in force. */
export interface Placeholder {
  name: string;
  /** What its value passes through, in the order written. */
  transforms: readonly TransformCall[];
  /** Where it starts in the body, and where the text after it starts. */
  start: number;
  end: number;
}

/** The text as a pattern matching just itself. */
export const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * A name that looks like an identifier, then any piped transforms, with spaces or tabs allowed
 * inside the delimiters. Neither the name nor a transform runs into a delimiter, and outside
 * quotes a transform holds no braces. Quotes may hold anything but a line break.
 */
function placeholderPattern({ prefix, suffix }: Delimiters): RegExp {
  const open = escapeRegExp(prefix);
  const close = escapeRegExp(suffix);
  const within = `(?!${open}|${close})`;
  const name = `[A-Za-z_](?:(?!${close})[\\w.-])*`;
  const quoted = `"[^"\\r\\n]*"|'[^'\\r\\n]*'`;
  // Where a delimiter is written with a parenthesis, a transform's call is taken whole, so that
  // its own are not read as one. A `(` then only ever starts such a group: were it also a plain
  // character, an unclosed run of them would take exponential time to give up on.
  const parenthesised = /^[()]/.test(prefix) || /^[()]/.test(suffix);
  const call = parenthesised ? `\\((?:${quoted}|(?!${close})[^()|{}"'\\r\\n])*\\)|` : '';
  const plain = `${within}[^${parenthesised ? '(' : ''}|{}"'\\r\\n]`;
  const argument = `${quoted}|${call}${plain}`;
  const pipeline = `(?:${within}\\|(?:${argument})*)*`;
  return new RegExp(`${open}[ \\t]*(${name})[ \\t]*(${pipeline})${close}`, 'g');
}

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
export function findPlaceholders(body: string, delimiters: Delimiters = DEFAULT_DELIMITERS): Placeholder[] {
  const matches = [...body.matchAll(placeholderPattern(delimiters))];
  // Parsing is only worth it when there is something it could rule out.
  if (matches.length === 0) return [];
  const skipped = mermaidFences(body);
  return matches.flatMap((match) => {
    const start = match.index!;
    if (skipped.some((fence) => start >= fence.start && start < fence.end)) return [];
    const transforms = parsePipeline(match[2]!);
    // A pipe with nothing after it, as in `a || b`, is some other language's braces.
    if (!transforms) return [];
    return [{ name: match[1]!, transforms, start, end: start + match[0].length }];
  });
}

/** The variables a body asks for: each distinct placeholder name, in the order first written. */
export function extractVariables(body: string, delimiters?: Delimiters): string[] {
  return [...new Set(findPlaceholders(body, delimiters).map((placeholder) => placeholder.name))];
}

/** The names piped to in a body that are no built-in transform, each once, in the order written. */
export function findUnknownTransforms(body: string, delimiters?: Delimiters): string[] {
  const names = findPlaceholders(body, delimiters).flatMap((placeholder) => placeholder.transforms.map((call) => call.name));
  return [...new Set(names.filter((name) => !isTransform(name)))];
}

/**
 * The body with each variable's value put into its placeholders, through their transforms. A
 * placeholder stays as written if its variable is blank and has no `default`, or it pipes to an
 * unknown transform.
 */
export function renderPlaceholders(body: string, values: ReadonlyMap<string, string>, delimiters?: Delimiters): string {
  let rendered = '';
  let copied = 0;
  for (const placeholder of findPlaceholders(body, delimiters)) {
    const filled = applyTransforms(values.get(placeholder.name) ?? '', placeholder.transforms);
    if (filled === undefined) continue;
    rendered += body.slice(copied, placeholder.start) + filled;
    copied = placeholder.end;
  }
  return rendered + body.slice(copied);
}
