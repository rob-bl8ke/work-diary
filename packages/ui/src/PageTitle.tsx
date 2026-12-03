import type { ReactNode } from 'react';

interface PageTitleProps {
  title: string;
  details?: string[];
  /** Given while the title is being edited: it becomes a text box that looks like the title. */
  onChange?: (title: string) => void;
  /** Anything else that belongs to the header, below the details. */
  children?: ReactNode;
}

/** The one title treatment of every page, so it never reads as a heading of the body below it. */
export function PageTitle({ title, details = [], onChange, children }: PageTitleProps) {
  // Joining only what is there leaves no separator beside a missing detail.
  const line = details.filter(Boolean).join(' · ');
  return (
    <header className="page-header">
      {onChange ? (
        // A textarea, so a long title wraps as the heading does; the title itself stays one line.
        <div className="page-title page-title-field" data-title={title}>
          <textarea
            aria-label="Title"
            placeholder="Title"
            rows={1}
            value={title}
            onChange={(e) => onChange(e.target.value.replace(/[\r\n]+/g, ' '))}
            onKeyDown={(e) => e.key === 'Enter' && e.preventDefault()}
          />
        </div>
      ) : (
        <h1 className="page-title">{title}</h1>
      )}
      {line ? <p className="page-details">{line}</p> : null}
      {children}
    </header>
  );
}
