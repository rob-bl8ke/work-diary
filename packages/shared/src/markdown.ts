import { fromMarkdown } from 'mdast-util-from-markdown';
import { gfmFromMarkdown } from 'mdast-util-gfm';
import { gfm } from 'micromark-extension-gfm';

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
