import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { EntryType } from '@work-diary/shared';
import { createEntry } from './api';
import { matchesShortcut, useQuickCaptureShortcut } from './shortcuts';

const TYPES: { value: EntryType; label: string; key: string }[] = [
  { value: 'event', label: 'Event', key: 'e' },
  { value: 'adr', label: 'ADR', key: 'a' },
  { value: 'plan', label: 'Plan', key: 'p' },
  { value: 'note', label: 'Note', key: 'n' },
];

const splitTags = (raw: string) =>
  raw
    .split(',')
    .map((t) => t.trim())
    .filter(Boolean);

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
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [type, setType] = useState<EntryType>('note');
  const [title, setTitle] = useState('');
  const [tags, setTags] = useState('');
  const [service, setService] = useState('');
  const [expanded, setExpanded] = useState(false);
  const [confirmingDiscard, setConfirmingDiscard] = useState(false);
  const typeRefs = useRef<Record<string, HTMLInputElement | null>>({});

  const create = useMutation({
    mutationFn: createEntry,
    onSuccess: (entry) => {
      queryClient.setQueryData(['entry', entry.slug], entry);
      void queryClient.invalidateQueries({ queryKey: ['library'] });
      onClose();
      void navigate({ to: '/entries/$slug', params: { slug: entry.slug }, state: { edit: true } });
    },
  });

  // Focus starts on the type group so E/A/P/N work immediately; Tab moves on to the title.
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
      if (e.target instanceof HTMLButtonElement) return;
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
    const tagList = splitTags(tags);
    const svc = service.trim();
    create.mutate({
      type,
      title: title.trim(),
      ...(tagList.length > 0 ? { tags: tagList } : {}),
      ...(svc ? { service: svc } : {}),
    });
  };

  return (
    <div className="modal-backdrop">
      <form className="modal" role="dialog" aria-modal="true" aria-label="Quick capture" onSubmit={submit}>
        <fieldset className="capture-types">
          <legend>Type (press E, A, P or N)</legend>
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
        <button
          type="button"
          className="capture-toggle"
          aria-expanded={expanded}
          onClick={() => setExpanded((v) => !v)}
        >
          {expanded ? 'Fewer fields' : 'More fields'}
        </button>
        {expanded ? (
          <>
            <label className="capture-field">
              Tags
              <input type="text" value={tags} placeholder="comma separated" onChange={(e) => setTags(e.target.value)} />
            </label>
            <label className="capture-field">
              Service
              <input type="text" value={service} onChange={(e) => setService(e.target.value)} />
            </label>
          </>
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
