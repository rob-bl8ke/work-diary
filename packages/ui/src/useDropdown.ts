import { useEffect, useRef, useState, type RefObject } from 'react';

/**
 * Whether a dropdown is open. While it is, a pointer press or focus landing outside `root` closes it,
 * so only one is ever open, and Escape closes it and returns focus to its trigger, unless `takeEscape`
 * says something inside the menu took it.
 */
export function useDropdown(root: RefObject<HTMLElement>, trigger: RefObject<HTMLElement>, takeEscape?: () => boolean) {
  const [open, setOpen] = useState(false);
  // Read through a ref, so a fresh closure each render does not re-attach the listeners.
  const innerEscape = useRef(takeEscape);
  innerEscape.current = takeEscape;

  useEffect(() => {
    if (!open) return;
    const onOutside = (e: Event) => {
      if (!(e.target instanceof Node && root.current?.contains(e.target))) setOpen(false);
    };
    // Heard on the document, as focus is on the body once a picked value that had it is gone.
    const onKeyDown = (e: KeyboardEvent) => {
      // An Escape that cancels composing a character is the input method's.
      if (e.key !== 'Escape' || e.isComposing) return;
      // Closes the menu, or what is open in it, only: not a dialog or navigation around it.
      e.preventDefault();
      e.stopPropagation();
      if (innerEscape.current?.()) return;
      setOpen(false);
      trigger.current?.focus();
    };
    // Capturing: nothing outside can keep a press to itself, and Escape is taken before other listeners hear it.
    document.addEventListener('pointerdown', onOutside, true);
    document.addEventListener('focusin', onOutside);
    document.addEventListener('keydown', onKeyDown, true);
    return () => {
      document.removeEventListener('pointerdown', onOutside, true);
      document.removeEventListener('focusin', onOutside);
      document.removeEventListener('keydown', onKeyDown, true);
    };
  }, [open, root, trigger]);

  return [open, setOpen] as const;
}
