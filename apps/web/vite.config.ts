import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

const UPSTREAM_API_URL = 'https://tapcheck-proxy.tapcheck-proxy.workers.dev';

export default defineConfig({
  plugins: [react(), tailwindcss()],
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
