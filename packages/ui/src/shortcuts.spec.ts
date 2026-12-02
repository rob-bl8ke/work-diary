import { afterEach, describe, expect, it } from 'vitest';
import {
  DEFAULT_QUICK_CAPTURE,
  formatShortcut,
  isMac,
  loadQuickCaptureShortcut,
  matchesShortcut,
  saveQuickCaptureShortcut,
  shortcutFromEvent,
  validateShortcut,
} from './shortcuts';

const key = (init: KeyboardEventInit) => new KeyboardEvent('keydown', init);

afterEach(() => localStorage.clear());

describe('shortcuts', () => {
  it('defaults to Alt+N, which Chrome leaves alone', () => {
    expect(DEFAULT_QUICK_CAPTURE).toBe('Alt+KeyN');
    expect(loadQuickCaptureShortcut()).toBe('Alt+KeyN');
  });

  it('matches by physical key so Alt does not change the letter', () => {
    expect(matchesShortcut(key({ altKey: true, code: 'KeyN', key: 'ñ' }), 'Alt+KeyN')).toBe(true);
    expect(matchesShortcut(key({ altKey: true, shiftKey: true, code: 'KeyN' }), 'Alt+KeyN')).toBe(false);
    expect(matchesShortcut(key({ code: 'KeyN' }), 'Alt+KeyN')).toBe(false);
  });

  it('builds a shortcut from a key event, ignoring bare modifier presses', () => {
    expect(shortcutFromEvent(key({ ctrlKey: true, shiftKey: true, code: 'KeyK' }))).toBe('Ctrl+Shift+KeyK');
    expect(shortcutFromEvent(key({ altKey: true, code: 'AltLeft' }))).toBeUndefined();
  });

  it('formats for display', () => {
    expect(formatShortcut('Ctrl+Shift+KeyK')).toBe('Ctrl+Shift+K');
    expect(formatShortcut('Alt+Digit1')).toBe('Alt+1');
  });

  it('rejects shortcuts Chrome reserves, and ones with no modifier', () => {
    expect(validateShortcut('Ctrl+KeyN')).toMatch(/browser/i);
    expect(validateShortcut('Ctrl+Shift+KeyT')).toMatch(/browser/i);
    expect(validateShortcut('Ctrl+KeyW')).toMatch(/browser/i);
    expect(validateShortcut('KeyN')).toMatch(/modifier/i);
    expect(validateShortcut('Alt+KeyN')).toBeUndefined();
  });

  it('persists the choice and ignores a corrupt stored value', () => {
    saveQuickCaptureShortcut('Alt+KeyJ');
    expect(loadQuickCaptureShortcut()).toBe('Alt+KeyJ');
    localStorage.setItem('work-diary.shortcut.quick-capture', 'garbage');
    expect(loadQuickCaptureShortcut()).toBe('Alt+KeyN');
  });
});

describe('shortcuts on a Mac', () => {
  it('shows modifier symbols instead of names', () => {
    expect(formatShortcut('Alt+KeyN', true)).toBe('⌥N');
    expect(formatShortcut('Ctrl+Shift+KeyK', true)).toBe('⌃⇧K');
    expect(formatShortcut('Meta+Digit1', true)).toBe('⌘1');
  });

  it('refuses the Command shortcuts macOS and Chrome keep', () => {
    expect(validateShortcut('Meta+KeyN')).toMatch(/browser/i);
    expect(validateShortcut('Meta+KeyQ')).toMatch(/browser/i);
    expect(validateShortcut('Meta+Shift+KeyK')).toBeUndefined();
  });

  it('detects the platform from the browser', () => {
    expect(isMac({ platform: 'MacIntel' })).toBe(true);
    expect(isMac({ platform: 'Win32' })).toBe(false);
    expect(isMac({ platform: '', userAgentData: { platform: 'macOS' } })).toBe(true);
  });
});
