/** The one title treatment of every page, so it never reads as a heading of the body below it. */
export function PageTitle({ title, details = [] }: { title: string; details?: string[] }) {
  // Joining only what is there leaves no separator beside a missing detail.
  const line = details.filter(Boolean).join(' · ');
  return (
    <header className="page-header">
      <h1 className="page-title">{title}</h1>
      {line ? <p className="page-details">{line}</p> : null}
    </header>
  );
}
