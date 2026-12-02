import { Link } from '@tanstack/react-router';
import type { ReactNode } from 'react';

interface ShellProps {
  children: ReactNode;
  /** Right-hand contextual drawer. Absent by default: it takes no space until something opens it. */
  drawer?: ReactNode;
}

/** Navigation | main work area | optional context drawer (uix.md §10). */
export function Shell({ children, drawer }: ShellProps) {
  return (
    <div className="shell" data-drawer={drawer ? 'open' : 'closed'}>
      <nav className="shell-nav" aria-label="Navigation">
        <Link to="/" className="shell-brand">
          Work Diary
        </Link>
      </nav>
      <main className="shell-main">{children}</main>
      {drawer ? (
        <aside className="shell-drawer" aria-label="Context drawer">
          {drawer}
        </aside>
      ) : null}
    </div>
  );
}
