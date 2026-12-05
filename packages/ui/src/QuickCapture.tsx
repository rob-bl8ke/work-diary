import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { EntryType } from '@work-diary/shared';
import { createEntry, searchEntries } from './api';
import { useOpenInEditor } from './editRequest';
import { matchesShortcut, useQuickCaptureShortcut } from './shortcuts';
import { TagEditor } from './TagEditor';

const STARTERS_KEY = ['library', 'starters'];

const TYPES: { value: EntryType; label: string; key: string }[] = [
  { value: 'event', label: 'Event', key: 'e' },
  { value: 'adr', label: 'ADR', key: 'a' },
  { value: 'plan', label: 'Plan', key: 'p' },
  { value: 'note', label: 'Note', key: 'n' },
  { value: 'starter', label: 'Starter', key: 's' },
  { value: 'template', label: 'Template', key: 't' },
];

/** The quick-capture shortcut (Alt+N by default) from anywhere: pick a type, give it a title, land in the editor on the new entry. */
export function QuickCapture() {
  const [open, setOpen] = useState(false);
  const shortcut = useQuickCaptureShortcut();

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (matchesShortcut(e, shortcut)) {
        e.preventDefault();
        setOpen(true);
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [shortcut]);

  return open ? <CaptureDialog onClose={() => setOpen(false)} /> : null;
}

function CaptureDialog({ onClose }: { onClose: () => void }) {
  const openInEditor = useOpenInEditor();
  const queryClient = useQueryClient();
  const [type, setType] = useState<EntryType>('note');
  const [title, setTitle] = useState('');
  const [tags, setTags] = useState<string[]>([]);
  const [expanded, setExpanded] = useState(false);
  const [confirmingDiscard, setConfirmingDiscard] = useState(false);
  const typeRefs = useRef<Record<string, HTMLInputElement | null>>({});

  const [starterSlug, setStarterSlug] = useState('');
  // What a note can start from. Asked on each opening, as files are also written outside the app.
  const starters = useQuery({
    queryKey: STARTERS_KEY,
    queryFn: () => searchEntries({ type: ['starter'] }),
    enabled: type === 'note',
    staleTime: 0,
    // A note can be created without them, so a failure is said at once.
    retry: false,
  });
  const offered = starters.data?.items ?? [];
  // One that is no longer offered is no longer chosen, which is said so that it is not missed.
  const chosenStarter = offered.some((s) => s.slug === starterSlug) ? starterSlug : '';
  const starterGone = starterSlug !== '' && chosenStarter === '';

  const create = useMutation({
    mutationFn: createEntry,
    // The chosen starter may have been archived or deleted since it was listed.
    onError: () => queryClient.invalidateQueries({ queryKey: STARTERS_KEY }),
    onSuccess: (entry) => {
      queryClient.setQueryData(['entry', entry.slug], entry);
      void queryClient.invalidateQueries({ queryKey: ['library'] });
      void queryClient.invalidateQueries({ queryKey: ['facets'] });
      onClose();
      openInEditor(entry.slug);
    },
  });

  // Focus starts on the type group so E/A/P/N/S/T work immediately; Tab moves on to the title.
  useEffect(() => typeRefs.current['note']?.focus(), []);

  // Nothing typed: just close. Otherwise ask first.
  const requestClose = () => (title.trim() === '' ? onClose() : setConfirmingDiscard(true));

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        if (confirmingDiscard) setConfirmingDiscard(false);
        else requestClose();
        return;
      }
      // Letters are text while typing in a field, and plain button presses elsewhere.
      if (e.target instanceof HTMLButtonElement || e.target instanceof HTMLSelectElement) return;
      if (e.target instanceof HTMLInputElement && e.target.type === 'text') return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const match = TYPES.find((t) => t.key === e.key.toLowerCase());
      if (match) {
        setType(match.value);
        typeRefs.current[match.value]?.focus();
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [confirmingDiscard, title, onClose]);

  const canSubmit = title.trim() !== '' && !create.isPending;

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!canSubmit) return;
    create.mutate({
      type,
      title: title.trim(),
      ...(tags.length > 0 ? { tags } : {}),
      ...(type === 'note' && chosenStarter ? { starter: chosenStarter } : {}),
    });
  };

  return (
    <div className="modal-backdrop">
      <form className="modal" role="dialog" aria-modal="true" aria-label="Quick capture" onSubmit={submit}>
        <fieldset className="capture-types">
          <legend>Type (press E, A, P, N, S or T)</legend>
          {TYPES.map((t) => (
            <label key={t.value}>
              <input
                ref={(el) => {
                  typeRefs.current[t.value] = el;
                }}
                type="radio"
                name="type"
                checked={type === t.value}
                onChange={() => setType(t.value)}
              />
              {t.label}
            </label>
          ))}
        </fieldset>
        <label className="capture-field">
          Title
          <input type="text" value={title} onChange={(e) => setTitle(e.target.value)} />
        </label>
        {type === 'note' ? (
          <label className="capture-field">
            Start from
            <select value={chosenStarter} onChange={(e) => setStarterSlug(e.target.value)}>
              <option value="">None</option>
              {offered.map((s) => (
                <option key={s.slug} value={s.slug}>
                  {s.title}
                </option>
              ))}
            </select>
          </label>
        ) : null}
        {type === 'note' && starters.isError ? <p role="alert">Could not load starters.</p> : null}
        {type === 'note' && starterGone ? <p role="alert">The chosen starter is no longer available.</p> : null}
        <button
          type="button"
          className="capture-toggle"
          aria-expanded={expanded}
          onClick={() => setExpanded((v) => !v)}
        >
          {expanded ? 'Fewer fields' : 'More fields'}
        </button>
        {expanded ? (
          <div className="capture-field">
            <span aria-hidden="true">Tags</span>
            <TagEditor tags={tags} addOnBlur onChange={(change) => setTags(change)} />
          </div>
        ) : null}
        {create.isError ? <p role="alert">Could not create the entry.</p> : null}
        {confirmingDiscard ? (
          <div className="capture-confirm" role="alert">
            <p>Discard this entry?</p>
            <button type="button" onClick={onClose}>
              Discard
            </button>
            <button type="button" onClick={() => setConfirmingDiscard(false)}>
              Keep editing
            </button>
          </div>
        ) : (
          <div className="capture-actions">
            <button type="button" onClick={requestClose}>
              Cancel
            </button>
            <button type="submit" data-primary disabled={!canSubmit}>
              Create
            </button>
          </div>
        )}
      </form>
    </div>
  );
}
