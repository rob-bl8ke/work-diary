import { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { OPTIMIZE_OVER_BYTES, type Optimized } from './optimizeImage';

const sizeOf = (bytes: number) =>
  bytes < 1024 * 1024 ? `${Math.ceil(bytes / 1024)} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`;

/** A URL the file can be shown from, for as long as this is on the page. */
function useObjectUrl(file: File): string | undefined {
  const [url, setUrl] = useState<string>();
  useEffect(() => {
    const made = URL.createObjectURL(file);
    setUrl(made);
    return () => URL.revokeObjectURL(made);
  }, [file]);
  return url;
}

/** What is asked about a large image, and how to answer: with the file to save, or null for none. */
export interface LargeImageQuestion {
  file: File;
  result: Optimized;
  onAnswer: (file: File | null) => void;
}

/** Asks what to save of a large image: the smaller copy, where there is one, the original or neither. */
export function LargeImageDialog({ file, result, onAnswer }: LargeImageQuestion) {
  const titleId = useId();
  const messageId = useId();
  const optimized = 'optimized' in result ? result.optimized : undefined;
  const preview = useObjectUrl(optimized ?? file);

  // On the choice made for someone who only presses Enter.
  const usual = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    usual.current?.focus();
    return () => before?.focus();
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      onAnswer(null);
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [onAnswer]);

  // On the body, so that no panel it is opened from can lay anything over it.
  return createPortal(
    <div className="modal-backdrop">
      <div className="modal" role="alertdialog" aria-modal="true" aria-labelledby={titleId} aria-describedby={messageId}>
        <h2 id={titleId}>{`${file.name} is large`}</h2>
        <div id={messageId}>
          <p>{`Original: ${sizeOf(file.size)}`}</p>
          {optimized ? <p>{`Optimized: ${sizeOf(optimized.size)}`}</p> : null}
          {optimized && optimized.size > OPTIMIZE_OVER_BYTES ? (
            <p>{`The optimized copy is still over ${sizeOf(OPTIMIZE_OVER_BYTES)}.`}</p>
          ) : null}
          {'why' in result ? <p>{result.why}</p> : null}
        </div>
        {preview ? (
          <img
            className="large-image-preview"
            src={preview}
            alt={optimized ? 'Preview of the optimized copy' : 'Preview of the original'}
          />
        ) : null}
        <div className="capture-actions">
          <button type="button" onClick={() => onAnswer(null)}>
            Cancel
          </button>
          <button ref={optimized ? undefined : usual} type="button" onClick={() => onAnswer(file)}>
            Keep original
          </button>
          {optimized ? (
            <button ref={usual} type="button" data-primary onClick={() => onAnswer(optimized)}>
              Use optimized
            </button>
          ) : null}
        </div>
      </div>
    </div>,
    document.body,
  );
}
