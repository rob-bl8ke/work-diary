import Editor, { loader, type OnMount } from '@monaco-editor/react';
import * as monaco from 'monaco-editor';
import editorWorker from 'monaco-editor/editor/editor.worker?worker';
import { useEffect, useRef } from 'react';
import { fetchLibrary } from './api';
import { linkSuggestions, openLinkAt } from './linkMenu';

// Bundle Monaco instead of fetching it from a CDN: the diary works offline.
self.MonacoEnvironment = { getWorker: () => new editorWorker() };
loader.config({ monaco });

export interface BodyEditorProps {
  /** The entry being edited, which its own link menu leaves out. */
  slug: string;
  value: string;
  onChange: (value: string) => void;
}

/** Typing `[[` in this editor opens a menu of documents to link to, filtered by title as typing goes on. */
function offerLinks(editor: Parameters<OnMount>[0], slug: string): monaco.IDisposable {
  return monaco.languages.registerCompletionItemProvider('markdown', {
    triggerCharacters: ['['],
    async provideCompletionItems(model, position) {
      // Providers are registered for the language, so other editors' models arrive here too.
      const open = model === editor.getModel() && openLinkAt(model.getLineContent(position.lineNumber), position.column);
      if (!open) return { suggestions: [] };
      const range = new monaco.Range(position.lineNumber, open.startColumn, position.lineNumber, open.endColumn);
      return {
        suggestions: linkSuggestions(await fetchLibrary(undefined), slug).map((suggestion, i) => ({
          label: { label: suggestion.title, description: suggestion.detail },
          kind: monaco.languages.CompletionItemKind.File,
          filterText: suggestion.filterText,
          insertText: suggestion.insertText,
          // Among equal matches, keeps the list's newest-first order.
          sortText: String(i).padStart(8, '0'),
          range,
        })),
      };
    },
  });
}

export default function BodyEditor({ slug, value, onChange }: BodyEditorProps) {
  const links = useRef<monaco.IDisposable>();
  useEffect(() => () => links.current?.dispose(), []);

  return (
    <Editor
      height="100%"
      language="markdown"
      value={value}
      onChange={(next) => onChange(next ?? '')}
      onMount={(editor) => {
        links.current = offerLinks(editor, slug);
      }}
      options={{ wordWrap: 'on', fontSize: 16, lineHeight: 26, padding: { top: 12 }, lineNumbers: 'off', folding: false, minimap: { enabled: false }, scrollBeyondLastLine: false, fixedOverflowWidgets: true }}
    />
  );
}
