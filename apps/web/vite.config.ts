import path from 'node:path';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

const UPSTREAM_API_URL = 'https://tapcheck-proxy.tapcheck-proxy.workers.dev';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: [
      {
        find: /^@tapcheck\/shared$/,
        replacement: path.resolve(__dirname, '../../packages/shared/src/index.ts'),
      },
    ],
  },
  server: {
    port: 5173,
    proxy: {
      '/api': {
        target: UPSTREAM_API_URL,
        changeOrigin: true,
        secure: true,
      },
      '/health': {
        target: UPSTREAM_API_URL,
        changeOrigin: true,
        secure: true,
      },
    },
  },
  preview: {
    port: 4173,
    proxy: {
      '/api': {
        target: UPSTREAM_API_URL,
        changeOrigin: true,
        secure: true,
      },
      '/health': {
        target: UPSTREAM_API_URL,
        changeOrigin: true,
        secure: true,
      },
    },
  },
});
