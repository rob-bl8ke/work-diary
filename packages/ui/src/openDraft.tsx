import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';

/** What the document being edited offers the context drawer beside it. */
export interface OpenDraft {
  /** The text in the editor, saved or not. */
  body: string;
  /** Links an image of the folder at the cursor. Absent while nothing can be written. */
  insertImage?: (name: string) => void;
}

const DraftContext = createContext<OpenDraft | undefined>(undefined);
// Apart, so that the document that publishes its draft is not rendered again for doing so.
const PublishContext = createContext<(draft: OpenDraft | undefined) => void>(() => {});

export function OpenDraftProvider({ children }: { children: ReactNode }) {
  const [draft, setDraft] = useState<OpenDraft>();
  return (
    <PublishContext.Provider value={setDraft}>
      <DraftContext.Provider value={draft}>{children}</DraftContext.Provider>
    </PublishContext.Provider>
  );
}

/** Offers the draft to the drawer for as long as there is one. */
export function usePublishDraft(body: string | undefined, insertImage: OpenDraft['insertImage']) {
  const publish = useContext(PublishContext);
  useEffect(() => {
    if (body === undefined) return;
    publish({ body, insertImage });
    return () => publish(undefined);
  }, [publish, body, insertImage]);
}

/** The open document's draft; undefined while it is only being read. */
export function useOpenDraft(): OpenDraft | undefined {
  return useContext(DraftContext);
}
