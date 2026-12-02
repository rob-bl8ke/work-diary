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
