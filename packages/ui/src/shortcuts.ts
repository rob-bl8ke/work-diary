import { useEffect, useState } from 'react';

/** A shortcut as `Mod+Mod+Code`, e.g. `Alt+KeyN`. Codes are physical keys, so Alt/Option can't change the letter. */
export type Shortcut = string;

export const DEFAULT_QUICK_CAPTURE: Shortcut = 'Alt+KeyN';
const STORAGE_KEY = 'work-diary.shortcut.quick-capture';
const MODIFIERS = ['Ctrl', 'Alt', 'Shift', 'Meta'] as const;
const MODIFIER_CODES = /^(Control|Alt|Shift|Meta|OS)(Left|Right)$/;

// Chrome handles these before the page sees them (or ignores preventDefault).
const BROWSER_RESERVED = new Set([
  'Ctrl+KeyN', 'Ctrl+KeyT', 'Ctrl+KeyW', 'Ctrl+Shift+KeyN', 'Ctrl+Shift+KeyT', 'Ctrl+Shift+KeyW',
  'Ctrl+Tab', 'Ctrl+Shift+Tab', 'Meta+KeyN', 'Meta+KeyT', 'Meta+KeyW', 'Meta+Shift+KeyN',
  'Meta+Shift+KeyT', 'Meta+Shift+KeyW', 'Alt+F4',
]);

const SHORTCUT_FORMAT = /^((Ctrl|Alt|Shift|Meta)\+)*[A-Za-z0-9]+$/;

export function shortcutFromEvent(e: KeyboardEvent): Shortcut | undefined {
  if (!e.code || MODIFIER_CODES.test(e.code)) return undefined;
  const mods = [e.ctrlKey && 'Ctrl', e.altKey && 'Alt', e.shiftKey && 'Shift', e.metaKey && 'Meta'].filter(Boolean);
  return [...mods, e.code].join('+');
}

export function matchesShortcut(e: KeyboardEvent, shortcut: Shortcut): boolean {
  return shortcutFromEvent(e) === shortcut;
}

export function formatShortcut(shortcut: Shortcut): string {
  return shortcut.replace(/\b(?:Key|Digit)(\w)\b/, '$1');
}

/** Why a shortcut can't be used, or undefined when it's fine. */
export function validateShortcut(shortcut: Shortcut): string | undefined {
  const parts = shortcut.split('+');
  if (!parts.some((p) => (MODIFIERS as readonly string[]).includes(p) && p !== 'Shift')) {
    return 'Include a modifier key (Ctrl, Alt or Meta).';
  }
  if (BROWSER_RESERVED.has(shortcut)) return 'The browser reserves this shortcut; pick another.';
  return undefined;
}

export function loadQuickCaptureShortcut(): Shortcut {
  const stored = localStorage.getItem(STORAGE_KEY);
  return stored && SHORTCUT_FORMAT.test(stored) && !validateShortcut(stored) ? stored : DEFAULT_QUICK_CAPTURE;
}

export function saveQuickCaptureShortcut(shortcut: Shortcut): void {
  localStorage.setItem(STORAGE_KEY, shortcut);
}

const CHANGED = 'work-diary:shortcuts-changed';

/** Saves and tells mounted listeners, so a rebind takes effect without a reload. */
export function setQuickCaptureShortcut(shortcut: Shortcut): void {
  saveQuickCaptureShortcut(shortcut);
  window.dispatchEvent(new Event(CHANGED));
}

export function useQuickCaptureShortcut(): Shortcut {
  const [shortcut, setShortcut] = useState(loadQuickCaptureShortcut);
  useEffect(() => {
    const onChange = () => setShortcut(loadQuickCaptureShortcut());
    window.addEventListener(CHANGED, onChange);
    return () => window.removeEventListener(CHANGED, onChange);
  }, []);
  return shortcut;
}
