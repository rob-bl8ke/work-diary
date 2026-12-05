import { useQuery } from '@tanstack/react-query';
import { searchEntries } from './api';

export const STARTERS_KEY = ['library', 'starters'];

/** The starters on offer, archived ones left out. Asked afresh each time, as files are also written outside the app. */
export function useStarters(enabled: boolean) {
  return useQuery({
    queryKey: STARTERS_KEY,
    queryFn: () => searchEntries({ type: ['starter'] }),
    enabled,
    staleTime: 0,
    // Nothing waits for them, so a failure is said at once.
    retry: false,
  });
}
