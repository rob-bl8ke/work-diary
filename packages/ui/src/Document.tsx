import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  DEFAULT_DELIMITERS,
  delimiterProblem,
  delimitersInForce,
  extractVariables,
  isArchivable,
  toTagList,
  writtenDelimiters,
  type Delimiters,
  type EntryFrontmatter,
  type EntryResponseDto,
} from '@work-diary/shared';
import { useBlocker, useNavigate } from '@tanstack/react-router';
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useDrawer, useEntryLinks } from './ContextDrawer';
import { DeleteDialog } from './DeleteDialog';
import { DocumentActions } from './DocumentActions';
import { LargeImageDialog } from './LargeImageDialog';
import { useFileActions } from './useFileActions';
import { IMAGE_TYPES, useImageInsert } from './useImageInsert';
import type { EditorHandle } from './BodyEditor';
import { useEditRequest } from './editRequest';
import { refreshElsewhere, writeScope } from './entryWrites';
import { MarkdownBody } from './MarkdownBody';
import { usePublishDraft } from './openDraft';
import { PageTitle } from './PageTitle';
import { Tabs } from './Tabs';
import { TagEditor, type TagChange } from './TagEditor';
import { TemplateVariables } from './TemplateVariables';
import { checkDelete, fetchEntry, saveEntry, saveTags, setArchived } from './api';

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

interface Draft {
  title: string;
  /** What the editor holds: for a snapshot, the annotations only. */
  body: string;
  /** As their fields show them. Only a template's can be edited. */
  delimiters: Delimiters;
}

/** What the delimiter fields show: where a template sets none, the defaults, as text to edit. */
const shownDelimiters = (written: Delimiters): Delimiters =>
  written.prefix === '' && written.suffix === '' ? { ...DEFAULT_DELIMITERS } : written;

/** What the frontmatter should write for what the fields show: nothing for the defaults. */
const storedDelimiters = (shown: Delimiters): Delimiters =>
  shown.prefix === DEFAULT_DELIMITERS.prefix && shown.suffix === DEFAULT_DELIMITERS.suffix ? { prefix: '', suffix: '' } : shown;

function sameDelimiters(a: Delimiters, b: Delimiters): boolean {
  const [stored, other] = [storedDelimiters(a), storedDelimiters(b)];
  return stored.prefix === other.prefix && stored.suffix === other.suffix;
}

/**
 * What editing starts from, and what it leaves alone: a snapshot keeps its frozen text and the
 * title it was taken under.
 */
function editingOf({ frontmatter, body }: EntryResponseDto): { original: Draft; frozen: string; titleFixed: boolean } {
  const { frozen, editable } = splitEditable(frontmatter.type, body);
  // A hand-written file may give no title, or a number for one.
  const original = { title: String(frontmatter.title ?? ''), body: editable, delimiters: shownDelimiters(writtenDelimiters(frontmatter)) };
  return { original, frozen, titleFixed: frontmatter.type === 'snapshot' };
}

/** A date that starts YYYY-MM-DD, with whatever time follows. */
const ISO_DATE = /^\d{4}-\d{2}-\d{2}/;

/** Type and date (day only). Hand-written files may lack either, or date them their own way. */
function detailsOf({ type, date }: Partial<Pick<EntryFrontmatter, 'type' | 'date'>>): string[] {
  const written = String(date ?? '');
  const day = ISO_DATE.exec(written)?.[0] ?? written;
  return [type ?? '', day];
}

/** The reading zone: no search chrome, only the entry. Editing swaps the title for a text box and the rendered body for Monaco, in place. */
export function Document({ slug }: { slug: string }) {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const drawer = useDrawer();
  const entry = useQuery({ queryKey: ['entry', slug], queryFn: () => fetchEntry(slug) });
  // Read-only until unarchived.
  const archived = entry.data?.archived ?? false;
  // Tells which of the body's links are broken.
  const links = useEntryLinks(slug);
  const [draft, setDraft] = useState<Draft | null>(null);
  const { original, frozen = '', titleFixed = false } = entry.data ? editingOf(entry.data) : {};
  // Quick capture lands here ready to write.
  const editRequest = useEditRequest(slug);
  useEffect(() => {
    if (editRequest.pending && entry.data) {
      editRequest.done();
      setDraft(editingOf(entry.data).original);
    }
  }, [editRequest.pending, editRequest.done, entry.data]);
  const [tagsFailed, setTagsFailed] = useState(false);
  const retag = useMutation({
    scope: writeScope(slug),
    // The change is applied to the tags in the file now, which may hold more than the page shows:
    // an earlier change just saved, or an edit made elsewhere.
    mutationFn: async (change: TagChange) => {
      const current = await fetchEntry(slug);
      const tags = toTagList(current.frontmatter.tags);
      const next = change(tags);
      const unchanged = next.length === tags.length && next.every((tag, i) => tag === tags[i]);
      return unchanged ? current : saveTags(slug, next);
    },
    onSuccess: (saved) => queryClient.setQueryData(['entry', slug], saved),
    onError: () => {
      setTagsFailed(true);
      // Shows whatever the file now holds.
      return queryClient.invalidateQueries({ queryKey: ['entry', slug] });
    },
    onSettled: () => refreshElsewhere(queryClient),
  });
  const save = useMutation({
    scope: writeScope(slug),
    mutationFn: ({ title, body, delimiters }: Draft) =>
      saveEntry(
        slug,
        frozen ? `${frozen}\n\n${body}` : body,
        // What is untouched is not sent, so a hand-written value stays as it is in the file.
        {
          ...(title === original?.title ? {} : { title: title.trim() }),
          ...(original && sameDelimiters(delimiters, original.delimiters)
            ? {}
            : {
                'delimiter-prefix': storedDelimiters(delimiters).prefix,
                'delimiter-suffix': storedDelimiters(delimiters).suffix,
              }),
        },
      ),
    onSuccess: (saved) => {
      queryClient.setQueryData(['entry', slug], saved);
      refreshElsewhere(queryClient);
      setDraft(null);
    },
    // It may have been refused because the entry has since been archived.
    onError: () => queryClient.invalidateQueries({ queryKey: ['entry', slug] }),
  });

  const archiving = useMutation({
    scope: writeScope(slug),
    mutationFn: (archived: boolean) => setArchived(slug, archived),
    onSuccess: (saved) => queryClient.setQueryData(['entry', slug], saved),
    // Even a request that failed may have changed the file.
    onError: () => queryClient.invalidateQueries({ queryKey: ['entry', slug] }),
    onSettled: () => refreshElsewhere(queryClient),
  });
  const actionsTrigger = useRef<HTMLButtonElement>(null);
  // Asked each time, as other entries may have come to refer to this one. What it finds opens the dialog.
  const deleteCheck = useMutation({ mutationFn: () => checkDelete(slug) });
  const closeDelete = useCallback(() => {
    deleteCheck.reset();
    actionsTrigger.current?.focus();
  }, [deleteCheck.reset]);
  const leaveDeleted = async () => {
    // Leaves the document first: it would ask again for what is now gone.
    // Nothing unsaved is worth asking about: what it was for is gone.
    await navigate({ to: '/', search: (filters) => filters, replace: true, ignoreBlocker: true });
    // The entry and its snapshots: nothing of theirs is on the page any more.
    queryClient.removeQueries({ queryKey: ['entry'], type: 'inactive' });
    refreshElsewhere(queryClient);
    void queryClient.invalidateQueries({ queryKey: ['snapshots'] });
  };

  const fileActions = useFileActions(slug);

  const [bodyEditor, setBodyEditor] = useState<EditorHandle | null>(null);
  const images = useImageInsert(slug, draft?.title ?? '', bodyEditor);
  const imageFiles = useRef<HTMLInputElement>(null);

  const [view, setView] = useState('document');
  const { link } = images;
  const insertImage = useCallback(
    (name: string) => {
      // The editor is on the Document tab.
      setView('document');
      link(name);
    },
    [link],
  );
  usePublishDraft(draft?.body, bodyEditor && !archived ? insertImage : undefined);
  const startEditing = (from: Draft) => {
    images.reset();
    // The editor is on the Document tab.
    setView('document');
    setDraft(from);
  };
  // Only a template has variables. They are read from the draft while there is one.
  const templateBody = entry.data?.frontmatter.type === 'template' ? (draft?.body ?? entry.data.body) : undefined;
  const delimiters = draft?.delimiters ?? original?.delimiters ?? { prefix: '', suffix: '' };
  const { prefix, suffix } = delimitersInForce(delimiters);
  // What marks placeholders, in the editor and the read view, is given these.
  const templateDelimiters = templateBody === undefined ? undefined : { prefix, suffix };
  const variableCount = useMemo(
    () => extractVariables(templateBody ?? '', { prefix, suffix }).length,
    [templateBody, prefix, suffix],
  );

  const editing = draft !== null;
  const editingTitle = editing && !titleFixed;
  const untitled = editingTitle && draft.title.trim() === '';
  const delimitersChanged = editing && original !== undefined && !sameDelimiters(draft.delimiters, original.delimiters);
  // The API would refuse them. A bad pair already in the file is not sent, so does not stop a save.
  const delimitersInvalid =
    delimitersChanged && delimiterProblem(draft.delimiters.prefix, draft.delimiters.suffix) !== undefined;
  // Leaving mid-edit (a drawer link, the library, back) would throw the draft away.
  const unsaved =
    delimitersChanged || (editing && original !== undefined && (draft.title !== original.title || draft.body !== original.body));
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
        {fileActions.confirmation}
        {!drawer.open ? (
          <button type="button" onClick={() => drawer.setOpen(true)}>
            Context
          </button>
        ) : null}
        {original && !editing && !confirming ? (
          <button type="button" disabled={archived} onClick={() => startEditing(original)}>
            {frozen ? 'Edit annotations' : 'Edit'}
          </button>
        ) : null}
        {editing && !confirming ? (
          <>
            <button
              type="button"
              disabled={archived || !bodyEditor || images.pending}
              onClick={() => {
                setView('document');
                imageFiles.current?.click();
              }}
            >
              Insert image
            </button>
            <input
              ref={imageFiles}
              data-testid="image-files"
              type="file"
              accept={IMAGE_TYPES}
              multiple
              hidden
              onChange={(e) => {
                images.insert(Array.from(e.target.files ?? []));
                // So that choosing the same file again is heard.
                e.target.value = '';
              }}
            />
            {/* Not while an image is on its way: the entry would be saved without its link. */}
            <button type="button" data-primary disabled={archived || save.isPending || images.pending || untitled || delimitersInvalid} onClick={() => save.mutate(draft)}>
              Save
            </button>
            <button type="button" disabled={save.isPending} onClick={() => setDraft(null)}>
              Cancel
            </button>
          </>
        ) : null}
        {entry.data && !confirming ? (
          <DocumentActions
            triggerRef={actionsTrigger}
            onOpen={fileActions.prepare}
            actions={[
              ...fileActions.actions,
              // A snapshot belongs to its artifact, and a draft is to be saved or dropped first.
              ...(entry.data.frontmatter.type !== 'snapshot' && !editing
                ? [
                    ...(isArchivable(entry.data.frontmatter.type)
                      ? [
                          {
                            label: archived ? 'Unarchive' : 'Archive',
                            disabled: archiving.isPending,
                            run: () => archiving.mutate(!archived),
                          },
                        ]
                      : []),
                    { label: 'Delete', disabled: deleteCheck.isPending, run: () => deleteCheck.mutate() },
                  ]
                : []),
            ]}
          />
        ) : null}
      </div>
      {archived ? (
        <div className="document-archived" role="status" aria-label="Archived">
          <p>Archived</p>
          <button
            type="button"
            disabled={archiving.isPending}
            onClick={() => {
              // The banner is about to go.
              actionsTrigger.current?.focus();
              archiving.mutate(false);
            }}
          >
            Unarchive
          </button>
        </div>
      ) : null}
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
      {fileActions.problem}
      {deleteCheck.isError ? <p role="alert">Could not check whether this entry can be deleted.</p> : null}
      {deleteCheck.data && entry.data ? (
        <DeleteDialog
          slug={slug}
          title={String(entry.data.frontmatter.title ?? slug)}
          check={deleteCheck.data}
          onClose={closeDelete}
          onDeleted={leaveDeleted}
        />
      ) : null}
      {entry.isPending ? <p>Loading…</p> : null}
      {entry.isError ? <p role="alert">Could not load this entry.</p> : null}
      {save.isError ? <p role="alert">Could not save your changes.</p> : null}
      {editing && images.problem ? <p role="alert">{images.problem}</p> : null}
      {images.question ? <LargeImageDialog key={images.question.id} {...images.question} /> : null}
      {tagsFailed ? <p role="alert">Could not save your tags.</p> : null}
      {archiving.isError ? (
        <p role="alert">{`Could not ${archiving.variables ? 'archive' : 'unarchive'} this entry.`}</p>
      ) : null}
      {entry.data ? (
        <>
          <PageTitle
            title={editingTitle ? draft.title : entry.data.frontmatter.title}
            details={detailsOf(entry.data.frontmatter)}
            onChange={editingTitle && !archived ? (title) => setDraft({ ...draft, title }) : undefined}
          >
            <TagEditor
              linked
              disabled={archived}
              tags={toTagList(entry.data.frontmatter.tags)}
              onChange={
                entry.data.frontmatter.type === 'snapshot'
                  ? undefined
                  : (change) => {
                      setTagsFailed(false);
                      retag.mutate(change);
                    }
              }
            />
          </PageTitle>
          <Tabs
            label="Document views"
            selected={view}
            onSelect={setView}
            tabs={[
              {
                id: 'document',
                label: 'Document',
                content: (
                  <>
                    {/* A snapshot's frozen text (ending in its Annotations heading) stays visible above the editor. */}
                    {editing && frozen ? (
                      <MarkdownBody slug={slug} brokenLinks={links.data?.brokenLinks}>{frozen}</MarkdownBody>
                    ) : null}
                    {editing ? (
                      <div className="document-editor">
                        <Suspense fallback={<p>Loading editor…</p>}>
                          <BodyEditor
                            slug={slug}
                            value={draft.body}
                            onChange={(body) => setDraft((d) => d && { ...d, body })}
                            delimiters={templateDelimiters}
                            readOnly={archived}
                            onReady={setBodyEditor}
                            onFiles={images.receive}
                          />
                        </Suspense>
                      </div>
                    ) : (
                      <MarkdownBody
                        slug={slug}
                        brokenLinks={links.data?.brokenLinks}
                        // Not behind another tab, whose panel keeps this one mounted.
                        tintPlaceholders={view === 'document' ? templateDelimiters : undefined}
                      >
                        {entry.data.body}
                      </MarkdownBody>
                    )}
                  </>
                ),
              },
              ...(templateBody !== undefined
                ? [
                    {
                      id: 'variables',
                      label: 'Variables',
                      badge: variableCount,
                      content: (
                        <TemplateVariables
                          slug={slug}
                          body={templateBody}
                          shown={view === 'variables'}
                          delimiters={delimiters}
                          onDelimitersChange={
                            editing && !archived ? (next) => setDraft((d) => d && { ...d, delimiters: next }) : undefined
                          }
                          brokenLinks={links.data?.brokenLinks}
                        />
                      ),
                    },
                  ]
                : []),
            ]}
          />
        </>
      ) : null}
    </section>
  );
}
