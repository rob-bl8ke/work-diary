import { linkedSlug } from '@work-diary/shared';
import { fromMarkdown } from 'mdast-util-from-markdown';
import { gfmFromMarkdown } from 'mdast-util-gfm';
import { gfm } from 'micromark-extension-gfm';

type Node = ReturnType<typeof fromMarkdown> | ReturnType<typeof fromMarkdown>['children'][number];

/**
 * The Slugs of the documents a body links to, once each, in order of appearance. The body is
 * parsed as the reading view parses it, so what only looks like a link (in code, say) is not one.
 */
export function bodyLinks(body: string): string[] {
  // Parsing costs far more than this, and most bodies link to nothing.
  if (!body.includes('.md')) return [];
  const tree = fromMarkdown(body, { extensions: [gfm()], mdastExtensions: [gfmFromMarkdown()] });
  const definitions = new Map<string, string>();
  const links: ({ url: string } | { identifier: string })[] = [];
  // A stack, not recursion: nesting in a body has no limit.
  const pending: Node[] = [tree];
  while (pending.length > 0) {
    const node = pending.pop()!;
    if (node.type === 'link') links.push({ url: node.url });
    if (node.type === 'linkReference') links.push({ identifier: node.identifier });
    // Where two definitions share a label, the first wins.
    if (node.type === 'definition' && !definitions.has(node.identifier)) {
      definitions.set(node.identifier, node.url);
    }
    if ('children' in node) {
      for (let i = node.children.length - 1; i >= 0; i--) pending.push(node.children[i]!);
    }
  }
  const slugs = links.flatMap((link) => {
    const url = 'url' in link ? link.url : definitions.get(link.identifier);
    return (url === undefined ? undefined : linkedSlug(url)) ?? [];
  });
  return [...new Set(slugs)];
}
