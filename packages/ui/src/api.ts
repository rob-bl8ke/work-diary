import type { EntrySummaryDto, SearchResultDto } from '@work-diary/shared';

/** A list item: a plain entry, or a search hit that also carries the matched body snippet. */
export type LibraryItem = EntrySummaryDto & Partial<Pick<SearchResultDto, 'snippet'>>;

/** All entries newest-first, or BM25-ranked matches for `q` (blank means no search). */
export async function fetchLibrary(raw: string | undefined): Promise<LibraryItem[]> {
  const q = raw?.trim();
  const url = q ? `/search?q=${encodeURIComponent(q)}` : '/entries';
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url} responded ${res.status}`);
  return (await res.json()) as LibraryItem[];
}
