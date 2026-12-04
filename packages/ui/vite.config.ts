import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { resolve } from 'path';

export default defineConfig({
  plugins: [react()],
  build: {
    // The second page is the frame Mermaid draws in.
    rollupOptions: { input: [resolve(__dirname, 'index.html'), resolve(__dirname, 'mermaid-frame.html')] },
  },
  server: {
    port: 5173,
    proxy: {
      // The API. Every other path belongs to the UI.
      '/api/': {
        target: 'http://127.0.0.1:3001',
        changeOrigin: true,
      },
    },
  },
  resolve: {
    alias: {
      '@work-diary/shared': resolve(__dirname, '../shared/src/index.ts'),
    },
  },
});
