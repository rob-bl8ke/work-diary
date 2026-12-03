import { useEffect, useState } from 'react';
import { PageTitle } from './PageTitle';
import {
  DEFAULT_QUICK_CAPTURE,
  formatShortcut,
  setQuickCaptureShortcut,
  shortcutFromEvent,
  useQuickCaptureShortcut,
  validateShortcut,
} from './shortcuts';

export function Settings() {
  const shortcut = useQuickCaptureShortcut();
  const [recording, setRecording] = useState(false);
  const [problem, setProblem] = useState<string>();

  useEffect(() => {
    if (!recording) return;
    const onKeyDown = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.key === 'Escape') return setRecording(false);
      const next = shortcutFromEvent(e);
      if (!next) return;
      const why = validateShortcut(next);
      setProblem(why);
      if (!why) {
        setQuickCaptureShortcut(next);
        setRecording(false);
      }
    };
    document.addEventListener('keydown', onKeyDown, true);
    return () => document.removeEventListener('keydown', onKeyDown, true);
  }, [recording]);

  return (
    <section className="zone" aria-label="Settings">
      <PageTitle title="Settings" />
      <p>
        Quick capture shortcut: <kbd>{formatShortcut(shortcut)}</kbd>
      </p>
      <button
        type="button"
        onClick={() => {
          setProblem(undefined);
          setRecording(true);
        }}
      >
        {recording ? 'Press the new shortcut…' : 'Change shortcut'}
      </button>
      <button type="button" onClick={() => setQuickCaptureShortcut(DEFAULT_QUICK_CAPTURE)}>
        Reset to default
      </button>
      {problem ? <p role="alert">{problem}</p> : null}
    </section>
  );
}
