import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate } from '@tanstack/react-router';
import { useEffect, useId, useRef } from 'react';
import type { DeleteCheckDto } from '@work-diary/shared';
import { deleteEntry } from './api';
import { refreshElsewhere, writeScope } from './entryWrites';

/**
 * Deleting the open entry, given what the delete check found: either a confirmation, or why it
 * cannot be done and which entries are in the way. Deleting returns to the library.
 */
export function DeleteDialog({
  slug,
  title,
  check,
  onClose,
}: {
  slug: string;
  title: string;
  check: DeleteCheckDto;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const titleId = useId();
  const messageId = useId();
  const dismiss = useRef<HTMLButtonElement>(null);

  const remove = useMutation({
    // Waits for any write to the entry still under way, which would otherwise find no file.
    scope: writeScope(slug),
    mutationFn: () => deleteEntry(slug),
    onSuccess: async (blocked) => {
      if (blocked) return;
      // Leaves the document first: it would ask again for what is now gone.
      await navigate({ to: '/', search: (filters) => filters, replace: true });
      // The entry and its snapshots: nothing of theirs is on the page any more.
      queryClient.removeQueries({ queryKey: ['entry'], type: 'inactive' });
      refreshElsewhere(queryClient);
      void queryClient.invalidateQueries({ queryKey: ['snapshots'] });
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

  const snapshots = check.snapshotCount;
  const alsoGone = snapshots === 0 ? '' : ` and its ${snapshots} ${snapshots === 1 ? 'snapshot' : 'snapshots'}`;

  return (
    <div className="modal-backdrop">
      <div className="modal" role="alertdialog" aria-modal="true" aria-labelledby={titleId} aria-describedby={messageId}>
        <h2 id={titleId}>{blocked ? 'Cannot delete' : 'Delete entry'}</h2>
        <p id={messageId}>
          {blocked
            ? `“${title}” can’t be deleted: these entries refer to it.`
            : `Permanently delete “${title}”${alsoGone}. This cannot be undone.`}
        </p>
        {blocked ? (
          <ul className="delete-referrers">
            {referrers.map((referrer) => (
              <li key={referrer.slug}>
                <Link to="/entries/$slug" params={{ slug: referrer.slug }} search={(filters) => filters}>
                  {referrer.title}
                </Link>
                <span className="drawer-date">{referrer.date.slice(0, 10)}</span>
                {referrer.archived ? <span className="drawer-note">Archived</span> : null}
              </li>
            ))}
          </ul>
        ) : null}
        {remove.isError ? <p role="alert">Could not delete this entry.</p> : null}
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
    </div>
  );
}
