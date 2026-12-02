import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { useVirtualizer } from '@tanstack/react-virtual';
import { useRef, useState } from 'react';
import { fetchLibrary, type LibraryItem } from './api';

const ROW_HEIGHT = 116;

interface LibraryProps {
  query: string | undefined;
  onQueryChange: (query: string) => void;
}

export function Library({ query, onQueryChange }: LibraryProps) {
  // The box keeps its own text so typing never waits on the URL round trip.
  const [text, setText] = useState(query ?? '');
  const { data, isPending, isError } = useQuery({
    queryKey: ['library', query ?? ''],
    queryFn: () => fetchLibrary(query),
    placeholderData: keepPreviousData,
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
        onChange={(e) => {
          setText(e.target.value);
          onQueryChange(e.target.value);
        }}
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
    estimateSize: () => ROW_HEIGHT,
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
              className="entry-card"
              style={{ height: ROW_HEIGHT - 8, transform: `translateY(${row.start}px)` }}
            >
              <Link to="/entries/$slug" params={{ slug: item.slug }} search={(filters) => filters}>
                <h2>{item.title}</h2>
                {item.snippet ? <p className="entry-snippet">{item.snippet}</p> : null}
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
