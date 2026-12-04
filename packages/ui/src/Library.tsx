import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { useVirtualizer } from '@tanstack/react-virtual';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { SNIPPET_MATCH_END, SNIPPET_MATCH_START, type FacetsDto } from '@work-diary/shared';
import { fetchFacets, searchEntries, type LibraryItem } from './api';
import {
  activeFilterCount,
  DATE_PRESETS,
  filterOptions,
  isSearching,
  presetRange,
  searchParams,
  replaceValues,
  toggleValue,
  type LibraryFilters,
} from './filters';
import { PageTitle } from './PageTitle';
import { TagEditor } from './TagEditor';

/** First guess at a card's height; each rendered card is then measured. */
const ESTIMATED_ROW_HEIGHT = 116;
/** Pause after the last keystroke before the query reaches the URL and the API. */
const SEARCH_DEBOUNCE_MS = 250;

interface LibraryProps {
  filters: LibraryFilters;
  /** Receives a function so a debounced change never overwrites filters picked in the meantime. */
  onFiltersChange: (update: (current: LibraryFilters) => LibraryFilters) => void;
}

export function Library({ filters, onFiltersChange: changeUrl }: LibraryProps) {
  // The search the user made here last: only a change they made may keep the old results on screen while loading.
  const madeHere = useRef<string | undefined>(undefined);
  const onFiltersChange: LibraryProps['onFiltersChange'] = (update) =>
    changeUrl((current) => {
      const next = update(current);
      madeHere.current = searchParams(next).toString();
      return next;
    });
  const query = filters.q;
  const onQueryChange = (next: string) =>
    onFiltersChange((current) => ({ ...current, q: next || undefined }));
  // The box keeps its own text so typing never waits on the URL round trip.
  const [text, setText] = useState(query ?? '');
  // The last value this box and the URL agreed on; a `query` that differs came from elsewhere (back/forward).
  const committed = useRef(query ?? '');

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
      onQueryChange(text);
    }, SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
    // onQueryChange is a fresh closure every render; restarting the timer on it would defeat the debounce.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [text]);

  // Nothing is listed, or asked of the API, until there is something to look for.
  const searching = isSearching(filters);
  const params = searchParams(filters).toString();
  const { data, isPending, isError } = useQuery({
    queryKey: ['library', params],
    queryFn: () => searchEntries(filters),
    enabled: searching,
    placeholderData: (previous) => (params === madeHere.current ? previous : undefined),
  });

  const activeCount = activeFilterCount(filters);
  const hasFilters = activeCount > 0;
  // Starts open when the URL already carries filters, so a reloaded view isn't hiding why it is narrowed.
  const [panelOpen, setPanelOpen] = useState(hasFilters);
  const facets = useQuery({ queryKey: ['facets'], queryFn: fetchFacets, enabled: panelOpen });

  return (
    <section className="zone library" aria-label="Library">
      <PageTitle title="Library" />
      <div className="library-toolbar">
        <input
          type="search"
          className="field library-search"
          aria-label="Search entries"
          placeholder="Search entries"
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
        <button
          type="button"
          className="field filters-toggle"
          aria-expanded={panelOpen}
          aria-controls="library-filters"
          onClick={() => setPanelOpen((open) => !open)}
        >
          Filters
          {activeCount > 0 ? <span className="filters-count">{activeCount}</span> : null}
        </button>
      </div>
      {panelOpen && facets.data ? (
        <FilterPanel id="library-filters" facets={facets.data} filters={filters} onChange={onFiltersChange} />
      ) : null}
      {panelOpen && facets.isError ? <p role="alert">Could not load the filters.</p> : null}
      {!searching ? (
        <p className="library-prompt">Search or pick a filter</p>
      ) : isError ? (
        <p role="alert">Could not load entries.</p>
      ) : isPending ? (
        <p>Loading…</p>
      ) : data.items.length === 0 ? (
        <p>No entries match.</p>
      ) : (
        <>
          {data.total > data.items.length ? (
            <p className="library-notice">
              {`Showing ${data.items.length.toLocaleString()} of ${data.total.toLocaleString()}, so narrow your search`}
            </p>
          ) : null}
          <EntryList items={data.items} />
        </>
      )}
    </section>
  );
}

interface FilterPanelProps {
  id: string;
  facets: FacetsDto;
  filters: LibraryFilters;
  onChange: (update: (current: LibraryFilters) => LibraryFilters) => void;
}

function FilterPanel({ id, facets, filters, onChange }: FilterPanelProps) {
  const options = filterOptions(facets, filters);
  const now = new Date();
  const setDates = (from: string | undefined, to: string | undefined) =>
    onChange(({ from: _f, to: _t, ...rest }) => ({
      ...rest,
      ...(from ? { from } : {}),
      ...(to ? { to } : {}),
    }));
  const activePreset = DATE_PRESETS.find((p) => {
    const r = presetRange(p.id, now);
    return r.from === filters.from && r.to === filters.to;
  })?.id;

  const selectedTags = filters.tags ?? [];

  return (
    <div id={id} className="filter-panel">
      <ChipGroup
        label="Type"
        values={options.type}
        selected={filters.type}
        onToggle={(value) => onChange((current) => toggleValue(current, 'type', value))}
      />
      {facets.tags.length > 0 || selectedTags.length > 0 ? (
        // The tag box is itself the group named Tags.
        <div className="filter-group">
          <span className="filter-label" aria-hidden="true">
            Tags
          </span>
          <TagEditor
            tags={selectedTags}
            creatable={false}
            onChange={(change) => onChange((current) => replaceValues(current, 'tags', change(current.tags ?? [])))}
          />
        </div>
      ) : null}
      <ChipGroup
        label="Service"
        values={options.service}
        selected={filters.service}
        onToggle={(value) => onChange((current) => toggleValue(current, 'service', value))}
      />
      <div role="group" aria-label="Date" className="filter-group">
        <span className="filter-label" aria-hidden="true">
          Date
        </span>
        <div className="chips">
          {DATE_PRESETS.map((p) => (
            <button
              key={p.id}
              type="button"
              className="chip"
              aria-pressed={activePreset === p.id}
              onClick={() => {
                if (activePreset === p.id) setDates(undefined, undefined);
                else {
                  const r = presetRange(p.id, now);
                  setDates(r.from, r.to);
                }
              }}
            >
              {p.label}
            </button>
          ))}
        </div>
        <div className="date-range">
          <label>
            From
            <input
              type="date"
              className="field"
              value={filters.from ?? ''}
              onChange={(e) => setDates(e.target.value || undefined, filters.to)}
            />
          </label>
          <label>
            To
            <input
              type="date"
              className="field"
              value={filters.to ?? ''}
              onChange={(e) => setDates(filters.from, e.target.value || undefined)}
            />
          </label>
        </div>
      </div>
    </div>
  );
}

interface ChipGroupProps {
  label: string;
  values: string[];
  selected: string[] | undefined;
  onToggle: (value: string) => void;
}

/** A list filter as a row of toggle chips, one per value; absent when there are no values. */
function ChipGroup({ label, values, selected, onToggle }: ChipGroupProps) {
  if (values.length === 0) return null;
  return (
    <div role="group" aria-label={label} className="filter-group">
      <span className="filter-label" aria-hidden="true">
        {label}
      </span>
      <div className="chips">
        {values.map((value) => (
          <button
            key={value}
            type="button"
            className="chip"
            aria-pressed={selected?.includes(value) ?? false}
            onClick={() => onToggle(value)}
          >
            {value}
          </button>
        ))}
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
