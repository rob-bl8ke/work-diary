/// <reference types="vite/client" />

declare module '@tanstack/history' {
  interface HistoryState {
    /** Set by quick capture: open the entry straight into the editor. */
    edit?: boolean;
  }
}
