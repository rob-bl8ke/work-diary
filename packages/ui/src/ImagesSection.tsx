import { useIsMutating, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { pathsBefore, referenceTexts, type FolderImageDto } from '@work-diary/shared';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { deleteImage, fetchImages, imageUrl, revealImage } from './api';
import { rereadRefused, writeScope } from './entryWrites';
import { useOpenDraft } from './openDraft';
import { OPTIMIZE_OVER_BYTES, sizeOf } from './optimizeImage';
import { imageInsertKey, imageMarkdown } from './useImageInsert';

/** The images of the entry's folder: those in the document, and those nothing uses. */
export function ImagesSection({ slug, archived }: { slug: string; archived: boolean }) {
  const queryClient = useQueryClient();
  // Always stale: files are also added outside the app.
  const images = useQuery({ queryKey: ['entry-images', slug], queryFn: () => fetchImages(slug), staleTime: 0 });
  const draft = useOpenDraft();
  const draftTexts = useMemo(() => referenceTexts(draft?.body ?? ''), [draft?.body]);
  const inDraft = (name: string) => draftTexts.some((text) => !pathsBefore(text, name).next().done);
  // One just saved is in the folder before it is in the draft.
  const inserting = useIsMutating({ mutationKey: imageInsertKey(slug) }) > 0;

  const inDocument = images.data?.filter((image) => image.inDocument || inDraft(image.name)) ?? [];
  const unused = images.data?.filter((image) => !image.used && !inDocument.includes(image)) ?? [];

  const [copied, setCopied] = useState<{ name: string; done: boolean }>();
  useEffect(() => {
    if (!copied?.done) return;
    const timer = setTimeout(() => setCopied(undefined), 2000);
    return () => clearTimeout(timer);
  }, [copied]);
  const copy = async (name: string) => {
    try {
      await navigator.clipboard.writeText(imageMarkdown(name));
      setCopied({ name, done: true });
    } catch {
      setCopied({ name, done: false });
    }
  };

  const reveal = useMutation({ mutationFn: (name: string) => revealImage(slug, name) });

  const heading = useRef<HTMLHeadingElement>(null);
  const trigger = useRef<HTMLButtonElement | null>(null);
  const [asked, setAsked] = useState<string>();
  const remove = useMutation({
    // Not while a save is under way, which may link the image.
    scope: writeScope(slug),
    mutationFn: (name: string) => deleteImage(slug, name),
    onSuccess: async (gone) => {
      if (!gone) rereadRefused(queryClient, slug);
      await queryClient.invalidateQueries({ queryKey: ['entry-images'] });
      setAsked(undefined);
      // The row, and the button that asked, may be gone.
      heading.current?.focus();
    },
  });
  const cancel = () => {
    setAsked(undefined);
    remove.reset();
    trigger.current?.focus();
  };

  const row = (image: FolderImageDto, deletable: boolean) => (
    <li key={image.name} className="drawer-image">
      <img src={imageUrl(slug, image.name)} alt="" loading="lazy" />
      <div className="drawer-item-text">
        <span>{image.name}</span>
        {image.size > OPTIMIZE_OVER_BYTES ? (
          <span className="drawer-large">{`${sizeOf(image.size)}, large`}</span>
        ) : (
          <span className="drawer-date">{sizeOf(image.size)}</span>
        )}
      </div>
      <div className="drawer-image-actions">
        {draft?.insertImage ? (
          <button
            type="button"
            className="drawer-action"
            aria-label={`Insert ${image.name}`}
            onClick={() => draft.insertImage?.(image.name)}
          >
            Insert
          </button>
        ) : null}
        <button
          type="button"
          className="drawer-action"
          aria-label={`Copy link to ${image.name}`}
          onClick={() => void copy(image.name)}
        >
          Copy link
        </button>
        <button
          type="button"
          className="drawer-action"
          aria-label={`Show ${image.name} in folder`}
          disabled={reveal.isPending}
          onClick={() => reveal.mutate(image.name)}
        >
          Show in folder
        </button>
        <button
          type="button"
          className="drawer-action"
          aria-label={`Delete ${image.name}`}
          disabled={!deletable || archived || inserting || remove.isPending}
          onClick={(e) => {
            trigger.current = e.currentTarget;
            remove.reset();
            setAsked(image.name);
          }}
        >
          Delete
        </button>
      </div>
    </li>
  );

  return (
    <section aria-labelledby="drawer-images">
      <h3 id="drawer-images" ref={heading} tabIndex={-1}>
        Images
      </h3>
      {images.isError ? <p role="alert">Could not load images.</p> : null}
      {images.data && inDocument.length + unused.length === 0 ? <p className="drawer-empty">No images.</p> : null}
      {inDocument.length > 0 ? (
        <>
          <h4 id="drawer-images-in">In this document</h4>
          {/* The document refers to these, so none can be deleted. */}
          <ul className="drawer-list" aria-labelledby="drawer-images-in">
            {inDocument.map((image) => row(image, false))}
          </ul>
        </>
      ) : null}
      {unused.length > 0 ? (
        <>
          <h4 id="drawer-images-unused">Unused in this folder</h4>
          <ul className="drawer-list" aria-labelledby="drawer-images-unused">
            {unused.map((image) => row(image, true))}
          </ul>
        </>
      ) : null}
      {copied?.done ? <p role="status">Link copied.</p> : null}
      {copied && !copied.done ? (
        <p role="alert">{`Could not copy the link. It is ${imageMarkdown(copied.name)}`}</p>
      ) : null}
      {reveal.isError ? <p role="alert">Could not open the file manager.</p> : null}
      {remove.data === false ? (
        <p role="alert">{`Could not delete ${remove.variables}: ${
          archived ? 'this document is archived' : 'a document now refers to it'
        }.`}</p>
      ) : null}
      {asked !== undefined ? (
        <DeleteImageDialog
          name={asked}
          busy={remove.isPending}
          failed={remove.isError}
          onCancel={cancel}
          onConfirm={() => remove.mutate(asked)}
        />
      ) : null}
    </section>
  );
}

function DeleteImageDialog({
  name,
  busy,
  failed,
  onCancel,
  onConfirm,
}: {
  name: string;
  busy: boolean;
  failed: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const titleId = useId();
  const messageId = useId();
  const dismiss = useRef<HTMLButtonElement>(null);
  useEffect(() => dismiss.current?.focus(), []);
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || busy) return;
      e.preventDefault();
      onCancel();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [busy, onCancel]);

  // On the body, so that no panel it is opened from can lay anything over it.
  return createPortal(
    <div className="modal-backdrop">
      <div className="modal" role="alertdialog" aria-modal="true" aria-labelledby={titleId} aria-describedby={messageId}>
        <h2 id={titleId}>Delete image</h2>
        <p id={messageId}>{`Permanently delete “${name}”. This cannot be undone.`}</p>
        {failed ? <p role="alert">Could not delete this image.</p> : null}
        <div className="capture-actions">
          <button ref={dismiss} type="button" disabled={busy} onClick={onCancel}>
            Cancel
          </button>
          <button type="button" data-danger disabled={busy} onClick={onConfirm}>
            Delete
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
