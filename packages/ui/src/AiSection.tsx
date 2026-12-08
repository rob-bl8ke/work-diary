import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { isEnhanceable, isGuided, type AiEnhanceDto, type EntryResponseDto } from '@work-diary/shared';
import { createSnapshot, fetchAiStatus, fetchEntry, saveEntry, streamEnhance } from './api';
import { rereadRefused } from './entryWrites';
import { AddRequestToGuidance, Guidance, useUnsavedGuidance } from './Guidance';

const NOT_CONFIGURED_HINT = 'Configure AI in .env to enable';

/** The drawer's AI section for a live artifact that can be enhanced: its guidance, where it has any, and Enhance. */
export function AiSection({ entry }: { entry: EntryResponseDto }) {
  const status = useQuery({ queryKey: ['ai-status'], queryFn: fetchAiStatus });
  const guided = isGuided(entry.frontmatter.type);
  // The API would refuse any other type. Guidance needs no provider, so does not wait to hear of one.
  if (!isEnhanceable(entry.frontmatter.type) || (!guided && !status.isSuccess)) return null;

  return (
    <section aria-labelledby="drawer-ai">
      <h3 id="drawer-ai">AI</h3>
      {guided ? <Guidance key={entry.slug} entry={entry} /> : null}
      {/* Until it is known whether a provider exists, the button would flash the wrong state. */}
      {status.isSuccess ? <Enhance key={`enhance-${entry.slug}`} entry={entry} configured={status.data} /> : null}
    </section>
  );
}

type Reply = {
  /** What was asked for, so that Regenerate and Retry can ask again. */
  run: AiEnhanceDto;
  text: string;
  status: 'streaming' | 'done' | 'error';
  /** The preview that Refine started from, to go back to should this reply fail. */
  previous?: Reply;
};

/** Asks the AI to revise the open artifact, previews the reply as it streams, and applies it on request. */
function Enhance({ entry, configured }: { entry: EntryResponseDto; configured: boolean }) {
  const { slug, archived } = entry;
  const queryClient = useQueryClient();
  // The API reads the file, so would not be asked with what the field shows.
  const unsavedGuidance = useUnsavedGuidance();
  const [reply, setReply] = useState<Reply | null>(null);
  const [request, setRequest] = useState('');
  const [followUp, setFollowUp] = useState('');
  const [lastRequest, setLastRequest] = useState<string>();
  const running = useRef<AbortController | null>(null);

  const stop = () => running.current?.abort();
  // A stream left running would keep writing to a drawer that has moved on.
  useEffect(() => stop, []);

  const start = async (run: AiEnhanceDto, previous?: Reply) => {
    stop();
    const controller = new AbortController();
    running.current = controller;
    setReply({ run, previous, text: '', status: 'streaming' });
    if (run.request !== undefined) setLastRequest(run.request);
    // A request is for one run, which now holds it.
    setRequest('');
    setFollowUp('');
    try {
      for await (const piece of streamEnhance(slug, run, controller.signal)) {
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
  const goBack = (failed: Reply, previous: Reply) => {
    setReply(previous);
    setFollowUp(failed.run.request ?? '');
  };

  return (
    <>
      {configured ? (
        <textarea
          className="field enhance-request"
          aria-label="Request"
          placeholder="What should change this time? (optional)"
          rows={2}
          disabled={archived || reply !== null}
          value={request}
          onChange={(e) => setRequest(e.target.value)}
        />
      ) : null}
      <button
        type="button"
        className="drawer-action"
        disabled={unavailableReason !== undefined || reply !== null}
        title={unavailableReason}
        aria-describedby={unavailableReason ? 'enhance-hint' : undefined}
        onClick={() => void start({ request: request.trim() || undefined })}
      >
        Enhance
      </button>
      {configured && entry.frontmatter.type === 'note' && lastRequest !== undefined ? (
        <AddRequestToGuidance entry={entry} request={lastRequest} />
      ) : null}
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
          {reply.status === 'done' ? (
            <div className="enhance-refine">
              <textarea
                className="field enhance-request"
                aria-label="Follow-up request"
                placeholder="What should change in this preview?"
                rows={2}
                disabled={archived || apply.isPending}
                value={followUp}
                onChange={(e) => setFollowUp(e.target.value)}
              />
              <button
                type="button"
                className="drawer-action"
                disabled={archived || apply.isPending || unsavedGuidance || followUp.trim() === ''}
                onClick={() => void start({ request: followUp.trim(), draft: reply.text }, reply)}
              >
                Refine
              </button>
            </div>
          ) : null}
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
              <button
                type="button"
                className="drawer-action"
                disabled={unsavedGuidance}
                onClick={() => void start(reply.run, reply.previous)}
              >
                Retry
              </button>
            ) : null}
            {/* Asks nothing of the AI, so unsaved guidance does not stand in its way. */}
            {reply.status === 'error' && reply.previous ? (
              <button type="button" className="drawer-action" onClick={() => goBack(reply, reply.previous!)}>
                Back to previous preview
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
                onClick={() => void start(reply.run, reply.previous)}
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
