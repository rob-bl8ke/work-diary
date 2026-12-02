import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { useVirtualizer } from '@tanstack/react-virtual';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { SNIPPET_MATCH_END, SNIPPET_MATCH_START } from '@work-diary/shared';
import { fetchLibrary, type LibraryItem } from './api';
import {
  applyFilters,
  DATE_PRESETS,
  facetOptions,
  presetRange,
  toggleValue,
  type LibraryFilters,
} from './filters';

/** First guess at a card's height; each rendered card is then measured. */
const ESTIMATED_ROW_HEIGHT = 116;
/** Pause after the last keystroke before the query reaches the URL and the API. */
const SEARCH_DEBOUNCE_MS = 250;

interface LibraryProps {
  filters: LibraryFilters;
  /** Receives a function so a debounced change never overwrites filters picked in the meantime. */
  onFiltersChange: (update: (current: LibraryFilters) => LibraryFilters) => void;
}

export function Library({ filters, onFiltersChange }: LibraryProps) {
  const query = filters.q;
  const onQueryChange = (next: string) =>
    onFiltersChange((current) => ({ ...current, q: next || undefined }));
  // The box keeps its own text so typing never waits on the URL round trip.
  const [text, setText] = useState(query ?? '');
  // The last value this box and the URL agreed on; a `query` that differs came from elsewhere (back/forward).
  const committed = useRef(query ?? '');
  // The query the user typed last: only a change they typed may keep the old results on screen while loading.
  const typed = useRef<string | undefined>(undefined);

  // Layout effect: the box must change in the same frame as the list, not a frame later.
  useLayoutEffect(() => {
    if ((query ?? '') === committed.current) return;
    committed.current = query ?? '';
    setText(committed.current);
  }, [query]);

  useEffect(() => {
    if (text === committed.current) return;
    const timer = setTimeout(() => {
      committed.current = text;
      typed.current = text;
      onQueryChange(text);
    }, SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
    // onQueryChange is a fresh closure every render; restarting the timer on it would defeat the debounce.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [text]);

  const { data, isPending, isError } = useQuery({
    queryKey: ['library', query ?? ''],
    queryFn: () => fetchLibrary(query),
    placeholderData: (previous) => ((query ?? '') === typed.current ? previous : undefined),
  });

  const visible = data ? applyFilters(data, filters) : undefined;
  const hasFilters = Object.keys(filters).some((k) => k !== 'q');

  return (
    <section className="zone library" aria-label="Library">
      <h1>Library</h1>
      <input
        type="search"
        className="library-search"
        aria-label="Search entries"
        placeholder="Search entries"
        value={text}
        onChange={(e) => setText(e.target.value)}
      />
      {data ? (
        <FilterBar items={data} filters={filters} onChange={onFiltersChange} />
      ) : null}
      {isError ? (
        <p role="alert">Could not load entries.</p>
      ) : isPending ? (
        <p>Loading…</p>
      ) : visible!.length === 0 ? (
        <p>{query || hasFilters ? 'No entries match.' : 'No entries yet.'}</p>
      ) : (
        <EntryList items={visible!} />
      )}
    </section>
  );
}

const CHIP_GROUPS = [
  { key: 'type', label: 'Type' },
  { key: 'tags', label: 'Tags' },
  { key: 'service', label: 'Service' },
] as const;

interface FilterBarProps {
  items: LibraryItem[];
  filters: LibraryFilters;
  onChange: (update: (current: LibraryFilters) => LibraryFilters) => void;
}

function FilterBar({ items, filters, onChange }: FilterBarProps) {
  const options = facetOptions(items, filters);
  const setDates = (from: string | undefined, to: string | undefined) =>
    onChange(({ from: _f, to: _t, ...rest }) => ({
      ...rest,
      ...(from ? { from } : {}),
      ...(to ? { to } : {}),
    }));
  const activePreset = DATE_PRESETS.find((p) => {
    const r = presetRange(p.id, new Date());
    return r.from === filters.from && r.to === filters.to;
  })?.id;

  return (
    <div className="library-filters">
      {CHIP_GROUPS.map(({ key, label }) =>
        options[key].length > 0 ? (
          <div key={key} role="group" aria-label={label} className="chip-group">
            {options[key].map((value) => (
              <button
                key={value}
                type="button"
                className="chip"
                aria-pressed={filters[key]?.includes(value) ?? false}
                onClick={() => onChange((current) => toggleValue(current, key, value))}
              >
                {value}
              </button>
            ))}
          </div>
        ) : null,
      )}
      <div role="group" aria-label="Date" className="chip-group">
        {DATE_PRESETS.map((p) => (
          <button
            key={p.id}
            type="button"
            className="chip"
            aria-pressed={activePreset === p.id}
            onClick={() => {
              if (activePreset === p.id) setDates(undefined, undefined);
              else {
                const r = presetRange(p.id, new Date());
                setDates(r.from, r.to);
              }
            }}
          >
            {p.label}
          </button>
        ))}
        <label>
          From
          <input
            type="date"
            value={filters.from ?? ''}
            onChange={(e) => setDates(e.target.value || undefined, filters.to)}
          />
        </label>
        <label>
          To
          <input
            type="date"
            value={filters.to ?? ''}
            onChange={(e) => setDates(filters.from, e.target.value || undefined)}
          />
        </label>
      </div>
    </div>
  );
}

function EntryList({ items }: { items: LibraryItem[] }) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const virtualizer = useVirtualizer({
    count: items.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => ESTIMATED_ROW_HEIGHT,
    overscan: 5,
  });

  return (
    <div ref={scrollRef} className="library-scroll">
      <ul className="library-list" style={{ height: virtualizer.getTotalSize() }}>
        {virtualizer.getVirtualItems().map((row) => {
          const item = items[row.index]!;
          return (
            <li
              key={item.slug}
              ref={virtualizer.measureElement}
              data-index={row.index}
              className="entry-row"
              style={{ transform: `translateY(${row.start}px)` }}
            >
              <Link
                to="/entries/$slug"
                params={{ slug: item.slug }}
                search={(filters) => filters}
                className="entry-card"
              >
                <h2>{item.title}</h2>
                {item.snippet ? (
                  <p className="entry-snippet">
                    <Highlighted text={item.snippet} />
                  </p>
                ) : null}
                <div className="entry-meta">
                  <span className="entry-type">{item.type || 'untyped'}</span>
                  <time>{item.date.slice(0, 10)}</time>
                  {item.tags.map((tag) => (
                    <span key={tag} className="entry-tag">
                      {tag}
                    </span>
                  ))}
                </div>
              </Link>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/** A search snippet, with the words the API marked as matches shown in <mark>. */
function Highlighted({ text }: { text: string }) {
  // Splitting on the start marker leaves, after the first part, "match<END>rest" pieces.
  const [head, ...pieces] = text.split(SNIPPET_MATCH_START);
  return (
    <>
      {head}
      {pieces.map((piece, i) => {
        const [match, ...rest] = piece.split(SNIPPET_MATCH_END);
        return (
          <span key={i}>
            <mark>{match}</mark>
            {rest.join('')}
          </span>
        );
      })}
    </>
  );
}
