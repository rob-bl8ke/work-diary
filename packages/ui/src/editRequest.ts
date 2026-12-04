import { useLocation, useNavigate, useRouter } from '@tanstack/react-router';
import { useCallback, useEffect, useState } from 'react';

/** Opens an entry straight into the editor: where quick capture and restoring a snapshot land. */
export function useOpenInEditor() {
  const navigate = useNavigate();
  return useCallback(
    (slug: string) => void navigate({ to: '/entries/$slug', params: { slug }, state: { edit: slug } }),
    [navigate],
  );
}

/**
 * Whether this visit to the entry asked for the editor, until `done` is called. The request names
 * the entry, so a page still on screen while the router moves on does not take it for itself.
 */
export function useEditRequest(slug: string) {
  const router = useRouter();
  const inHistory = useLocation({ select: (l) => l.state.edit === slug });
  const [pending, setPending] = useState(false);
  useEffect(() => {
    if (!inHistory) return;
    setPending(true);
    // The request is good for this visit only: Back, Forward and reload find the history entry without it.
    const { href, state } = router.history.location;
    const { edit: _spent, ...rest } = state;
    router.history.replace(href, rest);
  }, [inHistory, router]);
  const done = useCallback(() => setPending(false), []);
  return { pending, done };
}
