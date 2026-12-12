import { useCallback, useEffect, useRef, useState } from 'react';
import { CopyButton } from './CopyButton';

/** Turns a diagram's source into a standalone SVG document; rejects with the reason it cannot. */
export type DrawDiagram = (source: string) => Promise<string>;

/**
 * What came of drawing: the picture, why there is none, or the server elsewhere that the reader has
 * to agree to first. `sentTo` names such a server once the source has gone to it.
 */
export type Drawn =
  | { svg: string; sentTo?: string }
  | { error: string; sentTo?: string }
  | { askToSendTo: string; because?: string };

/** As `DrawDiagram`, with `consent` naming the server elsewhere that the reader has just agreed to. */
export type DrawWithConsent = (source: string, consent?: string) => Promise<Drawn>;

/**
 * A diagram written as a fenced code block: the picture, a switch to its source, and copying either
 * way. A diagram that cannot be drawn shows why, above its source.
 *
 * The picture is only ever shown as an image, in which an SVG can neither run script nor load anything.
 *
 * Consent is passed to the one drawing it was given for and is not kept, so another diagram, a
 * changed source or another visit to the page asks again.
 */
export function DiagramBlock({ kind, source, draw }: { kind: string; source: string; draw: DrawWithConsent }) {
  const [drawing, setDrawing] = useState<Drawn>();
  const [showSource, setShowSource] = useState(false);
  const box = useRef<HTMLDivElement>(null);

  // Counts the drawings asked for: a slow one of an earlier source must not replace the current one.
  const latest = useRef(0);
  const start = useCallback(
    (consent?: string) => {
      const turn = ++latest.current;
      setDrawing(undefined);
      const show = (drawn: Drawn) => {
        if (turn === latest.current) setDrawing(drawn);
      };
      draw(source, consent).then(show, (error: unknown) => show({ error: reason(error) }));
    },
    [source, draw],
  );

  useEffect(() => {
    start();
    return () => {
      latest.current += 1;
    };
  }, [start]);

  const failed = drawing !== undefined && 'error' in drawing;
  const asking = drawing !== undefined && 'askToSendTo' in drawing;
  const sentTo = drawing && 'sentTo' in drawing ? drawing.sentTo : undefined;
  const sourceShown = showSource || failed || asking;
  const name = `${kind} diagram`;

  return (
    <div ref={box} className="code-block diagram" tabIndex={-1}>
      <div className="code-block-controls">
        <span className="code-language">{kind.toLowerCase()}</span>
        {failed || asking ? null : (
          <button type="button" className="diagram-toggle" onClick={() => setShowSource(!showSource)}>
            {showSource ? 'Show diagram' : 'Show source'}
          </button>
        )}
        <CopyButton label="Copy source" text={() => source} />
      </div>
      {failed ? (
        <div className="diagram-error" role="alert">
          <p>This diagram could not be drawn.</p>
          <p className="diagram-reason">{drawing.error}</p>
        </div>
      ) : null}
      {asking ? (
        <div className="diagram-consent">
          {drawing.because ? <p>{drawing.because}</p> : null}
          <p>
            To draw this diagram, its full source will be sent to <strong>{drawing.askToSendTo}</strong>.
          </p>
          {/* Never focused for the reader: sending takes a deliberate action. */}
          <button
            type="button"
            className="diagram-send"
            onClick={() => {
              // The button goes, and focus must not fall back to the top of the page with it.
              box.current?.focus();
              start(drawing.askToSendTo);
            }}
          >
            Send and draw diagram
          </button>
        </div>
      ) : null}
      {sentTo ? (
        <p className="diagram-remote">
          {failed ? 'The source was sent to' : 'Rendered remotely by'} {sentTo}
        </p>
      ) : null}
      {sourceShown ? (
        <pre>
          <code>{source}</code>
        </pre>
      ) : drawing && 'svg' in drawing ? (
        // A wide diagram scrolls inside this box; focusable so the keyboard can scroll it too.
        <div className="diagram-scroll" role="group" aria-label={name} tabIndex={0}>
          <img
            src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(drawing.svg)}`}
            alt={name}
            onError={() => setDrawing({ error: 'The browser could not display it.', sentTo })}
          />
        </div>
      ) : (
        <p className="diagram-pending">Drawing diagram…</p>
      )}
    </div>
  );
}

/** The message of whatever was thrown, which may come from a frame, where `instanceof Error` fails. */
function reason(error: unknown): string {
  if (typeof error === 'object' && error !== null && 'message' in error) return String(error.message);
  return String(error);
}
