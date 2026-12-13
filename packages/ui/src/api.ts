import type { AiStatusDto, AiEnhanceDto, AiStreamDeltaDto, CreateEntryDto, DeleteBlockedDto, DeleteCheckDto, EntryFileDto, EntryFrontmatter, EntryLinksDto, EntryResponseDto, EntrySummaryDto, FacetsDto, FolderImageDto, ImageDto, PlantUmlRenderDto, RenderPlantUmlDto, SearchResponseDto, SearchResultDto, UpdateGuidanceDto, UpdateTagsDto } from '@work-diary/shared';
import { searchParams, type LibraryFilters } from './filters';

/** A list item: a plain entry, or a search hit that also carries the matched body snippet. */
export type LibraryItem = EntrySummaryDto & Partial<Pick<SearchResultDto, 'snippet'>>;

/** Every entry but snapshots and archived artifacts, newest first: for suggestions, not for the library. */
export async function fetchEntries(): Promise<EntrySummaryDto[]> {
  const res = await fetch('/api/entries');
  if (!res.ok) throw new Error(`/api/entries responded ${res.status}`);
  return (await res.json()) as EntrySummaryDto[];
}

/**
 * The entries matching the search text and filters, best match first for text and newest first
 * otherwise, capped by the API, with how many matched in all. Snapshots are never among them, and
 * archived artifacts only if the filters ask for them.
 * `only: 'artifacts'` leaves out events too.
 */
export async function searchEntries(filters: LibraryFilters, only?: 'artifacts'): Promise<SearchResponseDto> {
  const params = searchParams(filters);
  if (only) params.set('only', only);
  const url = `/api/search?${params}`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url} responded ${res.status}`);
  return (await res.json()) as SearchResponseDto;
}

/** Every tag and type in use, with entry counts, most used first. Snapshots and archived artifacts are not counted. */
export async function fetchFacets(): Promise<FacetsDto> {
  const res = await fetch('/api/facets');
  if (!res.ok) throw new Error(`/api/facets responded ${res.status}`);
  return (await res.json()) as FacetsDto;
}

const entryUrl = (slug: string) => `/api/entries/${encodeURIComponent(slug)}`;

export async function fetchEntry(slug: string): Promise<EntryResponseDto> {
  const url = entryUrl(slug);
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url} responded ${res.status}`);
  return (await res.json()) as EntryResponseDto;
}

/** Where an image of the entry's assets folder is served. */
export const imageUrl = (slug: string, name: string) => `${entryUrl(slug)}/assets/${encodeURIComponent(name)}`;

/** The images of the entry's assets folder. */
export async function fetchImages(slug: string): Promise<FolderImageDto[]> {
  const url = `${entryUrl(slug)}/assets`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url} responded ${res.status}`);
  return (await res.json()) as FolderImageDto[];
}

/** Deletes an image of the entry's folder. False where it is refused. */
export async function deleteImage(slug: string, name: string): Promise<boolean> {
  const url = imageUrl(slug, name);
  const res = await fetch(url, { method: 'DELETE' });
  if (res.status === 409) return false;
  if (!res.ok) throw new Error(`DELETE ${url} responded ${res.status}`);
  return true;
}

/** Has the API show the image in the file manager of the machine it runs on. */
export async function revealImage(slug: string, name: string): Promise<void> {
  const url = `${imageUrl(slug, name)}/reveal`;
  // As JSON, as for `revealFile`.
  const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
  if (!res.ok) throw new Error(`POST ${url} responded ${res.status}`);
}

/** Saves an image beside the entry, giving the name it was saved under; null if the file is not one the API takes. */
export async function uploadImage(slug: string, file: File): Promise<ImageDto | null> {
  const url = `${entryUrl(slug)}/assets`;
  const res = await fetch(`${url}?${new URLSearchParams({ name: file.name })}`, {
    method: 'POST',
    // As bytes, whatever the file is: the API judges by content.
    headers: { 'Content-Type': 'application/octet-stream' },
    body: file,
  });
  // Too large, or not an image.
  if (res.status === 413 || res.status === 415) return null;
  if (!res.ok) throw new Error(`POST ${url} responded ${res.status}`);
  return (await res.json()) as ImageDto;
}

/** The absolute path of the entry's file. */
export async function fetchFilePath(slug: string): Promise<string> {
  const url = `${entryUrl(slug)}/file`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url} responded ${res.status}`);
  return ((await res.json()) as EntryFileDto).path;
}

/** Has the API show the entry's file in the file manager of the machine it runs on. */
export async function revealFile(slug: string): Promise<void> {
  const url = `${entryUrl(slug)}/reveal`;
  // Sent as JSON, which the API asks of it: another site's page cannot send that unasked.
  const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
  if (!res.ok) throw new Error(`POST ${url} responded ${res.status}`);
}

/** Replaces the entry's body. Frontmatter fields not named in `changes` are left as they are. */
export async function saveEntry(slug: string, body: string, changes: Partial<EntryFrontmatter> = {}): Promise<EntryResponseDto> {
  const url = entryUrl(slug);
  const res = await fetch(url, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ frontmatter: changes, body }),
  });
  if (!res.ok) throw new Error(`PUT ${url} responded ${res.status}`);
  return (await res.json()) as EntryResponseDto;
}

/** Sets the guidance of a note or starter, or removes it where blank, leaving the body as it is on disk. */
export async function saveGuidance(slug: string, guidance: string): Promise<EntryResponseDto> {
  const url = `${entryUrl(slug)}/guidance`;
  const res = await fetch(url, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ guidance } satisfies UpdateGuidanceDto),
  });
  if (!res.ok) throw new Error(`PUT ${url} responded ${res.status}`);
  return (await res.json()) as EntryResponseDto;
}

/** Replaces the entry's tags, leaving its body as it is on disk. */
export async function saveTags(slug: string, tags: string[]): Promise<EntryResponseDto> {
  const url = `${entryUrl(slug)}/tags`;
  const res = await fetch(url, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ tags } satisfies UpdateTagsDto),
  });
  if (!res.ok) throw new Error(`PUT ${url} responded ${res.status}`);
  return (await res.json()) as EntryResponseDto;
}

/** Archives the artifact, or unarchives it. */
export async function setArchived(slug: string, archived: boolean): Promise<EntryResponseDto> {
  const url = `${entryUrl(slug)}/${archived ? 'archive' : 'unarchive'}`;
  const res = await fetch(url, { method: 'POST' });
  if (!res.ok) throw new Error(`POST ${url} responded ${res.status}`);
  return (await res.json()) as EntryResponseDto;
}

/** What deleting the entry would take with it, and which entries stand in its way. */
export async function checkDelete(slug: string): Promise<DeleteCheckDto> {
  const url = `${entryUrl(slug)}/delete-check`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url} responded ${res.status}`);
  return (await res.json()) as DeleteCheckDto;
}

/** Deletes the entry and its snapshots. Refused while other entries refer to it: gives them instead. */
export async function deleteEntry(slug: string): Promise<DeleteBlockedDto | null> {
  const url = entryUrl(slug);
  const res = await fetch(url, { method: 'DELETE' });
  if (res.status === 409) return (await res.json()) as DeleteBlockedDto;
  if (!res.ok) throw new Error(`DELETE ${url} responded ${res.status}`);
  return null;
}

/** Creates the file straight away; the server derives the slug from date and title. */
export async function createEntry(dto: CreateEntryDto): Promise<EntryResponseDto> {
  const res = await fetch('/api/entries', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(dto),
  });
  if (!res.ok) throw new Error(`POST /api/entries responded ${res.status}`);
  return (await res.json()) as EntryResponseDto;
}

/** What the entry cites, what refers to it, and which of its links are broken. */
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

/** Whether an AI provider is configured, i.e. whether Enhance can work. */
export async function fetchAiStatus(): Promise<boolean> {
  const res = await fetch('/api/ai/status');
  if (!res.ok) throw new Error(`/api/ai/status responded ${res.status}`);
  return ((await res.json()) as AiStatusDto).configured;
}

/**
 * Streams the AI's revised body for the artifact, one piece of text at a time. Throws if the
 * request fails, the connection drops, or the server reports an `error` event partway.
 */
export async function* streamEnhance(
  slug: string,
  run: AiEnhanceDto,
  signal: AbortSignal,
): AsyncGenerator<string> {
  const url = `/api/ai/enhance/${encodeURIComponent(slug)}`;
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(run),
    signal,
  });
  if (!res.ok || !res.body) throw new Error(`POST ${url} responded ${res.status}`);
  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) throw new Error('The stream ended before it finished');
    buffer += value;
    let end: number;
    while ((end = buffer.indexOf('\n\n')) !== -1) {
      const block = buffer.slice(0, end);
      buffer = buffer.slice(end + 2);
      let event = 'message';
      let data = '';
      for (const line of block.split('\n')) {
        if (line.startsWith('event: ')) event = line.slice(7);
        else if (line.startsWith('data: ')) data += (data ? '\n' : '') + line.slice(6);
      }
      if (event === 'done') return;
      if (event === 'error') throw new Error('The AI provider failed partway');
      const { text } = JSON.parse(data) as AiStreamDeltaDto;
      if (text) yield text;
    }
  }
}

/** Has the API ask a PlantUML server for a diagram; the browser never contacts that server itself. */
export async function renderPlantUml(source: string, consent?: string): Promise<PlantUmlRenderDto> {
  const url = '/api/plantuml/svg';
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ source, consent } satisfies RenderPlantUmlDto),
  });
  if (!res.ok) throw new Error(`POST ${url} responded ${res.status}`);
  return (await res.json()) as PlantUmlRenderDto;
}
