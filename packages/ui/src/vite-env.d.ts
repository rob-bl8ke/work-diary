/// <reference types="vite/client" />

declare module '@tanstack/history' {
  interface HistoryState {
    /** Set by quick capture and snapshot restore: the slug of the entry to open straight into the editor, once. */
    edit?: string;
  }
}
