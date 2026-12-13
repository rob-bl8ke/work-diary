import type { DelimiterFields } from './delimiters';

export type EntryType = 'event' | 'note' | 'template' | 'starter' | 'snapshot';

export interface BaseFrontmatter {
  id: string;
  date: string;
  type: EntryType;
  title: string;
  tags: string[];
  author: string;
}

/** What every type of artifact may carry. Events and snapshots are no artifacts that can be archived. */
interface ArchivableFrontmatter extends BaseFrontmatter {
  /** Present only while the artifact is archived; independent of any lifecycle status. */
  archived?: boolean;
}

export interface EventFrontmatter extends BaseFrontmatter {
  type: 'event';
}

/** The frontmatter field that holds an entry's guidance. */
export const GUIDANCE_FIELD = 'enhance-instruction';

/** What tells AI Enhance what kind of note an entry is, or a starter's notes are; "guidance" in the UI. */
interface Guided {
  [GUIDANCE_FIELD]?: string;
}

/** Whether entries of this type carry guidance. */
export function isGuided(type: unknown): boolean {
  return type === 'note' || type === 'starter';
}

const ENHANCEABLE_TYPES = ['note', 'starter', 'template'] as const;

/** The artifact types AI Enhance takes. Events are immutable, snapshots frozen, and a custom type unknown to it. */
export type EnhanceableType = (typeof ENHANCEABLE_TYPES)[number];

export function isEnhanceable(type: unknown): type is EnhanceableType {
  return (ENHANCEABLE_TYPES as readonly unknown[]).includes(type);
}

/** The entry's guidance, trimmed; '' where it has none, or a hand-written file holds something that is not text. */
export function guidanceOf(frontmatter: object): string {
  const value = (frontmatter as Guided)[GUIDANCE_FIELD];
  return typeof value === 'string' ? value.trim() : '';
}

export interface NoteFrontmatter extends ArchivableFrontmatter, Guided {
  type: 'note';
  status?: string;
  'source-events'?: string[];
}

export interface TemplateFrontmatter extends ArchivableFrontmatter, DelimiterFields {
  type: 'template';
  status?: string;
  'source-events'?: string[];
}

/** Copied once into a new note. */
export interface StarterFrontmatter extends ArchivableFrontmatter, Guided {
  type: 'starter';
  status?: string;
  'source-events'?: string[];
}

export interface SnapshotFrontmatter extends BaseFrontmatter, DelimiterFields {
  type: 'snapshot';
  'snapshot-of': string;
  'snapshot-date': string;
}

export type EntryFrontmatter =
  | EventFrontmatter
  | NoteFrontmatter
  | TemplateFrontmatter
  | StarterFrontmatter
  | SnapshotFrontmatter;

/** POST /api/entries request body */
export interface CreateEntryDto extends DelimiterFields {
  type: EntryType;
  title: string;
  tags?: string[];
  author?: string;
  body?: string;
  /**
   * The slug of a starter to begin a note from: the note gets its body (unless `body` is sent),
   * its tags besides those sent, and its `enhance-instruction`.
   */
  starter?: string;
  // Type-specific optional fields
  status?: string;
  'source-events'?: string[];
  'snapshot-of'?: string;
  'snapshot-date'?: string;
}

/** PUT /api/entries/:slug request body. A delimiter field sent as '' is removed. */
export interface UpdateEntryDto {
  frontmatter: Partial<EntryFrontmatter>;
  body: string;
}

/** PUT /api/entries/:slug/guidance request body. Blank guidance removes the field. */
export interface UpdateGuidanceDto {
  guidance: string;
}

/** Returned by GET /api/entries/:slug, POST, PUT */
export interface EntryResponseDto {
  slug: string;
  frontmatter: EntryFrontmatter;
  body: string;
  /** See `isArchived`. */
  archived: boolean;
}

/** One item of GET /api/entries: an entry's indexed frontmatter, without its body. */
export interface EntrySummaryDto {
  slug: string;
  /** Normally YYYY-MM-DDTHH:MM; '' when unknown. */
  date: string;
  /** Files written by hand may carry a custom type, or none (''). */
  type: string;
  title: string;
  tags: string[];
  author: string;
  /** See `isArchived`. */
  archived: boolean;
}

/** One slug cited in an artifact's `source-events`. `found` is false when no file has that slug any more. */
export type SourceEventDto =
  | ({ found: true } & Pick<EntrySummaryDto, 'slug' | 'title' | 'date'>)
  | { found: false; slug: string };

/** One entry that refers to another: by citing it in `source-events`, or only by linking to it in its body. */
export interface ReferrerDto extends EntrySummaryDto {
  /** True when its `source-events` cite the entry, whether or not its body links there too. */
  cites: boolean;
}

/** Returned by GET /api/entries/:slug/links: the traceability views of the context drawer. */
export interface EntryLinksDto {
  /** Entries cited by this entry's `source-events`, in frontmatter order. Empty for events. */
  sourceEvents: SourceEventDto[];
  /** Entries that cite this one in `source-events` or link to it in their body, newest first. */
  referencedIn: ReferrerDto[];
  /** Slugs this entry's body links to that no file has. */
  brokenLinks: string[];
}

/**
 * Returned by GET /api/entries/:slug/delete-check: what a delete of the entry would take with it,
 * and what stands in its way.
 */
export interface DeleteCheckDto {
  /** The other entries that refer to this one, newest first, snapshots aside. Any of them blocks the delete. */
  referrers: EntrySummaryDto[];
  /** How many snapshots would be deleted along with it. */
  snapshotCount: number;
  /** How many images would be removed, being used by nothing else; 0 while there are referrers. */
  imageCount: number;
}

/** What GET /api/entries/:slug/file returns. */
export interface EntryFileDto {
  /** The absolute path of the entry's file, on the machine the API runs on. */
  path: string;
}

/** Body of the 409 DELETE /api/entries/:slug answers while other entries refer to it. */
export type DeleteBlockedDto = Pick<DeleteCheckDto, 'referrers'>;

/** Wrap each matched word in a search snippet. Control characters: they never occur in a diary body. */
export const SNIPPET_MATCH_START = '';
export const SNIPPET_MATCH_END = '';

/** One item of GET /api/search. */
export interface SearchResultDto extends EntrySummaryDto {
  /**
   * Plain-text excerpt of the body around the match, or its opening if only other fields matched.
   * Matched words are wrapped in SNIPPET_MATCH_START / SNIPPET_MATCH_END. '' without search text.
   */
  snippet: string;
}

/** The most entries GET /api/search returns at once. */
export const SEARCH_RESULT_CAP = 200;

/**
 * Returned by GET /api/search: the matching entries, at most SEARCH_RESULT_CAP of them, and how many
 * matched in all. Best match first for search text; newest first for filters alone.
 */
export interface SearchResponseDto {
  items: SearchResultDto[];
  total: number;
}

// POST /api/ai/enhance/:slug streams server-sent events: unnamed ones carrying the reply's text,
// then one `done` event (data `{}`) or one `error` event.

/** Body of POST /api/ai/enhance/:slug. Both are for that run only; blank is the same as absent. */
export interface AiEnhanceDto {
  /** What the user wants changed this time. */
  request?: string;
  /** The reply being refined: a revised body that has not been applied. */
  draft?: string;
}

/** Data of an unnamed event: the next piece of the reply. */
export interface AiStreamDeltaDto {
  text: string;
}

/** Data of an `error` event. The text received before it is incomplete. */
export interface AiStreamErrorDto {
  reason: 'timeout' | 'provider_error';
  message: string;
}

/** Body of the 503 returned when no AI provider is configured. */
export interface AiNotConfiguredDto {
  reason: 'not_configured';
}

/** Body of GET /api/ai/status: whether Enhance can be offered. */
export interface AiStatusDto {
  configured: boolean;
}

/** A value in use, and how many entries carry it. */
export interface FacetCountDto {
  value: string;
  count: number;
}

/**
 * Returned by GET /api/facets: every tag and type in use, each most used first (ties in
 * alphabetical order). Tags are under their normalised name. Snapshots are not counted.
 */
export interface FacetsDto {
  tags: FacetCountDto[];
  types: FacetCountDto[];
}

/** PUT /api/entries/:slug/tags request body: every tag the entry should now have. */
export interface UpdateTagsDto {
  tags: string[];
}

/** Whether an entry of this type can be archived: events and snapshots cannot. */
export function isArchivable(type: unknown): boolean {
  return type !== 'event' && type !== 'snapshot';
}

/** Whether the frontmatter, as written, makes its entry an archived artifact. */
export function isArchived({ type, archived }: { type?: unknown; archived?: unknown }): boolean {
  return archived === true && isArchivable(type);
}

/** A newly entered tag as it is saved: lowercase, with hyphens for spaces. '' if nothing is left. */
export function normaliseTag(tag: string): string {
  return tag.trim().toLowerCase().replace(/\s+/g, '-');
}

/**
 * A value of a `tags` field as text, or '' if it is not a tag. Unquoted, YAML reads some tags of
 * a hand-written file as booleans or dates; a date gets the text it has once sent as JSON.
 */
export function tagText(value: unknown): string {
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? '' : value.toISOString();
  return ['string', 'number', 'boolean'].includes(typeof value) ? String(value) : '';
}

/** The tags of a `tags` field as written, which in a hand-written file may be a single value or absent. */
export function toTagList(value: unknown): string[] {
  return (Array.isArray(value) ? value : [value]).map(tagText).filter((tag) => tag !== '');
}

/**
 * What an entry's tags become when `requested` replaces `current`. A tag already there stays
 * exactly as written; a new one is normalised, and dropped if blank or already present.
 */
export function reconcileTags(current: readonly string[], requested: readonly string[]): string[] {
  const kept = new Set(requested.filter((tag) => current.includes(tag)));
  const taken = new Set([...kept].map(normaliseTag));
  const next = requested.flatMap((tag) => {
    if (kept.has(tag)) return [tag];
    const added = normaliseTag(tag);
    if (added === '' || taken.has(added)) return [];
    taken.add(added);
    return [added];
  });
  return [...new Set(next)];
}

const SLUG = /^\d{4}-\d{2}-\d{2}T\d{4}-[^/\\]*$/;
const HAS_SCHEME = /^[a-z][a-z0-9+.-]*:/i;

/** Whether a filename stem has the shape of a Slug. */
export function isSlug(value: string): boolean {
  return SLUG.test(value);
}

/**
 * The relative file path from any entry to the one with this Slug, so that a link also works
 * outside the app: every entry sits in a YYYY/MM folder, two levels below the content root.
 */
export function linkPath(slug: string): string {
  return `../../${slug.slice(0, 4)}/${slug.slice(5, 7)}/${slug}.md`;
}

/**
 * The Slug a Markdown link points at, if it is a link to another document: a relative path to a
 * `.md` file named by a Slug. Any other destination gives undefined.
 */
export function linkedSlug(href: string): string | undefined {
  if (HAS_SCHEME.test(href) || href.startsWith('/')) return undefined;
  const filename = href.split(/[?#]/)[0]!.split('/').pop()!;
  let decoded: string;
  try {
    decoded = decodeURIComponent(filename);
  } catch {
    return undefined;
  }
  const stem = decoded.endsWith('.md') ? decoded.slice(0, -'.md'.length) : '';
  return isSlug(stem) ? stem : undefined;
}

export * from './delimiters';
export * from './markdown';
export * from './placeholders';
export { TRANSFORM_NAMES } from './transforms';

/** A PlantUML diagram to be drawn: the text of its fenced code block. */
export interface RenderPlantUmlDto {
  source: string;
  /** The server elsewhere that the reader has agreed, this once, to send this source to. */
  consent?: string;
}

/** What came of asking the PlantUML server for a diagram. */
export type PlantUmlRenderDto =
  /** `sentTo` names the server, when it is not on this machine. */
  | { outcome: 'rendered'; svg: string; sentTo?: string }
  /** The server refused the diagram itself. */
  | { outcome: 'rejected'; message: string; line?: number; sentTo?: string }
  /** Nothing was sent: this server is elsewhere, and the reader has to agree to that first. */
  | { outcome: 'consent-needed'; destination: string; configuredUnavailable?: boolean }
  /** No server is configured. */
  | { outcome: 'unconfigured' }
  /** The server did not answer in time, or at all. */
  | { outcome: 'unavailable' }
  /** The configured address is unusable, or what is there does not answer as a PlantUML server. */
  | { outcome: 'misconfigured'; message: string };
export * from './assets';
