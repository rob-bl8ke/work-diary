import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { createContext, useContext, useEffect, useState } from 'react';
import { addSourceEvent, fetchEntry, fetchEntryLinks, fetchLibrary, removeSourceEvent } from './api';

/** Pause after the last keystroke before the picker searches. */
const SEARCH_DEBOUNCE_MS = 250;

/** Whether the drawer is open, shared between the shell that lays it out and the button that reopens it. */
export const DrawerContext = createContext<{ open: boolean; setOpen: (open: boolean) => void }>({
  open: false,
  setOpen: () => {},
});

export function useDrawer() {
  return useContext(DrawerContext);
}

/** Traceability for the open entry: the events it came from, and the artifacts that cite it. */
export function ContextDrawer({ slug }: { slug: string }) {
  const { setOpen } = useDrawer();
  const queryClient = useQueryClient();
  // Shares the document's own query, so it costs no extra request. Events are immutable, so they can't be linked.
  const entry = useQuery({ queryKey: ['entry', slug], queryFn: () => fetchEntry(slug) });
  const linkable = entry.data !== undefined && entry.data.frontmatter.type !== 'event';
  const unlink = useMutation({
    mutationFn: (eventSlug: string) => removeSourceEvent(slug, eventSlug),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['entry-links'] }),
  });
  const links = useQuery({ queryKey: ['entry-links', slug], queryFn: () => fetchEntryLinks(slug) });

  return (
    <>
      <div className="drawer-header">
        <h2>Context</h2>
        <button type="button" aria-label="Close context drawer" onClick={() => setOpen(false)}>
          ×
        </button>
      </div>
      {links.isPending ? <p>Loading…</p> : null}
      {links.isError ? <p role="alert">Could not load links.</p> : null}
      {links.data ? (
        <>
          <section aria-labelledby="drawer-source-events">
            <h3 id="drawer-source-events">Source Events</h3>
            {links.data.sourceEvents.length === 0 ? (
              <p className="drawer-empty">No source events.</p>
            ) : (
              <ul className="drawer-list">
                {links.data.sourceEvents.map((event) => (
                  <li key={event.slug} className="drawer-item">
                    <div className="drawer-item-text">
                      {event.found ? (
                        <>
                          <Link to="/entries/$slug" params={{ slug: event.slug }}>
                            {event.title}
                          </Link>
                          <span className="drawer-date">{event.date.slice(0, 10)}</span>
                        </>
                      ) : (
                        <>
                          <span>{event.slug}</span>
                          <span className="drawer-missing">file not found</span>
                        </>
                      )}
                    </div>
                    {linkable ? (
                      <button
                        type="button"
                        className="drawer-action"
                        aria-label={`Unlink ${event.found ? event.title : event.slug}`}
                        disabled={unlink.isPending}
                        onClick={() => unlink.mutate(event.slug)}
                      >
                        Unlink
                      </button>
                    ) : null}
                  </li>
                ))}
              </ul>
            )}
            {unlink.isError ? <p role="alert">Could not unlink that event.</p> : null}
            {linkable ? (
              <LinkPicker slug={slug} linked={links.data.sourceEvents.map((e) => e.slug)} />
            ) : null}
          </section>
          <section aria-labelledby="drawer-referenced-in">
            <h3 id="drawer-referenced-in">Referenced In</h3>
            {links.data.referencedIn.length === 0 ? (
              <p className="drawer-empty">Not referenced by any artifact.</p>
            ) : (
              <ul className="drawer-list">
                {links.data.referencedIn.map((artifact) => (
                  <li key={artifact.slug}>
                    <Link to="/entries/$slug" params={{ slug: artifact.slug }}>
                      {artifact.title}
                    </Link>
                    <span className="drawer-date">{artifact.date.slice(0, 10)}</span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </>
      ) : null}
    </>
  );
}

/** Searches events and cites the chosen one in the artifact's `source-events`. */
function LinkPicker({ slug, linked }: { slug: string; linked: string[] }) {
  const queryClient = useQueryClient();
  const [query, setQuery] = useState('');
  const q = useDebounced(query.trim(), SEARCH_DEBOUNCE_MS);
  const results = useQuery({
    queryKey: ['link-picker', q],
    queryFn: () => fetchLibrary(q),
    enabled: q !== '',
  });
  const add = useMutation({
    mutationFn: (eventSlug: string) => addSourceEvent(slug, eventSlug),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['entry-links'] });
    },
  });
  const events = (results.data ?? []).filter((r) => r.type === 'event' && !linked.includes(r.slug));

  return (
    <div className="link-picker">
      <input
        type="search"
        className="field"
        aria-label="Search events to link"
        placeholder="Link an event…"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
      />
      {add.isError ? <p role="alert">Could not add that event.</p> : null}
      {results.isError ? <p role="alert">Search failed.</p> : null}
      <ul className="drawer-list">
        {events.map((event) => (
          <li key={event.slug} className="drawer-item">
            <div className="drawer-item-text">
              <span>{event.title}</span>
              <span className="drawer-date">{event.date.slice(0, 10)}</span>
            </div>
            <button
              type="button"
              className="drawer-action"
              aria-label={`Add ${event.title}`}
              disabled={add.isPending}
              onClick={() => add.mutate(event.slug)}
            >
              Add
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

function useDebounced<T>(value: T, delayMs: number): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), delayMs);
    return () => clearTimeout(timer);
  }, [value, delayMs]);
  return debounced;
}
