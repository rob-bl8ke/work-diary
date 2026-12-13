import type { QueryClient } from '@tanstack/react-query';

/** Writes to one entry run one at a time, so none is made from a file another is about to replace. */
export const writeScope = (slug: string) => ({ id: `entry-write:${slug}` });

/** A write to an artifact may be refused because it has since been archived: reads again what says so. */
export function rereadRefused(queryClient: QueryClient, artifact: string) {
  void queryClient.invalidateQueries({ queryKey: ['entry', artifact] });
  void queryClient.invalidateQueries({ queryKey: ['entry-links'] });
}

/** Everywhere besides the entry itself that may be showing its old title or tags, or an old search match, listing or count. */
export function refreshElsewhere(queryClient: QueryClient) {
  for (const key of ['library', 'entry-links', 'entry-images', 'link-picker', 'facets']) {
    void queryClient.invalidateQueries({ queryKey: [key] });
  }
}
