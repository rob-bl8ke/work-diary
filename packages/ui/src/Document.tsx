import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useBlocker, useLocation } from '@tanstack/react-router';
import { lazy, Suspense, useEffect, useState } from 'react';
import Markdown from 'react-markdown';
import { useDrawer } from './ContextDrawer';
import { fetchEntry, saveEntryBody } from './api';

// Monaco is large: it loads only when someone edits.
const BodyEditor = lazy(() => import('./BodyEditor'));

/** The reading zone: no search chrome, only the entry. Editing swaps the rendered body for Monaco in place. */
export function Document({ slug }: { slug: string }) {
  const queryClient = useQueryClient();
  const drawer = useDrawer();
  const entry = useQuery({ queryKey: ['entry', slug], queryFn: () => fetchEntry(slug) });
  // Quick capture lands here ready to write.
  const startEditing = useLocation({ select: (l) => l.state.edit === true });
  const [draft, setDraft] = useState<string | null>(null);
  const [started, setStarted] = useState(false);
  useEffect(() => {
    if (startEditing && !started && entry.data) {
      setStarted(true);
      setDraft(entry.data.body);
    }
  }, [startEditing, started, entry.data]);
  const save = useMutation({
    mutationFn: (body: string) => saveEntryBody(slug, body),
    onSuccess: (saved) => {
      queryClient.setQueryData(['entry', slug], saved);
      void queryClient.invalidateQueries({ queryKey: ['library'] });
      setDraft(null);
    },
  });

  const editing = draft !== null;
  const { setEditing } = drawer;
  // Events are immutable, so only artifacts get the link picker.
  const linkable = editing && entry.data?.frontmatter.type !== 'event';
  useEffect(() => {
    setEditing(linkable);
    return () => setEditing(false);
  }, [linkable, setEditing]);
  // Leaving mid-edit (a drawer link, the library, back) would throw the draft away.
  const unsaved = editing && entry.data !== undefined && draft !== entry.data.body;
  const leaving = useBlocker({
    shouldBlockFn: () => unsaved,
    enableBeforeUnload: () => unsaved,
    disabled: !unsaved,
    withResolver: true,
  });

  // While the discard prompt is up, Save and Cancel would only compete with its buttons.
  const confirming = leaving.status === 'blocked';

  return (
    <section className="zone document" aria-label="Document">
      <div className="document-bar">
        <Link to="/" search={(filters) => filters} className="zone-back">
          Library
        </Link>
        {!drawer.open ? (
          <button type="button" onClick={() => drawer.setOpen(true)}>
            Context
          </button>
        ) : null}
        {entry.data && !editing && !confirming ? (
          <button type="button" onClick={() => setDraft(entry.data.body)}>
            Edit
          </button>
        ) : null}
        {editing && !confirming ? (
          <>
            <button type="button" data-primary disabled={save.isPending} onClick={() => save.mutate(draft)}>
              Save
            </button>
            <button type="button" disabled={save.isPending} onClick={() => setDraft(null)}>
              Cancel
            </button>
          </>
        ) : null}
      </div>
      {confirming ? (
        <div className="document-confirm" role="alert">
          <p>Discard your unsaved changes?</p>
          <button type="button" onClick={leaving.proceed}>
            Discard
          </button>
          <button type="button" onClick={leaving.reset}>
            Keep editing
          </button>
        </div>
      ) : null}
      {entry.isPending ? <p>Loading…</p> : null}
      {entry.isError ? <p role="alert">Could not load this entry.</p> : null}
      {save.isError ? <p role="alert">Could not save your changes.</p> : null}
      {entry.data ? (
        <>
          <h1>{entry.data.frontmatter.title}</h1>
          {editing ? (
            <div className="document-editor">
              <Suspense fallback={<p>Loading editor…</p>}>
                <BodyEditor value={draft} onChange={setDraft} />
              </Suspense>
            </div>
          ) : (
            <article className="document-body">
              <Markdown>{entry.data.body}</Markdown>
            </article>
          )}
        </>
      ) : null}
    </section>
  );
}
