import { useMutation } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { useEffect, useId, useRef } from 'react';
import { createPortal } from 'react-dom';
import type { DeleteCheckDto } from '@work-diary/shared';
import { deleteEntry } from './api';
import { writeScope } from './entryWrites';

/**
 * Deleting an entry, given what the delete check found: either a confirmation, or why it cannot
 * be done and which entries are in the way. What happens once it is gone is the caller's.
 */
export function DeleteDialog({
  slug,
  title,
  noun = 'entry',
  check,
  onClose,
  onDeleted,
}: {
  slug: string;
  title: string;
  /** What the dialog calls the entry. */
  noun?: 'entry' | 'snapshot';
  check: DeleteCheckDto;
  onClose: () => void;
  onDeleted: () => Promise<void>;
}) {
  const titleId = useId();
  const messageId = useId();
  const dismiss = useRef<HTMLButtonElement>(null);

  const remove = useMutation({
    // Waits for any write to the entry still under way, which would otherwise find no file.
    scope: writeScope(slug),
    mutationFn: () => deleteEntry(slug),
    onSuccess: async (blocked) => {
      if (!blocked) await onDeleted();
    },
  });
  // A reference may have appeared since the check.
  const referrers = remove.data?.referrers ?? check.referrers;
  const blocked = referrers.length > 0;

  // The least destructive button, also when a refusal has just replaced the confirmation.
  useEffect(() => dismiss.current?.focus(), [blocked]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || remove.isPending) return;
      e.preventDefault();
      onClose();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [remove.isPending, onClose]);

  const { snapshotCount: snapshots, imageCount: images } = check;
  const extras = [
    ...(snapshots === 0 ? [] : [`its ${snapshots} ${snapshots === 1 ? 'snapshot' : 'snapshots'}`]),
    ...(images === 0 ? [] : [`${images} ${images === 1 ? 'image' : 'images'} that nothing else uses`]),
  ];
  // “X”, “X” and one extra, or “X”, one extra and the other.
  const alsoGone = extras.map((extra, i) => `${i === extras.length - 1 ? ' and ' : ', '}${extra}`).join('');
  const named = noun === 'snapshot' ? `the snapshot “${title}”` : `“${title}”`;

  // On the body, so that no panel it is opened from can lay anything over it.
  return createPortal(
    <div className="modal-backdrop">
      <div className="modal" role="alertdialog" aria-modal="true" aria-labelledby={titleId} aria-describedby={messageId}>
        <h2 id={titleId}>{blocked ? 'Cannot delete' : `Delete ${noun}`}</h2>
        <p id={messageId}>
          {blocked
            ? `“${title}” can’t be deleted: these entries refer to it.`
            : `Permanently delete ${named}${alsoGone}. This cannot be undone.`}
        </p>
        {blocked ? (
          <ul className="delete-referrers">
            {referrers.map((referrer) => (
              <li key={referrer.slug}>
                <Link
                  to="/entries/$slug"
                  params={{ slug: referrer.slug }}
                  search={(filters) => filters}
                  // Closes too, as the referrer may be the entry already open, unless it is opened elsewhere.
                  onClick={(e) => {
                    if (!(e.ctrlKey || e.metaKey || e.shiftKey)) onClose();
                  }}
                >
                  {referrer.title}
                </Link>
                <span className="drawer-date">{referrer.date.slice(0, 10)}</span>
                {referrer.archived ? <span className="drawer-note">Archived</span> : null}
              </li>
            ))}
          </ul>
        ) : null}
        {remove.isError ? <p role="alert">{`Could not delete this ${noun}.`}</p> : null}
        <div className="capture-actions">
          <button ref={dismiss} type="button" disabled={remove.isPending} onClick={onClose}>
            {blocked ? 'Close' : 'Cancel'}
          </button>
          {blocked ? null : (
            <button type="button" data-danger disabled={remove.isPending} onClick={() => remove.mutate()}>
              Delete
            </button>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}
