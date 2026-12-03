import { Link } from '@tanstack/react-router';
import { useEffect, useState, type ReactNode } from 'react';
import { QuickCapture } from './QuickCapture';

interface ShellProps {
  children: ReactNode;
  /** Right-hand contextual drawer. Absent by default: it takes no space until something opens it. */
  drawer?: ReactNode;
}

/** Navigation | main work area | optional context drawer (uix.md §10). */
export function Shell({ children, drawer }: ShellProps) {
  // Only matters on narrow screens, where the navigation is an overlay (uix.md §49).
  const [navOpen, setNavOpen] = useState(false);

  useEffect(() => {
    if (!navOpen) return;
    const onKeyDown = (e: KeyboardEvent) => e.key === 'Escape' && setNavOpen(false);
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [navOpen]);

  return (
    <div className="shell" data-drawer={drawer ? 'open' : 'closed'} data-nav={navOpen ? 'open' : 'closed'}>
      <button
        type="button"
        className="shell-nav-toggle"
        aria-label="Open navigation"
        aria-expanded={navOpen}
        aria-controls="shell-nav"
        onClick={() => setNavOpen((open) => !open)}
      >
        ☰
      </button>
      <nav id="shell-nav" className="shell-nav" aria-label="Navigation" onClick={() => setNavOpen(false)}>
        <Link to="/" className="shell-brand">
          Work Diary
        </Link>
        {/* Keeps the search params, so leaving a document returns to the same view of the library. */}
        <Link to="/" search={(filters) => filters} activeOptions={{ exact: true }} className="shell-nav-link">
          <BooksIcon />
          Library
        </Link>
        <Link to="/settings" className="shell-nav-link">
          <GearIcon />
          Settings
        </Link>
      </nav>
      <main className="shell-main">{children}</main>
      {drawer ? (
        <aside className="shell-drawer" aria-label="Context drawer">
          {drawer}
        </aside>
      ) : null}
      <QuickCapture />
      <footer className="shell-footer">Work Diary</footer>
    </div>
  );
}

/** Two upright books and a leaning one, standing on a shelf. */
function BooksIcon() {
  return (
    <svg className="shell-nav-icon" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M2 21h20" />
      <rect x="4" y="4" width="4" height="17" rx="1" />
      <rect x="8" y="7" width="4" height="14" rx="1" />
      <path d="m14 8 3.5-1 3.5 13.5-3.5.5z" />
    </svg>
  );
}

function GearIcon() {
  return (
    <svg className="shell-nav-icon" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="12" cy="12" r="3" />
      <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h0a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51h0a1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v0a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
    </svg>
  );
}
