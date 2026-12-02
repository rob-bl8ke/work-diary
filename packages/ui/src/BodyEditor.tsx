import Editor, { loader } from '@monaco-editor/react';
import * as monaco from 'monaco-editor';
import editorWorker from 'monaco-editor/editor/editor.worker?worker';

// Bundle Monaco instead of fetching it from a CDN: the diary works offline.
self.MonacoEnvironment = { getWorker: () => new editorWorker() };
loader.config({ monaco });

export interface BodyEditorProps {
  value: string;
  onChange: (value: string) => void;
}

export default function BodyEditor({ value, onChange }: BodyEditorProps) {
  return (
    <Editor
      height="100%"
      language="markdown"
      value={value}
      onChange={(next) => onChange(next ?? '')}
      options={{ wordWrap: 'on', fontSize: 16, lineHeight: 26, padding: { top: 12 }, lineNumbers: 'off', folding: false, minimap: { enabled: false }, scrollBeyondLastLine: false }}
    />
  );
}
