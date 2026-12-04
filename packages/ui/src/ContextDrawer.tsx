import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { Link, useNavigate } from '@tanstack/react-router';
import { createContext, useContext, useEffect, useRef, useState } from 'react';
import type { EntrySummaryDto } from '@work-diary/shared';
import {
  addSourceEvent,
  checkDelete,
  createSnapshot,
  fetchAiStatus,
  fetchEntry,
  fetchEntryLinks,
  searchEntries,
  fetchSnapshots,
  removeSourceEvent,
  restoreSnapshot,
  saveEntry,
  streamEnhance,
} from './api';
import { DeleteDialog } from './DeleteDialog';
import { refreshElsewhere } from './entryWrites';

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

/** The entry's links, shared by the drawer and the document. */
export function useEntryLinks(slug: string) {
  // Always stale: files are also edited outside the app, so each visit asks again.
  return useQuery({ queryKey: ['entry-links', slug], queryFn: () => fetchEntryLinks(slug), staleTime: 0 });
}

/** A write to an artifact may be refused because it has since been archived: reads again what says so. */
function rereadRefused(queryClient: QueryClient, artifact: string) {
  void queryClient.invalidateQueries({ queryKey: ['entry', artifact] });
  void queryClient.invalidateQueries({ queryKey: ['entry-links'] });
}

/** Traceability for the open entry: the events it came from, and the entries that refer to it. */
export function ContextDrawer({ slug }: { slug: string }) {
  const { setOpen } = useDrawer();
  const queryClient = useQueryClient();
  // Shares the document's own query, so it costs no extra request.
  const entry = useQuery({ queryKey: ['entry', slug], queryFn: () => fetchEntry(slug) });
  const type = entry.data?.frontmatter.type;
  // An archived artifact is read-only: its citations and body stay as they are until it is unarchived.
  const archived = entry.data?.archived ?? false;
  // Events are immutable and cite nothing: on one, links are made and broken in the artifacts that cite it.
  const isEvent = type === 'event';
  const linkable = entry.data !== undefined && !isEvent;
  // Events are immutable and snapshots frozen; only the live artifacts have history and can be enhanced.
  const liveArtifact = entry.data !== undefined && type !== 'event' && type !== 'snapshot';
  const snapshotOf = entry.data?.frontmatter.type === 'snapshot' ? entry.data.frontmatter['snapshot-of'] : undefined;
  const unlink = useMutation({
    mutationFn: ({ artifact, event }: Citation) => removeSourceEvent(artifact, event),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['entry-links'] }),
    onError: (_error, { artifact }) => rereadRefused(queryClient, artifact),
  });
  const links = useEntryLinks(slug);

  return (
    <>
      <div className="drawer-header">
        <h2>Context</h2>
        <button type="button" aria-label="Close context drawer" onClick={() => setOpen(false)}>
          ×
        </button>
      </div>
      {liveArtifact ? <VersionHistory key={slug} slug={slug} /> : null}
      {liveArtifact ? <Enhance slug={slug} archived={archived} /> : null}
      {snapshotOf !== undefined ? <SnapshotActions slug={slug} source={snapshotOf} /> : null}
      {/* Until the entry's type is known, an event would flash a Source Events section. */}
      {entry.isPending || links.isPending ? <p>Loading…</p> : null}
      {links.isError ? <p role="alert">Could not load links.</p> : null}
      {!entry.isPending && links.data ? (
        <>
          {isEvent ? (
            <section aria-labelledby="drawer-link-artifact">
              <h3 id="drawer-link-artifact">Link an artifact</h3>
              <LinkPicker
                key={slug}
                slug={slug}
                kind="artifact"
                linked={links.data.referencedIn.filter((r) => r.cites).map((r) => r.slug)}
              />
            </section>
          ) : (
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
                          disabled={archived || unlink.isPending}
                          onClick={() => unlink.mutate({ artifact: slug, event: event.slug })}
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
                <LinkPicker
                  key={slug}
                  slug={slug}
                  kind="event"
                  linked={links.data.sourceEvents.map((e) => e.slug)}
                  disabled={archived}
                />
              ) : null}
            </section>
          )}
          <section aria-labelledby="drawer-referenced-in">
            <h3 id="drawer-referenced-in">Referenced In</h3>
            {links.data.referencedIn.length === 0 ? (
              <p className="drawer-empty">Not referenced anywhere.</p>
            ) : (
              <ul className="drawer-list">
                {links.data.referencedIn.map((referrer) => (
                  <li key={referrer.slug} className="drawer-item">
                    <div className="drawer-item-text">
                      <Link to="/entries/$slug" params={{ slug: referrer.slug }}>
                        {referrer.title}
                      </Link>
                      <span className="drawer-date">{referrer.date.slice(0, 10)}</span>
                      {isEvent ? (
                        <span className="drawer-note">{referrer.cites ? 'Cites this event' : 'Body link'}</span>
                      ) : null}
                    </div>
                    {isEvent && referrer.cites ? (
                      <button
                        type="button"
                        className="drawer-action"
                        aria-label={`Unlink ${referrer.title}`}
                        disabled={referrer.archived || unlink.isPending}
                        onClick={() => unlink.mutate({ artifact: referrer.slug, event: slug })}
                      >
                        Unlink
                      </button>
                    ) : null}
                  </li>
                ))}
              </ul>
            )}
            {isEvent && unlink.isError ? <p role="alert">Could not unlink that artifact.</p> : null}
          </section>
        </>
      ) : null}
    </>
  );
}

/** Snapshots of the open artifact, each of which can be deleted, and the inline prompt that takes a new one. */
function VersionHistory({ slug }: { slug: string }) {
  const queryClient = useQueryClient();
  const [title, setTitle] = useState<string | null>(null);
  const snapshots = useQuery({ queryKey: ['snapshots', slug], queryFn: () => fetchSnapshots(slug) });
  const save = useMutation({
    mutationFn: (name: string) => createSnapshot(slug, name),
    onSuccess: () => {
      setTitle(null);
      void queryClient.invalidateQueries({ queryKey: ['snapshots', slug] });
      void queryClient.invalidateQueries({ queryKey: ['library'] });
    },
  });
  const trimmed = (title ?? '').trim();

  const heading = useRef<HTMLHeadingElement>(null);
  const deleteTrigger = useRef<HTMLButtonElement | null>(null);
  const rereadList = () => queryClient.invalidateQueries({ queryKey: ['snapshots', slug] });
  // Asked each time, as an entry may have come to link to the snapshot. What it finds opens the dialog.
  const deleteCheck = useMutation({
    mutationFn: (snapshot: EntrySummaryDto) => checkDelete(snapshot.slug),
    // The row may be of a file that has since gone.
    onError: rereadList,
  });
  const closeDelete = () => {
    deleteCheck.reset();
    deleteTrigger.current?.focus();
  };
  const afterDelete = async (deleted: string) => {
    await rereadList();
    queryClient.removeQueries({ queryKey: ['entry', deleted] });
    refreshElsewhere(queryClient);
    deleteCheck.reset();
    // The row, and the button that asked, are gone.
    heading.current?.focus();
  };

  return (
    <section aria-labelledby="drawer-version-history">
      <h3 id="drawer-version-history" ref={heading} tabIndex={-1}>
        Version history
      </h3>
      {title === null ? (
        <button type="button" className="drawer-action" onClick={() => setTitle('')}>
          Save snapshot
        </button>
      ) : (
        <form
          className="snapshot-form"
          onSubmit={(e) => {
            e.preventDefault();
            if (trimmed !== '') save.mutate(trimmed);
          }}
        >
          <input
            type="text"
            className="field"
            aria-label="Snapshot title"
            placeholder="Name this version…"
            autoFocus
            value={title}
            onChange={(e) => setTitle(e.target.value)}
          />
          <button type="submit" className="drawer-action" disabled={trimmed === '' || save.isPending}>
            Save
          </button>
          <button type="button" className="drawer-action" disabled={save.isPending} onClick={() => setTitle(null)}>
            Cancel
          </button>
        </form>
      )}
      {save.isError ? <p role="alert">Could not save the snapshot.</p> : null}
      {snapshots.isError ? <p role="alert">Could not load version history.</p> : null}
      {snapshots.data?.length === 0 ? <p className="drawer-empty">No snapshots yet.</p> : null}
      <ul className="drawer-list">
        {snapshots.data?.map((snapshot) => (
          <li key={snapshot.slug} className="drawer-item">
            <div className="drawer-item-text">
              <Link to="/entries/$slug" params={{ slug: snapshot.slug }}>
                {snapshot.title}
              </Link>
              <span className="drawer-date">{snapshot.date.slice(0, 10)}</span>
            </div>
            <button
              type="button"
              className="drawer-action"
              aria-label={`Delete snapshot ${snapshot.title}`}
              disabled={deleteCheck.isPending}
              onClick={(e) => {
                deleteTrigger.current = e.currentTarget;
                deleteCheck.mutate(snapshot);
              }}
            >
              Delete
            </button>
          </li>
        ))}
      </ul>
      {deleteCheck.isError ? <p role="alert">Could not check whether that snapshot can be deleted.</p> : null}
      {deleteCheck.data ? (
        <DeleteDialog
          slug={deleteCheck.variables.slug}
          title={deleteCheck.variables.title}
          noun="snapshot"
          check={deleteCheck.data}
          onClose={closeDelete}
          onDeleted={() => afterDelete(deleteCheck.variables.slug)}
        />
      ) : null}
    </section>
  );
}

const NOT_CONFIGURED_HINT = 'Configure AI in .env to enable';

type Reply = { text: string; status: 'streaming' | 'done' | 'error' };

/** Asks the AI to revise the open artifact, previews the reply as it streams, and applies it on request. */
function Enhance({ slug, archived }: { slug: string; archived: boolean }) {
  const queryClient = useQueryClient();
  const status = useQuery({ queryKey: ['ai-status'], queryFn: fetchAiStatus });
  const [reply, setReply] = useState<Reply | null>(null);
  const running = useRef<AbortController | null>(null);

  const stop = () => running.current?.abort();
  // A stream left running would keep writing to a drawer that has moved on.
  useEffect(() => stop, []);
  useEffect(() => {
    stop();
    setReply(null);
  }, [slug]);

  const start = async () => {
    stop();
    const controller = new AbortController();
    running.current = controller;
    setReply({ text: '', status: 'streaming' });
    try {
      for await (const piece of streamEnhance(slug, controller.signal)) {
        setReply((r) => (r && !controller.signal.aborted ? { ...r, text: r.text + piece } : r));
      }
      if (!controller.signal.aborted) setReply((r) => (r ? { ...r, status: 'done' } : r));
    } catch {
      if (!controller.signal.aborted) setReply((r) => (r ? { ...r, status: 'error' } : r));
    }
  };

  const apply = useMutation({
    mutationFn: async (text: string) => {
      // Asked first: a backup can be taken of an archived artifact, which then refuses the text.
      if ((await fetchEntry(slug)).archived) throw new Error(`"${slug}" is archived`);
      await createSnapshot(slug, 'Pre-Enhance backup');
      return saveEntry(slug, text);
    },
    onSuccess: (saved) => {
      queryClient.setQueryData(['entry', slug], saved);
      void queryClient.invalidateQueries({ queryKey: ['entry-links'] });
      void queryClient.invalidateQueries({ queryKey: ['snapshots', slug] });
      void queryClient.invalidateQueries({ queryKey: ['library'] });
      setReply(null);
    },
    onError: () => rereadRefused(queryClient, slug),
  });

  // Until it is known whether a provider exists, the button would flash the wrong state.
  if (!status.isSuccess) return null;
  const configured = status.data;
  const unavailableReason = !configured ? NOT_CONFIGURED_HINT : archived ? 'Unarchive to enhance' : undefined;
  const discard = () => {
    stop();
    setReply(null);
  };

  return (
    <section aria-labelledby="drawer-enhance">
      <h3 id="drawer-enhance">AI</h3>
      <button
        type="button"
        className="drawer-action"
        disabled={unavailableReason !== undefined || reply !== null}
        title={unavailableReason}
        aria-describedby={unavailableReason ? 'enhance-hint' : undefined}
        onClick={() => void start()}
      >
        Enhance
      </button>
      {unavailableReason ? (
        <p id="enhance-hint" className="drawer-empty">
          {unavailableReason}
        </p>
      ) : null}
      {reply ? (
        <section className="enhance-preview" aria-label="Enhance preview">
          <pre className="enhance-text" aria-live="polite">
            {reply.text}
          </pre>
          {reply.status === 'streaming' ? <p className="drawer-empty">Writing…</p> : null}
          {reply.status === 'error' ? (
            <p role="alert">The AI response was interrupted.</p>
          ) : null}
          {apply.isError ? <p role="alert">Could not apply the changes.</p> : null}
          <div className="enhance-actions">
            {reply.status === 'done' ? (
              <button
                type="button"
                className="drawer-action"
                disabled={archived || apply.isPending}
                onClick={() => apply.mutate(reply.text)}
              >
                Apply
              </button>
            ) : null}
            {reply.status === 'error' ? (
              <button type="button" className="drawer-action" onClick={() => void start()}>
                Retry
              </button>
            ) : null}
            <button type="button" className="drawer-action" disabled={apply.isPending} onClick={discard}>
              Discard
            </button>
            {reply.status !== 'error' ? (
              <button type="button" className="drawer-action" disabled={apply.isPending} onClick={() => void start()}>
                Regenerate
              </button>
            ) : null}
          </div>
        </section>
      ) : null}
    </section>
  );
}

/** Shown while a snapshot is open: where it came from, and putting it back. */
function SnapshotActions({ slug, source }: { slug: string; source: string }) {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  // Restoring rewrites the artifact, which cannot be done while it is archived.
  const artifact = useQuery({ queryKey: ['entry', source], queryFn: () => fetchEntry(source) });
  const archived = artifact.data?.archived ?? false;
  const restore = useMutation({
    mutationFn: () => restoreSnapshot(slug),
    onSuccess: async (restored) => {
      await queryClient.invalidateQueries();
      // The page shows what it holds on arrival, and Edit starts from it, so hold the restored
      // artifact, not a copy read before the restore. A read still under way could put that copy back.
      await queryClient.cancelQueries({ queryKey: ['entry', restored.slug] });
      queryClient.setQueryData(['entry', restored.slug], restored);
      void navigate({ to: '/entries/$slug', params: { slug: restored.slug } });
    },
    onError: () => rereadRefused(queryClient, source),
  });

  return (
    <section aria-labelledby="drawer-snapshot">
      <h3 id="drawer-snapshot">Snapshot</h3>
      <p>
        Of <Link to="/entries/$slug" params={{ slug: source }}>{source}</Link>
      </p>
      <button type="button" className="drawer-action" disabled={archived || restore.isPending} onClick={() => restore.mutate()}>
        Restore this version
      </button>
      <p className="drawer-empty">
        {archived
          ? 'Unarchive the artifact to restore this version.'
          : 'The current version is saved first as a "Pre-restore backup".'}
      </p>
      {restore.isError ? <p role="alert">Could not restore this version.</p> : null}
    </section>
  );
}

/** One `source-events` line: the artifact that holds it, and the event it names. */
type Citation = { artifact: string; event: string };

/** What the picker offers from each side of a citation. Either way, only the artifact is written. */
const PICKERS = {
  event: {
    label: 'Search events to link',
    placeholder: 'Link an event…',
    search: (q: string) => searchEntries({ q, type: ['event'] }),
    cite: (open: string, chosen: string): Citation => ({ artifact: open, event: chosen }),
    failure: 'Could not add that event.',
  },
  artifact: {
    label: 'Search artifacts to link',
    placeholder: 'Link an artifact…',
    search: (q: string) => searchEntries({ q }, 'artifacts'),
    cite: (open: string, chosen: string): Citation => ({ artifact: chosen, event: open }),
    failure: 'Could not link that artifact.',
  },
};

/** Searches for the other end of a citation and adds it to the artifact's `source-events`. */
function LinkPicker({
  slug,
  kind,
  linked,
  disabled = false,
}: {
  slug: string;
  kind: keyof typeof PICKERS;
  linked: string[];
  disabled?: boolean;
}) {
  const picker = PICKERS[kind];
  const queryClient = useQueryClient();
  const [query, setQuery] = useState('');
  const q = useDebounced(query.trim(), SEARCH_DEBOUNCE_MS);
  const results = useQuery({
    queryKey: ['link-picker', kind, q],
    queryFn: () => picker.search(q),
    enabled: q !== '',
  });
  const add = useMutation({
    mutationFn: (chosen: string) => {
      const { artifact, event } = picker.cite(slug, chosen);
      return addSourceEvent(artifact, event);
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['entry-links'] });
    },
    onError: (_error, chosen) => rereadRefused(queryClient, picker.cite(slug, chosen).artifact),
  });
  const offered = (results.data?.items ?? []).filter((r) => !linked.includes(r.slug));

  return (
    <div className="link-picker">
      <input
        type="search"
        className="field"
        aria-label={picker.label}
        placeholder={picker.placeholder}
        value={query}
        disabled={disabled}
        onChange={(e) => setQuery(e.target.value)}
      />
      {add.isError ? <p role="alert">{picker.failure}</p> : null}
      {results.isError ? <p role="alert">Search failed.</p> : null}
      <ul className="drawer-list">
        {offered.map((result) => (
          <li key={result.slug} className="drawer-item">
            <div className="drawer-item-text">
              <span>{result.title}</span>
              <span className="drawer-date">{result.date.slice(0, 10)}</span>
            </div>
            <button
              type="button"
              className="drawer-action"
              aria-label={`Add ${result.title}`}
              disabled={disabled || add.isPending}
              onClick={() => add.mutate(result.slug)}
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
