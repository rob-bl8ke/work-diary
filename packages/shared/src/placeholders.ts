import { fromMarkdown } from 'mdast-util-from-markdown';
import { gfmFromMarkdown } from 'mdast-util-gfm';
import { gfm } from 'micromark-extension-gfm';
import { applyTransforms, isTransform, parsePipeline, type TransformCall } from './transforms';

/** One `{{name}}` in a body, or `{{name | fn | fn(arg)}}`. */
export interface Placeholder {
  name: string;
  /** What its value passes through, in the order written. */
  transforms: readonly TransformCall[];
  /** Where it starts in the body, and where the text after it starts. */
  start: number;
  end: number;
}

/**
 * A name that looks like an identifier, then any piped transforms, with spaces or tabs allowed
 * inside the delimiters. Quotes in a transform may hold anything but a line break.
 */
const PLACEHOLDER = /\{\{[ \t]*([A-Za-z_][\w.-]*)[ \t]*((?:\|(?:"[^"\r\n]*"|'[^'\r\n]*'|[^|{}"'\r\n])*)*)\}\}/g;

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
export function extractVariables(body: string): string[] {
  return [...new Set(findPlaceholders(body).map((placeholder) => placeholder.name))];
}

/** The names piped to in a body that are no built-in transform, each once, in the order written. */
export function findUnknownTransforms(body: string): string[] {
  const names = findPlaceholders(body).flatMap((placeholder) => placeholder.transforms.map((call) => call.name));
  return [...new Set(names.filter((name) => !isTransform(name)))];
}

/**
 * The body with each variable's value put into its placeholders, through their transforms. A
 * placeholder stays as written if its variable is blank and has no `default`, or it pipes to an
 * unknown transform.
 */
export function renderPlaceholders(body: string, values: ReadonlyMap<string, string>): string {
  let rendered = '';
  let copied = 0;
  for (const placeholder of findPlaceholders(body)) {
    const filled = applyTransforms(values.get(placeholder.name) ?? '', placeholder.transforms);
    if (filled === undefined) continue;
    rendered += body.slice(copied, placeholder.start) + filled;
    copied = placeholder.end;
  }
  return rendered + body.slice(copied);
}
