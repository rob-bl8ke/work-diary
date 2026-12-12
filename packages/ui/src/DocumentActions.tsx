import { useId, useRef, type RefObject } from 'react';
import { useDropdown } from './useDropdown';

export interface DocumentAction {
  label: string;
  disabled?: boolean;
  run: () => void;
}

/** The document's ⋯ menu: what can be done to the entry besides reading and editing it. */
export function DocumentActions({
  actions,
  triggerRef,
  onOpen,
}: {
  actions: DocumentAction[];
  triggerRef: RefObject<HTMLButtonElement>;
  /** For what an action will need, so that it is at hand when chosen. */
  onOpen?: () => void;
}) {
  const menuId = useId();
  const root = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useDropdown(root, triggerRef);

  return (
    <div ref={root} className="document-actions">
      <button
        ref={triggerRef}
        type="button"
        aria-label="More actions"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        onClick={() => {
          if (!open) onOpen?.();
          setOpen(!open);
        }}
      >
        ⋯
      </button>
      {open ? (
        <div id={menuId} role="group" aria-label="Actions" className="filter-popup filter-options">
          {actions.map(({ label, disabled, run }) => (
            <button
              key={label}
              type="button"
              disabled={disabled}
              onClick={() => {
                // The pressed button goes with the menu: back to what opened it.
                triggerRef.current?.focus();
                setOpen(false);
                run();
              }}
            >
              {label}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}
