import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { createContext, useContext, useState } from 'react';
import { addSourceEvent, fetchEntryLinks, fetchLibrary } from './api';

/** Whether the drawer is open, shared between the shell that lays it out and the button that reopens it. */
export const DrawerContext = createContext<{
  open: boolean;
  setOpen: (open: boolean) => void;
  /** Whether the open document is being edited; the link picker only appears then. */
  editing: boolean;
  setEditing: (editing: boolean) => void;
}>({
  open: false,
  setOpen: () => {},
  editing: false,
  setEditing: () => {},
});

export function useDrawer() {
  return useContext(DrawerContext);
}

/** Traceability for the open entry: the events it came from, and the artifacts that cite it. */
export function ContextDrawer({ slug }: { slug: string }) {
  const { setOpen, editing } = useDrawer();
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
                  <li key={event.slug}>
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
                  </li>
                ))}
              </ul>
            )}
            {editing ? (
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
  const q = query.trim();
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
        aria-label="Search events to link"
        placeholder="Link an event…"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
      />
      {add.isError ? <p role="alert">Could not add that event.</p> : null}
      {results.isError ? <p role="alert">Search failed.</p> : null}
      <ul className="drawer-list">
        {events.map((event) => (
          <li key={event.slug}>
            <button type="button" aria-label={`Add ${event.title}`} disabled={add.isPending} onClick={() => add.mutate(event.slug)}>
              + {event.title}
            </button>
            <span className="drawer-date">{event.date.slice(0, 10)}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
