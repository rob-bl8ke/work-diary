import type { QueryClient } from '@tanstack/react-query';

/** Writes to one entry run one at a time, so none is made from a file another is about to replace. */
export const writeScope = (slug: string) => ({ id: `entry-write:${slug}` });

/** Everywhere besides the entry itself that may be showing its old title or tags, or an old search match, listing or count. */
export function refreshElsewhere(queryClient: QueryClient) {
  for (const key of ['library', 'entry-links', 'link-picker', 'facets']) {
    void queryClient.invalidateQueries({ queryKey: [key] });
  }
}
