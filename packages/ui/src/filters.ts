import type { FacetsDto } from '@work-diary/shared';

/** Filter state of the library, carried in the URL's query params so views are linkable. */
export interface LibraryFilters {
  type?: string[];
  tags?: string[];
  /** Inclusive date range bounds, YYYY-MM-DD. */
  from?: string;
  to?: string;
  /** Free-text search. */
  q?: string;
  /** Brings archived artifacts in; left out when off. */
  archived?: true;
}

/** The router JSON-parses param values, so a typed `?q=123` arrives as a number: read it back as text. */
function text(value: unknown): string | undefined {
  const s = typeof value === 'number' ? String(value) : value;
  return typeof s === 'string' && s !== '' ? s : undefined;
}

function list(value: unknown): string[] | undefined {
  const items = (Array.isArray(value) ? value : [value])
    .map(text)
    .filter((v): v is string => v !== undefined);
  return items.length > 0 ? items : undefined;
}

/** Router `validateSearch`: tolerant of hand-edited URLs, drops what it can't read. */
export function parseFilters(raw: Record<string, unknown>): LibraryFilters {
  const filters: LibraryFilters = {};
  const type = list(raw.type);
  const tags = list(raw.tags);
  const from = text(raw.from);
  const to = text(raw.to);
  const q = text(raw.q);
  if (type) filters.type = type;
  if (tags) filters.tags = tags;
  if (from) filters.from = from;
  if (to) filters.to = to;
  if (q) filters.q = q;
  if (raw.archived === true) filters.archived = true;
  return filters;
}

const LIST_KEYS = ['type', 'tags'] as const;
type ListKey = (typeof LIST_KEYS)[number];

/** The query string GET /api/search reads the search text and filters from. Blank search text is left out. */
export function searchParams(filters: LibraryFilters): URLSearchParams {
  const params = new URLSearchParams();
  const q = filters.q?.trim();
  if (q) params.set('q', q);
  for (const key of LIST_KEYS) {
    for (const value of filters[key] ?? []) params.append(key, value);
  }
  if (filters.from) params.set('from', filters.from);
  if (filters.to) params.set('to', filters.to);
  if (filters.archived) params.set('archived', 'include');
  return params;
}

/** How many filters narrow the entries to those they ask for; a date range counts as one. */
function narrowingCount(filters: LibraryFilters): number {
  return LIST_KEYS.reduce((n, key) => n + (filters[key]?.length ?? 0), filters.from || filters.to ? 1 : 0);
}

/** How many filters are set, "Show archived" among them. Search text is not a filter. */
export function activeFilterCount(filters: LibraryFilters): number {
  return narrowingCount(filters) + (filters.archived ? 1 : 0);
}

/** Drops every filter. The search text stays. */
export function clearFilters({ q }: LibraryFilters): LibraryFilters {
  return q === undefined ? {} : { q };
}

/**
 * Whether the filters ask for anything: search text, or a filter that narrows. With neither, the
 * library shows nothing; showing archived artifacts asks for none by itself.
 */
export function isSearching(filters: LibraryFilters): boolean {
  return Boolean(filters.q?.trim()) || narrowingCount(filters) > 0;
}

/**
 * The values the type menu offers: every type in use, most used first, then any selected type no
 * longer in use, so it can still be unpicked.
 */
export function typeOptions(facets: FacetsDto, filters: LibraryFilters): string[] {
  return [...new Set([...facets.types.map((f) => f.value), ...(filters.type ?? [])])];
}

/** The bounds of the date filter; either may be open. */
export type DateRange = Pick<LibraryFilters, 'from' | 'to'>;

export type DatePreset = 'today' | 'week' | 'month' | '30d' | '90d';

export const DATE_PRESETS: { id: DatePreset; label: string }[] = [
  { id: 'today', label: 'Today' },
  { id: 'week', label: 'This week' },
  { id: 'month', label: 'This month' },
  { id: '30d', label: 'Last 30 days' },
  { id: '90d', label: 'Last 90 days' },
];

const pad = (n: number) => String(n).padStart(2, '0');
const ymd = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

/** Inclusive local-day range for a preset ending today. Weeks start on Monday; "last N days" includes today. */
export function presetRange(preset: DatePreset, now: Date): { from: string; to: string } {
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  if (preset === 'week') start.setDate(start.getDate() - ((start.getDay() + 6) % 7));
  else if (preset === 'month') start.setDate(1);
  else if (preset === '30d') start.setDate(start.getDate() - 29);
  else if (preset === '90d') start.setDate(start.getDate() - 89);
  return { from: ymd(start), to: ymd(now) };
}

/** Adds the value to a list filter, or removes it (dropping the key when emptied). */
export function toggleValue(filters: LibraryFilters, key: ListKey, value: string): LibraryFilters {
  const current = filters[key] ?? [];
  return replaceValues(filters, key, current.includes(value) ? current.filter((v) => v !== value) : [...current, value]);
}

/** Replaces the values of a list filter, dropping the key when there are none. */
export function replaceValues(filters: LibraryFilters, key: ListKey, values: string[]): LibraryFilters {
  const { [key]: _old, ...rest } = filters;
  return values.length > 0 ? { ...rest, [key]: values } : rest;
}

/** Turns "Show archived" on or off, dropping the key when off. */
export function toggleArchived({ archived, ...rest }: LibraryFilters): LibraryFilters {
  return archived ? rest : { ...rest, archived: true };
}

/** Replaces both date bounds, dropping the keys of the open ones. */
export function replaceDates(filters: LibraryFilters, { from, to }: DateRange): LibraryFilters {
  const { from: _from, to: _to, ...rest } = filters;
  return { ...rest, ...(from ? { from } : {}), ...(to ? { to } : {}) };
}
