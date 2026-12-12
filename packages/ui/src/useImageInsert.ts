import { useMutation } from '@tanstack/react-query';
import { assetLink, IMAGE_CONTENT_TYPES, IMAGE_RULE } from '@work-diary/shared';
import { uploadImage } from './api';
import type { EditorHandle } from './BodyEditor';

/** What can be chosen: what the API takes, which judges by content. */
export const IMAGE_TYPES = IMAGE_CONTENT_TYPES.join(',');

const OPENING = '![';

/** The file name as alt text, which a bracket or backslash must not cut short. */
const altText = (file: File) => file.name.replace(/[\\[\]]/g, '\\$&');

/**
 * Uploads images for the entry and links them where the cursor was when they were chosen, all of
 * them or none, leaving the first one's alt text selected to be typed over.
 */
export function useImageInsert(slug: string, editor: EditorHandle | null) {
  const upload = useMutation({
    mutationFn: async (files: File[]) => {
      const links: string[] = [];
      for (const file of files) {
        const failed = `Could not insert ${file.name}.`;
        const saved = await uploadImage(slug, file).catch(() => {
          throw new Error(`${failed} Please try again.`);
        });
        if (!saved) throw new Error(`${failed} ${IMAGE_RULE}`);
        links.push(`${OPENING}${altText(file)}](${assetLink(saved.name)})`);
      }
      return links.join('\n\n');
    },
  });

  return {
    pending: upload.isPending,
    problem: upload.error?.message,
    reset: upload.reset,
    insert: (files: File[]) => {
      const first = files[0];
      if (!first || !editor) return;
      // Marked now: typing may go on while the files are on their way.
      const mark = editor.markCursor();
      const select = { start: OPENING.length, end: OPENING.length + altText(first).length };
      upload.mutate(files, { onSuccess: (text) => mark.insert(text, select) });
    },
  };
}
