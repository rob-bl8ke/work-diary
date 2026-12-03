import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { EntryFrontmatter } from '@work-diary/shared';
import { Link, useBlocker, useLocation } from '@tanstack/react-router';
import { lazy, Suspense, useEffect, useState } from 'react';
import { useDrawer } from './ContextDrawer';
import { MarkdownBody } from './MarkdownBody';
import { PageTitle } from './PageTitle';
import { fetchEntry, saveEntryBody } from './api';

// Monaco is large: it loads only when someone edits.
const BodyEditor = lazy(() => import('./BodyEditor'));

const ANNOTATIONS_HEADING = /^## Annotations[ \t]*$/m;

/**
 * A snapshot's body is frozen above its `## Annotations` heading; only what follows is for
 * editing. Anything else is edited whole.
 */
function splitEditable(type: string, body: string): { frozen: string; editable: string } {
  const match = type === 'snapshot' ? ANNOTATIONS_HEADING.exec(body) : null;
  if (!match) return { frozen: '', editable: body };
  const end = match.index + match[0].length;
  return { frozen: body.slice(0, end), editable: body.slice(end).replace(/^\r?\n\r?\n?/, '') };
}

/** A date that starts YYYY-MM-DD, with whatever time follows. */
const ISO_DATE = /^\d{4}-\d{2}-\d{2}/;

/** Type, date (day only) and service. Hand-written files may lack any of them, or date them their own way. */
function detailsOf({ type, date, service }: Partial<Pick<EntryFrontmatter, 'type' | 'date' | 'service'>>): string[] {
  const written = String(date ?? '');
  const day = ISO_DATE.exec(written)?.[0] ?? written;
  return [type ?? '', day, [service].flat().filter(Boolean).join(', ')];
}

/** The reading zone: no search chrome, only the entry. Editing swaps the rendered body for Monaco in place. */
export function Document({ slug }: { slug: string }) {
  const queryClient = useQueryClient();
  const drawer = useDrawer();
  const entry = useQuery({ queryKey: ['entry', slug], queryFn: () => fetchEntry(slug) });
  // Quick capture lands here ready to write.
  const startEditing = useLocation({ select: (l) => l.state.edit === true });
  const [draft, setDraft] = useState<string | null>(null);
  // For a snapshot the editor holds the annotations only; the frozen part is put back on save.
  const parts = entry.data ? splitEditable(entry.data.frontmatter.type, entry.data.body) : undefined;
  const [started, setStarted] = useState(false);
  useEffect(() => {
    if (startEditing && !started && entry.data) {
      setStarted(true);
      setDraft(splitEditable(entry.data.frontmatter.type, entry.data.body).editable);
    }
  }, [startEditing, started, entry.data]);
  const save = useMutation({
    mutationFn: (text: string) =>
      saveEntryBody(slug, parts && parts.frozen ? `${parts.frozen}\n\n${text}` : text),
    onSuccess: (saved) => {
      queryClient.setQueryData(['entry', slug], saved);
      void queryClient.invalidateQueries({ queryKey: ['library'] });
      setDraft(null);
    },
  });

  const editing = draft !== null;
  // Leaving mid-edit (a drawer link, the library, back) would throw the draft away.
  const unsaved = editing && parts !== undefined && draft !== parts.editable;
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
        {parts && !editing && !confirming ? (
          <button type="button" onClick={() => setDraft(parts.editable)}>
            {parts.frozen ? 'Edit annotations' : 'Edit'}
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
          <PageTitle title={entry.data.frontmatter.title} details={detailsOf(entry.data.frontmatter)} />
          {/* A snapshot's frozen text (ending in its Annotations heading) stays visible above the editor. */}
          {editing && parts?.frozen ? (
            <MarkdownBody>{parts.frozen}</MarkdownBody>
          ) : null}
          {editing ? (
            <div className="document-editor">
              <Suspense fallback={<p>Loading editor…</p>}>
                <BodyEditor value={draft} onChange={setDraft} />
              </Suspense>
            </div>
          ) : (
            <MarkdownBody>{entry.data.body}</MarkdownBody>
          )}
        </>
      ) : null}
    </section>
  );
}
