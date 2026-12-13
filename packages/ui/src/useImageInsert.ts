import { useIsMutating, useMutation } from '@tanstack/react-query';
import { assetLink, IMAGE_CONTENT_TYPES, IMAGE_RULE } from '@work-diary/shared';
import { useState } from 'react';
import { uploadImage } from './api';
import type { CursorMark, EditorHandle } from './BodyEditor';
import type { FileArrival } from './editorFiles';

/** What can be chosen: what the API takes, which judges by content. */
export const IMAGE_TYPES = IMAGE_CONTENT_TYPES.join(',');

const OPENING = '![';

/** The file name as alt text, which a bracket or backslash must not cut short. */
const altText = (file: File) => file.name.replace(/[\\[\]]/g, '\\$&');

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
 * none, leaving the first one's alt text selected to be typed over.
 */
export function useImageInsert(slug: string, title: string, editor: EditorHandle | null) {
  const [problem, setProblem] = useState<string>();
  const mutationKey = ['insert-image', slug];
  const upload = useMutation({
    mutationKey,
    // One lot at a time, in the order they came.
    scope: { id: `insert-image:${slug}` },
    mutationFn: async ({ files }: { files: File[]; mark: CursorMark }) => {
      const links: string[] = [];
      for (const file of files) {
        const failed = `Could not insert ${file.name}.`;
        const saved = await uploadImage(slug, file).catch(() => {
          throw new Error(`${failed} Please try again.`);
        });
        if (!saved) throw new Error(`${failed} ${IMAGE_RULE}`);
        links.push(`${OPENING}${altText(file)}](${assetLink(saved.name)})`);
      }
      return { text: links.join('\n\n'), alt: files.map(altText)[0] ?? '' };
    },
    // Not passed to `mutate`, which would be heard for the last lot only.
    onSuccess: ({ text, alt }, { mark }) => mark.insert(text, { start: OPENING.length, end: OPENING.length + alt.length }),
    onError: (error) => setProblem(error.message),
  });
  const pending = useIsMutating({ mutationKey }) > 0;

  /** Files chosen or dropped, which keep their names. Without a mark, they go where the cursor is. */
  const insert = (files: File[], mark?: CursorMark) => {
    if (files.length === 0) return;
    // Marked now: typing may go on while the files are on their way.
    const at = mark ?? editor?.markCursor();
    if (!at) return;
    setProblem(undefined);
    upload.mutate({ files, mark: at });
  };

  return {
    pending,
    problem,
    reset: () => setProblem(undefined),
    insert,
    /** Files pasted or dropped on the editor. Among pasted ones may be screenshots. */
    receive: (files: File[], mark: CursorMark, from: FileArrival['from']) =>
      insert(from === 'paste' ? files.map((file) => namedAfter(title, file)) : files, mark),
  };
}
