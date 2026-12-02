import type { LibraryItem } from './api';

/** Filter state of the library, carried in the URL's query params so views are linkable. */
export interface LibraryFilters {
  type?: string[];
  tags?: string[];
  service?: string[];
  /** Inclusive date range bounds, YYYY-MM-DD. */
  from?: string;
  to?: string;
  /** Free-text search. */
  q?: string;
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
  const service = list(raw.service);
  const from = text(raw.from);
  const to = text(raw.to);
  const q = text(raw.q);
  if (type) filters.type = type;
  if (tags) filters.tags = tags;
  if (service) filters.service = service;
  if (from) filters.from = from;
  if (to) filters.to = to;
  if (q) filters.q = q;
  return filters;
}

type ListKey = 'type' | 'tags' | 'service';
const LIST_KEYS: ListKey[] = ['type', 'tags', 'service'];

function valuesOf(item: LibraryItem, key: ListKey): string[] {
  if (key === 'type') return item.type ? [item.type] : [];
  const v = key === 'tags' ? item.tags : item.service;
  return Array.isArray(v) ? v : v ? [v] : [];
}

function matches(item: LibraryItem, filters: LibraryFilters, skip?: ListKey): boolean {
  for (const key of LIST_KEYS) {
    const wanted = filters[key];
    if (key === skip || !wanted) continue;
    if (!valuesOf(item, key).some((v) => wanted.includes(v))) return false;
  }
  if (filters.from || filters.to) {
    const day = item.date.slice(0, 10);
    if (!day) return false;
    if (filters.from && day < filters.from) return false;
    if (filters.to && day > filters.to) return false;
  }
  return true;
}

/** Narrows entries to the filters: AND between dimensions, OR within one. The free-text `q` is the API's job. */
export function applyFilters(items: LibraryItem[], filters: LibraryFilters): LibraryItem[] {
  return items.filter((item) => matches(item, filters));
}

export type FacetOptions = Record<ListKey, string[]>;

/**
 * Chip values for each list filter: those present among entries that pass every *other* filter,
 * so picking one tag still leaves its siblings available to OR in. Selected values always stay listed.
 */
export function facetOptions(items: LibraryItem[], filters: LibraryFilters): FacetOptions {
  const out = {} as FacetOptions;
  for (const key of LIST_KEYS) {
    const values = new Set(filters[key] ?? []);
    for (const item of items) {
      if (matches(item, filters, key)) valuesOf(item, key).forEach((v) => values.add(v));
    }
    out[key] = [...values].sort();
  }
  return out;
}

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
  const next = current.includes(value) ? current.filter((v) => v !== value) : [...current, value];
  const { [key]: _old, ...rest } = filters;
  return next.length > 0 ? { ...rest, [key]: next } : rest;
}
