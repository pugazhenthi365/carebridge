/// <reference types="vitest/config" />
import path from 'node:path';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import securityHeaders from './security-headers.json';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: { alias: { '@': path.resolve(import.meta.dirname, './src') } },
  server: {
    port: 5173,
    // Same-origin in development: the browser calls /api on :5173 and Vite
    // forwards to the API, so the SameSite=Lax session cookie just works.
    proxy: { '/api': { target: process.env.VITE_API_PROXY ?? 'http://localhost:4000', changeOrigin: false } },
  },
  // `vite preview` serves the production build with the SAME security headers as
  // Vercel (security-headers.json is the single source), and the E2E suite runs
  // against it, so a too-strict CSP would fail the tests rather than production.
  preview: {
    port: 4173,
    headers: securityHeaders,
    proxy: { '/api': { target: process.env.VITE_API_PROXY ?? 'http://localhost:4000', changeOrigin: false } },
  },
  test: {
    environment: 'jsdom',
    setupFiles: ['./src/test-setup.ts'],
    css: false,
    exclude: ['e2e/**', 'node_modules/**'],
  },
});
