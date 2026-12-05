import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { isGuided, type EntryResponseDto } from '@work-diary/shared';
import { createSnapshot, fetchAiStatus, fetchEntry, saveEntry, streamEnhance } from './api';
import { rereadRefused } from './entryWrites';
import { Guidance, useUnsavedGuidance } from './Guidance';

const NOT_CONFIGURED_HINT = 'Configure AI in .env to enable';

/** The drawer's AI section for a live artifact: its guidance, where it has any, and Enhance. */
export function AiSection({ entry }: { entry: EntryResponseDto }) {
  const status = useQuery({ queryKey: ['ai-status'], queryFn: fetchAiStatus });
  const guided = isGuided(entry.frontmatter.type);
  // Guidance needs no provider, so does not wait to hear of one.
  if (!guided && !status.isSuccess) return null;

  return (
    <section aria-labelledby="drawer-ai">
      <h3 id="drawer-ai">AI</h3>
      {guided ? <Guidance key={entry.slug} entry={entry} /> : null}
      {/* Until it is known whether a provider exists, the button would flash the wrong state. */}
      {status.isSuccess ? <Enhance slug={entry.slug} archived={entry.archived} configured={status.data} /> : null}
    </section>
  );
}

type Reply = { text: string; status: 'streaming' | 'done' | 'error' };

/** Asks the AI to revise the open artifact, previews the reply as it streams, and applies it on request. */
function Enhance({ slug, archived, configured }: { slug: string; archived: boolean; configured: boolean }) {
  const queryClient = useQueryClient();
  // The API reads the file, so would not be asked with what the field shows.
  const unsavedGuidance = useUnsavedGuidance();
  const [reply, setReply] = useState<Reply | null>(null);
  const running = useRef<AbortController | null>(null);

  const stop = () => running.current?.abort();
  // A stream left running would keep writing to a drawer that has moved on.
  useEffect(() => stop, []);
  useEffect(() => {
    stop();
    setReply(null);
  }, [slug]);

  const start = async () => {
    stop();
    const controller = new AbortController();
    running.current = controller;
    setReply({ text: '', status: 'streaming' });
    try {
      for await (const piece of streamEnhance(slug, controller.signal)) {
        setReply((r) => (r && !controller.signal.aborted ? { ...r, text: r.text + piece } : r));
      }
      if (!controller.signal.aborted) setReply((r) => (r ? { ...r, status: 'done' } : r));
    } catch {
      if (!controller.signal.aborted) setReply((r) => (r ? { ...r, status: 'error' } : r));
    }
  };

  const apply = useMutation({
    mutationFn: async (text: string) => {
      // Asked first: a backup can be taken of an archived artifact, which then refuses the text.
      if ((await fetchEntry(slug)).archived) throw new Error(`"${slug}" is archived`);
      await createSnapshot(slug, 'Pre-Enhance backup');
      return saveEntry(slug, text);
    },
    onSuccess: (saved) => {
      queryClient.setQueryData(['entry', slug], saved);
      void queryClient.invalidateQueries({ queryKey: ['entry-links'] });
      void queryClient.invalidateQueries({ queryKey: ['snapshots', slug] });
      void queryClient.invalidateQueries({ queryKey: ['library'] });
      setReply(null);
    },
    onError: () => rereadRefused(queryClient, slug),
  });

  const unavailableReason = !configured
    ? NOT_CONFIGURED_HINT
    : archived
      ? 'Unarchive to enhance'
      : unsavedGuidance
        ? 'Save the guidance to enhance'
        : undefined;
  const discard = () => {
    stop();
    setReply(null);
  };

  return (
    <>
      <button
        type="button"
        className="drawer-action"
        disabled={unavailableReason !== undefined || reply !== null}
        title={unavailableReason}
        aria-describedby={unavailableReason ? 'enhance-hint' : undefined}
        onClick={() => void start()}
      >
        Enhance
      </button>
      {unavailableReason ? (
        <p id="enhance-hint" className="drawer-empty">
          {unavailableReason}
        </p>
      ) : null}
      {reply ? (
        <section className="enhance-preview" aria-label="Enhance preview">
          <pre className="enhance-text" aria-live="polite">
            {reply.text}
          </pre>
          {reply.status === 'streaming' ? <p className="drawer-empty">Writing…</p> : null}
          {reply.status === 'error' ? (
            <p role="alert">The AI response was interrupted.</p>
          ) : null}
          {apply.isError ? <p role="alert">Could not apply the changes.</p> : null}
          <div className="enhance-actions">
            {reply.status === 'done' ? (
              <button
                type="button"
                className="drawer-action"
                disabled={archived || apply.isPending}
                onClick={() => apply.mutate(reply.text)}
              >
                Apply
              </button>
            ) : null}
            {reply.status === 'error' ? (
              <button type="button" className="drawer-action" disabled={unsavedGuidance} onClick={() => void start()}>
                Retry
              </button>
            ) : null}
            <button type="button" className="drawer-action" disabled={apply.isPending} onClick={discard}>
              Discard
            </button>
            {reply.status !== 'error' ? (
              <button
                type="button"
                className="drawer-action"
                disabled={apply.isPending || unsavedGuidance}
                onClick={() => void start()}
              >
                Regenerate
              </button>
            ) : null}
          </div>
        </section>
      ) : null}
    </>
  );
}
