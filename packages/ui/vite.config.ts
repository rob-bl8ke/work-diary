import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { resolve } from 'path';

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      '/search': {
        target: 'http://127.0.0.1:3001',
        changeOrigin: true,
      },
      '/entries': {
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
