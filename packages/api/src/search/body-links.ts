import { linkedSlug, markdownNodes } from '@work-diary/shared';

/**
 * The Slugs of the documents a body links to, once each, in order of appearance. The body is
 * parsed as the reading view parses it, so what only looks like a link (in code, say) is not one.
 */
export function bodyLinks(body: string): string[] {
  // Parsing costs far more than this, and most bodies link to nothing.
  if (!body.includes('.md')) return [];
  const definitions = new Map<string, string>();
  const links: ({ url: string } | { identifier: string })[] = [];
  for (const node of markdownNodes(body)) {
    if (node.type === 'link') links.push({ url: node.url });
    if (node.type === 'linkReference') links.push({ identifier: node.identifier });
    // Where two definitions share a label, the first wins.
    if (node.type === 'definition' && !definitions.has(node.identifier)) {
      definitions.set(node.identifier, node.url);
    }
  }
  const slugs = links.flatMap((link) => {
    const url = 'url' in link ? link.url : definitions.get(link.identifier);
    return (url === undefined ? undefined : linkedSlug(url)) ?? [];
  });
  return [...new Set(slugs)];
}
