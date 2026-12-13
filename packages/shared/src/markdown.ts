import { fromMarkdown } from 'mdast-util-from-markdown';
import { gfmFromMarkdown } from 'mdast-util-gfm';
import { parse, postprocess, preprocess } from 'micromark';
import { gfm } from 'micromark-extension-gfm';
import { decodeString } from 'micromark-util-decode-string';

export type MarkdownNode = ReturnType<typeof fromMarkdown> | ReturnType<typeof fromMarkdown>['children'][number];

/**
 * Every node of a body, in the order they appear in it, a parent before its children. The body is
 * parsed as GitHub Flavored Markdown, as the reading view parses it, so that what is found in a
 * body is what is shown there.
 */
export function* markdownNodes(body: string): Generator<MarkdownNode, void, void> {
  // A stack, not recursion: nesting in a body has no limit.
  const unvisited: MarkdownNode[] = [fromMarkdown(body, { extensions: [gfm()], mdastExtensions: [gfmFromMarkdown()] })];
  for (let node = unvisited.pop(); node; node = unvisited.pop()) {
    yield node;
    if ('children' in node) {
      for (let i = node.children.length - 1; i >= 0; i--) unvisited.push(node.children[i]!);
    }
  }
}

/** Where a body writes what a link, image or definition points to. */
export interface Destination {
  /** Offsets into the body of the destination as written, without any `<` `>` around it. */
  start: number;
  end: number;
  /** What it points to, its escapes and character references read. */
  url: string;
}

/**
 * The destinations a body writes, in order. mdast does not say where in the body a URL was
 * written, so these are taken from the tokens it is built from.
 */
export function markdownDestinations(body: string): Destination[] {
  const chunks = preprocess()(body, undefined, true);
  const events = postprocess(parse({ extensions: [gfm()] }).document().write(chunks));
  return events.flatMap(([kind, token]) => {
    if (kind !== 'enter') return [];
    if (token.type !== 'resourceDestinationString' && token.type !== 'definitionDestinationString') return [];
    const start = token.start.offset;
    const end = token.end.offset;
    return [{ start, end, url: decodeString(body.slice(start, end)) }];
  });
}
