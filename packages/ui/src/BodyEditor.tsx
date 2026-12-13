import Editor, { loader, type OnMount } from '@monaco-editor/react';
import { TRANSFORM_NAMES, type Delimiters } from '@work-diary/shared';
import * as monaco from 'monaco-editor';
import editorWorker from 'monaco-editor/editor/editor.worker?worker';
import { useEffect, useRef, useState } from 'react';
import { fetchEntries } from './api';
import { catchFiles, type FileArrival } from './editorFiles';
import { linkSuggestions, openLinkAt } from './linkMenu';
import { placeImages } from './placeImages';
import { placeholderSpans, transformNameAt, type Span } from './templateHelp';

// Bundle Monaco instead of fetching it from a CDN: the diary works offline.
self.MonacoEnvironment = { getWorker: () => new editorWorker() };
loader.config({ monaco });

export interface BodyEditorProps {
  /** The entry being edited, which its own link menu leaves out. */
  slug: string;
  value: string;
  onChange: (value: string) => void;
  /** The pair in force in a template. Absent for any other type, which gets no help with placeholders. */
  delimiters?: Delimiters;
  /** Shows the text without letting it be changed. */
  readOnly?: boolean;
  /** Given the editor once it can be written into, and null when it goes. */
  onReady?: (editor: EditorHandle | null) => void;
  /** Given the files pasted or dropped on the editor, with a mark where they go. Not while read-only. */
  onFiles?: (files: File[], mark: CursorMark, from: FileArrival['from']) => void;
}

/** What can be done to the editor from outside it. */
export interface EditorHandle {
  /** Remembers where the cursor is, however the text changes after. */
  markCursor: () => CursorMark;
  focus: () => void;
}

export interface CursorMark {
  /**
   * Writes the image links of `text` at the mark, clear of any already there, and selects `select`,
   * offsets into it. Does nothing once the editor has gone.
   */
  insert: (text: string, select: { start: number; end: number }) => void;
}

type CodeEditor = Parameters<OnMount>[0];

/** Typing `[[` in this editor opens a menu of documents to link to, filtered by title as typing goes on. */
function offerLinks(editor: CodeEditor, slug: string): monaco.IDisposable {
  return monaco.languages.registerCompletionItemProvider('markdown', {
    triggerCharacters: ['['],
    async provideCompletionItems(model, position) {
      // Providers are registered for the language, so other editors' models arrive here too.
      const open = model === editor.getModel() && openLinkAt(model.getLineContent(position.lineNumber), position.column);
      if (!open) return { suggestions: [] };
      const range = new monaco.Range(position.lineNumber, open.startColumn, position.lineNumber, open.endColumn);
      return {
        suggestions: linkSuggestions(await fetchEntries(), slug).map((suggestion, i) => ({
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

const cursorOf = (editor: CodeEditor) => editor.getSelection()!.getEndPosition();

const rangeOf = (model: monaco.editor.ITextModel, { start, end }: Span) =>
  monaco.Range.fromPositions(model.getPositionAt(start), model.getPositionAt(end));

/** Typing `|` inside a placeholder of this editor opens a menu of the transforms. */
function offerTransforms(editor: CodeEditor, delimiters: Delimiters): monaco.IDisposable {
  return monaco.languages.registerCompletionItemProvider('markdown', {
    // The space too: one is usually typed after the pipe, which shuts the menu.
    triggerCharacters: ['|', ' '],
    provideCompletionItems(model, position) {
      const span = model === editor.getModel() && transformNameAt(model.getValue(), model.getOffsetAt(position), delimiters);
      if (!span) return { suggestions: [] };
      const range = rangeOf(model, span);
      return {
        suggestions: TRANSFORM_NAMES.map((transform, i) => ({
          label: transform,
          kind: monaco.languages.CompletionItemKind.Function,
          insertText: transform,
          // Keeps those alike together.
          sortText: String(i).padStart(2, '0'),
          range,
        })),
      };
    },
  });
}

/** Marks the placeholders of the editor's text. */
function highlightPlaceholders(editor: CodeEditor, delimiters: Delimiters): monaco.editor.IEditorDecorationsCollection {
  const model = editor.getModel()!;
  return editor.createDecorationsCollection(
    placeholderSpans(model.getValue(), delimiters).map((span) => ({
      range: rangeOf(model, span),
      options: {
        inlineClassName: 'template-placeholder',
        stickiness: monaco.editor.TrackedRangeStickiness.NeverGrowsWhenTypingAtEdges,
      },
    })),
  );
}

function markAt(editor: CodeEditor, position: monaco.IPosition): CursorMark {
  const marks = editor.createDecorationsCollection([
    {
      range: monaco.Range.fromPositions(position),
      // The range takes in what is typed at the mark, so its start stays put.
      options: { stickiness: monaco.editor.TrackedRangeStickiness.AlwaysGrowsWhenTypingAtEdges },
    },
  ]);
  return {
    insert(text, select) {
      const model = editor.getModel();
      const marked = model && marks.getRange(0);
      if (!model || !marked) return;
      marks.clear();
      const placed = placeImages(model.getValue(), model.getOffsetAt(marked.getStartPosition()), text, model.getEOL());
      const range = monaco.Range.fromPositions(model.getPositionAt(placed.offset));
      editor.pushUndoStop();
      editor.executeEdits('insert', [{ range, text: placed.text, forceMoveMarkers: true }]);
      editor.pushUndoStop();
      const from = placed.offset + placed.lead;
      const selection = rangeOf(model, { start: from + select.start, end: from + select.end });
      editor.setSelection(selection);
      editor.revealRangeInCenterIfOutsideViewport(selection);
      editor.focus();
    },
  };
}

export default function BodyEditor({ slug, value, onChange, delimiters, readOnly = false, onReady, onFiles }: BodyEditorProps) {
  const [editor, setEditor] = useState<CodeEditor>();
  const links = useRef<monaco.IDisposable>();
  useEffect(() => () => links.current?.dispose(), []);

  useEffect(() => {
    if (!editor) return;
    onReady?.({ markCursor: () => markAt(editor, cursorOf(editor)), focus: () => editor.focus() });
    return () => onReady?.(null);
  }, [editor, onReady]);

  useEffect(() => {
    const node = editor?.getDomNode();
    if (!editor || !node) return;
    // Taken even while read-only: else a dropped file would be opened in place of the app.
    return catchFiles(node, (files, arrival) => {
      if (readOnly) return;
      const dropped = arrival.from === 'drop' ? editor.getTargetAtClientPoint(arrival.x, arrival.y)?.position : null;
      onFiles?.(files, markAt(editor, dropped ?? cursorOf(editor)), arrival.from);
    });
  }, [editor, readOnly, onFiles]);

  const { prefix, suffix } = delimiters ?? {};
  useEffect(() => {
    if (!editor || !prefix || !suffix) return;
    const transforms = offerTransforms(editor, { prefix, suffix });
    return () => transforms.dispose();
  }, [editor, prefix, suffix]);
  useEffect(() => {
    if (!editor || !prefix || !suffix) return;
    const highlights = highlightPlaceholders(editor, { prefix, suffix });
    return () => highlights.clear();
  }, [editor, value, prefix, suffix]);

  return (
    <Editor
      height="100%"
      language="markdown"
      value={value}
      onChange={(next) => onChange(next ?? '')}
      onMount={(mounted) => {
        links.current = offerLinks(mounted, slug);
        setEditor(mounted);
      }}
      options={{ readOnly, wordWrap: 'on', fontSize: 16, lineHeight: 26, padding: { top: 12 }, lineNumbers: 'off', folding: false, minimap: { enabled: false }, scrollBeyondLastLine: false, fixedOverflowWidgets: true }}
    />
  );
}
