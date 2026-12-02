import type { CreateEntryDto, EntryLinksDto, EntryResponseDto, EntrySummaryDto, SearchResultDto } from '@work-diary/shared';

/** A list item: a plain entry, or a search hit that also carries the matched body snippet. */
export type LibraryItem = EntrySummaryDto & Partial<Pick<SearchResultDto, 'snippet'>>;

/**
 * All entries newest-first, or BM25-ranked matches for `q` (blank means no search).
 * Snapshots are left out unless `includeSnapshots`.
 */
export async function fetchLibrary(raw: string | undefined, includeSnapshots = false): Promise<LibraryItem[]> {
  const q = raw?.trim();
  const include = includeSnapshots ? 'include=snapshots' : '';
  const url = q ? `/search?q=${encodeURIComponent(q)}${include && `&${include}`}` : `/entries${include && `?${include}`}`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url} responded ${res.status}`);
  return (await res.json()) as LibraryItem[];
}

const entryUrl = (slug: string) => `/entries/${encodeURIComponent(slug)}`;

export async function fetchEntry(slug: string): Promise<EntryResponseDto> {
  const url = entryUrl(slug);
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url} responded ${res.status}`);
  return (await res.json()) as EntryResponseDto;
}

/** Replaces the entry's body; frontmatter is left as it is. */
export async function saveEntryBody(slug: string, body: string): Promise<EntryResponseDto> {
  const url = entryUrl(slug);
  const res = await fetch(url, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ frontmatter: {}, body }),
  });
  if (!res.ok) throw new Error(`PUT ${url} responded ${res.status}`);
  return (await res.json()) as EntryResponseDto;
}

/** Creates the file straight away; the server derives the slug from date and title. */
export async function createEntry(dto: CreateEntryDto): Promise<EntryResponseDto> {
  const res = await fetch('/entries', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(dto),
  });
  if (!res.ok) throw new Error(`POST /entries responded ${res.status}`);
  return (await res.json()) as EntryResponseDto;
}

/** Source events cited by the entry, and artifacts that cite it. */
export async function fetchEntryLinks(slug: string): Promise<EntryLinksDto> {
  const url = `${entryUrl(slug)}/links`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url} responded ${res.status}`);
  return (await res.json()) as EntryLinksDto;
}

/** Cites an event in the artifact's `source-events`; citing one already there changes nothing. */
export async function addSourceEvent(slug: string, eventSlug: string): Promise<EntryResponseDto> {
  const url = `${entryUrl(slug)}/source-events`;
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ slug: eventSlug }),
  });
  if (!res.ok) throw new Error(`POST ${url} responded ${res.status}`);
  return (await res.json()) as EntryResponseDto;
}

/** Uncites an event from the artifact's `source-events`, e.g. one linked in error. */
export async function removeSourceEvent(slug: string, eventSlug: string): Promise<EntryResponseDto> {
  const url = `${entryUrl(slug)}/source-events/${encodeURIComponent(eventSlug)}`;
  const res = await fetch(url, { method: 'DELETE' });
  if (!res.ok) throw new Error(`DELETE ${url} responded ${res.status}`);
  return (await res.json()) as EntryResponseDto;
}

/** The artifact's snapshots, newest first. */
export async function fetchSnapshots(slug: string): Promise<EntrySummaryDto[]> {
  const url = `${entryUrl(slug)}/snapshots`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url} responded ${res.status}`);
  return (await res.json()) as EntrySummaryDto[];
}

/** Freezes the artifact as it is now into a snapshot called `title`. */
export async function createSnapshot(slug: string, title: string): Promise<EntryResponseDto> {
  const url = `${entryUrl(slug)}/snapshots`;
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ title }),
  });
  if (!res.ok) throw new Error(`POST ${url} responded ${res.status}`);
  return (await res.json()) as EntryResponseDto;
}

/** Puts the snapshot back into its live artifact (the server backs the artifact up first). */
export async function restoreSnapshot(snapshotSlug: string): Promise<EntryResponseDto> {
  const url = `${entryUrl(snapshotSlug)}/restore`;
  const res = await fetch(url, { method: 'POST' });
  if (!res.ok) throw new Error(`POST ${url} responded ${res.status}`);
  return (await res.json()) as EntryResponseDto;
}
