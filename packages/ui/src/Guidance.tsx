import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useBlocker } from '@tanstack/react-router';
import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { guidanceOf, type EntryResponseDto } from '@work-diary/shared';
import { fetchEntry, saveGuidance } from './api';
import { rereadRefused, writeScope } from './entryWrites';
import { useStarters } from './starters';

interface Drafts {
  /** The unsaved guidance of the open entry; undefined when there is none. */
  draft: string | undefined;
  /** Holds `text` as the entry's draft, or drops the draft where the text is what is saved. */
  setDraft: (slug: string, text: string, saved: string) => void;
  /** Drops the entry's draft if it is still `sent`, which has now been saved. */
  dropSaved: (slug: string, sent: string) => void;
  /** Drops the draft, going back to what is saved. */
  revert: () => void;
  /** Adds `addition` to the end of the entry's guidance, as an unsaved edit. */
  append: (slug: string, addition: string, saved: string) => void;
  /** How many times `append` has been called, so that the field can be put in view each time. */
  appendCount: number;
  /** Present while leaving the entry waits for an answer. */
  leaving: { discard: () => void; stay: () => void } | undefined;
}

const DraftContext = createContext<Drafts>({
  draft: undefined,
  setDraft: () => {},
  dropSaved: () => {},
  revert: () => {},
  append: () => {},
  appendCount: 0,
  leaving: undefined,
});

/**
 * Holds unsaved guidance above the context drawer, so that closing the drawer does not lose it,
 * and asks before leaving the entry would.
 */
export function GuidanceDrafts({
  slug,
  onAsk,
  children,
}: {
  /** The open entry, if one is. */
  slug: string | undefined;
  /** Called when there is a question to answer, so that it can be put in view. */
  onAsk: () => void;
  children: ReactNode;
}) {
  const [held, setHeld] = useState<{ slug: string; text: string } | null>(null);
  const draft = held !== null && held.slug === slug ? held.text : undefined;
  const unsaved = draft !== undefined;
  const blocker = useBlocker({
    shouldBlockFn: ({ current, next }) => {
      const blocks = unsaved && next.pathname !== current.pathname;
      // On every attempt, as the question may have been put out of view since the last.
      if (blocks) onAsk();
      return blocks;
    },
    enableBeforeUnload: () => unsaved,
    disabled: !unsaved,
    withResolver: true,
  });
  // A save that finishes while the question is up leaves nothing to ask about.
  useEffect(() => {
    if (blocker.status === 'blocked' && !unsaved) blocker.proceed();
  }, [blocker.status, unsaved]);
  // Dropped only once the entry has been left: after Discard, another question may yet keep it open.
  useEffect(() => setHeld((now) => (now?.slug === slug ? now : null)), [slug]);

  const setDraft = useCallback((of: string, text: string, saved: string) => {
    setHeld(text === saved ? null : { slug: of, text });
  }, []);
  const dropSaved = useCallback((of: string, sent: string) => {
    setHeld((now) => (now?.slug === of && now.text === sent ? null : now));
  }, []);
  const revert = useCallback(() => setHeld(null), []);
  const [appendCount, setAppendCount] = useState(0);
  const append = useCallback((of: string, addition: string, saved: string) => {
    setHeld((now) => ({ slug: of, text: withAddition(now?.slug === of ? now.text : saved, addition) }));
    setAppendCount((count) => count + 1);
  }, []);
  const leaving = blocker.status === 'blocked' ? { discard: blocker.proceed, stay: blocker.reset } : undefined;

  return (
    <DraftContext.Provider value={{ draft, setDraft, dropSaved, revert, append, appendCount, leaving }}>
      {children}
    </DraftContext.Provider>
  );
}

/** `guidance` with `addition` as a paragraph of its own at the end. */
function withAddition(guidance: string, addition: string): string {
  return guidance.trim() === '' ? addition : `${guidance.trimEnd()}\n\n${addition}`;
}

/** Puts a request into the guidance field, for the user to edit and save or not. */
export function AddRequestToGuidance({ entry, request }: { entry: EntryResponseDto; request: string }) {
  const { draft, append } = useContext(DraftContext);
  const saved = guidanceOf(entry.frontmatter);
  const text = (draft ?? saved).trimEnd();
  // The whole of its last paragraph, not just the same closing words.
  const added = text === request || text.endsWith(`\n\n${request}`);
  return (
    <button
      type="button"
      className="drawer-action"
      // Not twice running.
      disabled={entry.archived || added}
      onClick={() => append(entry.slug, request, saved)}
    >
      Add request to guidance
    </button>
  );
}

/** Whether the open entry's guidance has edits not yet saved. */
export function useUnsavedGuidance(): boolean {
  return useContext(DraftContext).draft !== undefined;
}

/** The question put when leaving the entry would throw unsaved guidance away. */
export function GuidanceLeavePrompt() {
  const { leaving } = useContext(DraftContext);
  if (!leaving) return null;
  return (
    <div className="guidance-confirm" role="alert">
      <p>Discard your unsaved guidance?</p>
      <button type="button" className="drawer-action" onClick={leaving.discard}>
        Discard
      </button>
      <button type="button" className="drawer-action" autoFocus onClick={leaving.stay}>
        Keep editing
      </button>
    </div>
  );
}

/** What tells Enhance what kind of note this is, or, on a starter, the notes made from it. */
export function Guidance({ entry }: { entry: EntryResponseDto }) {
  const { slug, archived, frontmatter } = entry;
  const queryClient = useQueryClient();
  const { draft, setDraft, dropSaved, revert, appendCount } = useContext(DraftContext);
  const saved = guidanceOf(frontmatter);
  const text = draft ?? saved;
  // Folded away, unless it comes back with edits waiting.
  const [open, setOpen] = useState(draft !== undefined);
  useEffect(() => {
    if (appendCount > 0 && draft !== undefined) setOpen(true);
  }, [appendCount]);

  const save = useMutation({
    scope: writeScope(slug),
    mutationFn: (sent: string) => saveGuidance(slug, sent),
    onSuccess: (written, sent) => {
      queryClient.setQueryData(['entry', slug], written);
      dropSaved(slug, sent);
    },
    onError: () => rereadRefused(queryClient, slug),
  });

  return (
    <details className="guidance" open={open} onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>
        <span>Guidance</span>
        {draft !== undefined ? <em> (unsaved)</em> : null}
      </summary>
      <p id="guidance-hint" className="drawer-empty">
        {frontmatter.type === 'starter'
          ? 'Copied into notes made from this starter, where it tells Enhance what kind of note they are.'
          : 'Tells Enhance what kind of note this is.'}
      </p>
      <textarea
        className="field"
        aria-label="Guidance"
        aria-describedby="guidance-hint"
        rows={6}
        readOnly={archived || save.isPending}
        value={text}
        onChange={(e) => setDraft(slug, e.target.value, saved)}
      />
      <button
        type="button"
        className="drawer-action"
        disabled={archived || draft === undefined || save.isPending}
        onClick={() => save.mutate(text)}
      >
        Save guidance
      </button>
      {/* An archived artifact cannot be saved, so edits made before it was are only in the way. */}
      {archived && draft !== undefined ? (
        <button type="button" className="drawer-action" onClick={revert}>
          Discard edits
        </button>
      ) : null}
      {save.isError ? <p role="alert">Could not save the guidance.</p> : null}
      {/* A note that has guidance has no use for another's; clearing the field brings this back. */}
      {frontmatter.type === 'note' && text.trim() === '' ? (
        <CopyFromStarter
          shown={open}
          disabled={archived || save.isPending}
          onCopy={(copied) => setDraft(slug, copied, saved)}
        />
      ) : null}
    </details>
  );
}

/** Puts a chosen starter's guidance into the field, for the user to save or not. */
function CopyFromStarter({
  shown,
  disabled,
  onCopy,
}: {
  shown: boolean;
  disabled: boolean;
  onCopy: (guidance: string) => void;
}) {
  const starters = useStarters(shown);
  const offered = starters.data?.items ?? [];
  const [slug, setSlug] = useState('');
  const chosen = offered.some((s) => s.slug === slug) ? slug : '';
  const copy = useMutation({ mutationFn: async (from: string) => guidanceOf((await fetchEntry(from)).frontmatter) });

  return (
    <div className="guidance-copy">
      <p className="drawer-empty">
        Or fill the box above with a starter's guidance. Nothing is saved until you save.
      </p>
      <select
        className="field"
        aria-label="Starter to copy guidance from"
        value={chosen}
        disabled={disabled}
        onChange={(e) => {
          copy.reset();
          setSlug(e.target.value);
        }}
      >
        <option value="">Choose a starter…</option>
        {offered.map((starter) => (
          <option key={starter.slug} value={starter.slug}>
            {starter.title}
          </option>
        ))}
      </select>
      <button
        type="button"
        className="drawer-action"
        disabled={disabled || chosen === '' || copy.isPending}
        // Not run if the field has gone by the time the starter is read.
        onClick={() => copy.mutate(chosen, { onSuccess: (guidance) => guidance && onCopy(guidance) })}
      >
        Copy guidance from starter
      </button>
      {starters.isError ? <p role="alert">Could not load starters.</p> : null}
      {copy.isError ? <p role="alert">Could not read that starter.</p> : null}
      {copy.data === '' ? <p className="drawer-empty">That starter has no guidance.</p> : null}
    </div>
  );
}
