import { useEffect, useState } from 'react';
import { CopyButton } from './CopyButton';

/** Turns a diagram's source into a standalone SVG document; rejects with the reason it cannot. */
export type DrawDiagram = (source: string) => Promise<string>;

type Drawing = { image: string } | { error: string };

/**
 * A diagram written as a fenced code block: the picture, a switch to its source, and copying either
 * way. A diagram that cannot be drawn shows why, above its source.
 *
 * The picture is only ever shown as an image, in which an SVG can neither run script nor load anything.
 */
export function DiagramBlock({ kind, source, draw }: { kind: string; source: string; draw: DrawDiagram }) {
  const [drawing, setDrawing] = useState<Drawing>();
  const [showSource, setShowSource] = useState(false);

  useEffect(() => {
    // A slow drawing of an earlier source must not replace the current one.
    let current = true;
    setDrawing(undefined);
    draw(source).then(
      (svg) => {
        if (current) setDrawing({ image: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}` });
      },
      (error: unknown) => {
        if (current) setDrawing({ error: reason(error) });
      },
    );
    return () => {
      current = false;
    };
  }, [source, draw]);

  const failed = drawing !== undefined && 'error' in drawing;
  const sourceShown = showSource || failed;
  const name = `${kind} diagram`;

  return (
    <div className="code-block diagram">
      <div className="code-block-controls">
        <span className="code-language">{kind.toLowerCase()}</span>
        {failed ? null : (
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
      {sourceShown ? (
        <pre>
          <code>{source}</code>
        </pre>
      ) : drawing && 'image' in drawing ? (
        // A wide diagram scrolls inside this box; focusable so the keyboard can scroll it too.
        <div className="diagram-scroll" role="group" aria-label={name} tabIndex={0}>
          <img src={drawing.image} alt={name} onError={() => setDrawing({ error: 'The browser could not display it.' })} />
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
