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
        <Link to="/settings">Settings</Link>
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
