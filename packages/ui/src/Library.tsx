import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { useVirtualizer } from '@tanstack/react-virtual';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { SNIPPET_MATCH_END, SNIPPET_MATCH_START } from '@work-diary/shared';
import { fetchLibrary, type LibraryItem } from './api';

/** First guess at a card's height; each rendered card is then measured. */
const ESTIMATED_ROW_HEIGHT = 116;
/** Pause after the last keystroke before the query reaches the URL and the API. */
const SEARCH_DEBOUNCE_MS = 250;

interface LibraryProps {
  query: string | undefined;
  onQueryChange: (query: string) => void;
}

export function Library({ query, onQueryChange }: LibraryProps) {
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
      {isError ? (
        <p role="alert">Could not load entries.</p>
      ) : isPending ? (
        <p>Loading…</p>
      ) : data.length === 0 ? (
        <p>{query ? 'No entries match.' : 'No entries yet.'}</p>
      ) : (
        <EntryList items={data} />
      )}
    </section>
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
