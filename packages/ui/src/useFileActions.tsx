import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import type { DocumentAction } from './DocumentActions';
import { fetchFilePath, revealFile } from './api';

/** How copying the path went. `path` is the path to copy by hand, where it was had. */
type CopyOutcome = { done: true } | { done: false; path?: string };

/** What the ⋯ menu does with the entry's file, and what there is to say about how that went. */
export function useFileActions(slug: string) {
  const queryClient = useQueryClient();
  const filePath = { queryKey: ['file-path', slug], queryFn: () => fetchFilePath(slug) };
  const reveal = useMutation({ mutationFn: () => revealFile(slug) });
  const [copied, setCopied] = useState<CopyOutcome | null>(null);

  useEffect(() => {
    if (!copied?.done) return;
    const timer = setTimeout(() => setCopied(null), 2000);
    return () => clearTimeout(timer);
  }, [copied]);

  const forget = () => {
    reveal.reset();
    setCopied(null);
  };

  const copy = async () => {
    // Had already where it can be: some browsers refuse the clipboard once a request has been waited for.
    let path: string | undefined = queryClient.getQueryData(filePath.queryKey);
    try {
      path ??= await queryClient.fetchQuery<string>(filePath);
      await navigator.clipboard.writeText(path);
      setCopied({ done: true });
    } catch {
      setCopied({ done: false, path });
    }
  };

  const actions: DocumentAction[] = [
    {
      label: 'Show in folder',
      disabled: reveal.isPending,
      run: () => {
        forget();
        reveal.mutate();
      },
    },
    {
      label: 'Copy file path',
      run: () => {
        forget();
        void copy();
      },
    },
  ];

  // Apart from the alerts: it comes and goes by itself, so belongs where it moves nothing.
  const confirmation = copied?.done ? <p role="status">File path copied.</p> : null;

  const problem = (
    <>
      {reveal.isError ? (
        <p role="alert">Could not open the file manager. Use Copy file path in the ⋯ menu instead.</p>
      ) : null}
      {copied && !copied.done ? (
        <p role="alert">
          {copied.path ? `Could not copy the file path. It is ${copied.path}` : "Could not get this file's path."}
        </p>
      ) : null}
    </>
  );

  return { actions, confirmation, problem, prepare: () => void queryClient.prefetchQuery(filePath) };
}
