import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { createContext, useContext } from 'react';
import { fetchEntryLinks } from './api';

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
