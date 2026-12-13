import { useIsMutating, useMutation, useQueryClient } from '@tanstack/react-query';
import { assetLink, IMAGE_CONTENT_TYPES, IMAGE_RULE, nameInLink } from '@work-diary/shared';
import { useCallback, useEffect, useRef, useState } from 'react';
import { uploadImage } from './api';
import type { CursorMark, EditorHandle } from './BodyEditor';
import type { FileArrival } from './editorFiles';
import type { LargeImageQuestion } from './LargeImageDialog';
import { OPTIMIZE_OVER_BYTES, optimizeImage } from './optimizeImage';

/** Under which the entry's inserts run, for those that need to know one is under way. */
export const imageInsertKey = (slug: string) => ['insert-image', slug];

/** What can be chosen: what the API takes, which judges by content. */
export const IMAGE_TYPES = IMAGE_CONTENT_TYPES.join(',');

const OPENING = '![';

/** A file name as alt text, which a bracket or backslash must not cut short. */
const altText = (name: string) => name.replace(/[\\[\]]/g, '\\$&');

const imageAt = (name: string, destination: string) => `${OPENING}${altText(name)}](${destination})`;

/** What a document writes to show an image of its folder, whatever the file is called. */
export const imageMarkdown = (name: string) => imageAt(name, assetLink(nameInLink(name)));

/** What a browser calls a picture on the clipboard that is no file, such as a screenshot. */
const CLIPBOARD_NAME = 'image.png';

/** A pasted screenshot under the document's title, if it has one. Any other file as it is. */
function namedAfter(title: string, file: File): File {
  // A file name can hold none of these.
  const name = title.trim().replace(/[/\\\0]/g, '-');
  return file.name === CLIPBOARD_NAME && name ? new File([file], `${name}.png`, { type: file.type }) : file;
}

/**
 * Uploads images for the entry and links them at a mark: all of those that came together or
 * none, leaving the first one's alt text selected to be typed over. Each large one is first asked
 * about, and left out if the answer is to.
 */
export function useImageInsert(slug: string, title: string, editor: EditorHandle | null) {
  const queryClient = useQueryClient();
  const [problem, setProblem] = useState<string>();
  const mutationKey = imageInsertKey(slug);

  // Numbered, to tell one question from the next.
  const [question, setQuestion] = useState<LargeImageQuestion & { id: number }>();
  const questions = useRef(0);
  // Aborted when the editor goes: nothing could then take the images, nor answer about them.
  const editorGone = useRef(new AbortController());
  useEffect(() => {
    const current = new AbortController();
    editorGone.current = current;
    return () => current.abort();
  }, [editor]);

  /** The file to save for a large one, as answered; null for none of it. */
  const ask = async (file: File, signal: AbortSignal): Promise<File | null> => {
    const result = await optimizeImage(file);
    // Not an image, which the API is left to say.
    if (!result) return file;
    if (signal.aborted) return null;
    return new Promise((resolve) => {
      const onAnswer = (answer: File | null) => {
        signal.removeEventListener('abort', leave);
        setQuestion(undefined);
        resolve(answer);
      };
      const leave = () => onAnswer(null);
      signal.addEventListener('abort', leave);
      setQuestion({ id: ++questions.current, file, result, onAnswer });
    });
  };
  const upload = useMutation({
    mutationKey,
    // One lot at a time, in the order they came.
    scope: { id: `insert-image:${slug}` },
    mutationFn: async ({ files, signal }: { files: File[]; mark: CursorMark; signal: AbortSignal }) => {
      // All asked before any is saved.
      const chosen: File[] = [];
      for (const file of files) {
        const answer = file.size > OPTIMIZE_OVER_BYTES ? await ask(file, signal) : file;
        if (signal.aborted) return { text: '', alt: '' };
        if (answer) chosen.push(answer);
      }
      const links: string[] = [];
      for (const file of chosen) {
        const failed = `Could not insert ${file.name}.`;
        const saved = await uploadImage(slug, file).catch(() => {
          throw new Error(`${failed} Please try again.`);
        });
        if (!saved) throw new Error(`${failed} ${IMAGE_RULE}`);
        links.push(imageAt(file.name, assetLink(saved.name)));
      }
      return { text: links.join('\n\n'), alt: altText(chosen[0]?.name ?? '') };
    },
    // Not passed to `mutate`, which would be heard for the last lot only.
    onSuccess: ({ text, alt }, { mark }) => {
      if (text) mark.insert(text, { start: OPENING.length, end: OPENING.length + alt.length });
      // All cancelled: back to typing, as after an insertion.
      else editor?.focus();
    },
    onError: (error) => setProblem(error.message),
    // Even a lot that failed may have saved some.
    onSettled: () => queryClient.invalidateQueries({ queryKey: ['entry-images'] }),
  });
  const pending = useIsMutating({ mutationKey }) > 0;

  /** Files chosen or dropped, which keep their names. Without a mark, they go where the cursor is. */
  const insert = (files: File[], mark?: CursorMark) => {
    if (files.length === 0) return;
    // Marked now: typing may go on while the files are on their way.
    const at = mark ?? editor?.markCursor();
    if (!at) return;
    setProblem(undefined);
    upload.mutate({ files, mark: at, signal: editorGone.current.signal });
  };

  /** Links an image already in the folder at the cursor, its alt text selected. */
  const link = useCallback(
    (name: string) =>
      editor?.markCursor().insert(imageMarkdown(name), { start: OPENING.length, end: OPENING.length + altText(name).length }),
    [editor],
  );

  return {
    pending,
    link,
    problem,
    question,
    reset: () => setProblem(undefined),
    insert,
    /** Files pasted or dropped on the editor. Among pasted ones may be screenshots. */
    receive: (files: File[], mark: CursorMark, from: FileArrival['from']) =>
      insert(from === 'paste' ? files.map((file) => namedAfter(title, file)) : files, mark),
  };
}
