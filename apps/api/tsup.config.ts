import { defineConfig } from 'tsup';

// Bundles the API (and the TypeScript-source @carebridge/shared package) into
// plain ESM JavaScript for production. Third-party dependencies stay external.
export default defineConfig({
  entry: ['src/server.ts'],
  format: ['esm'],
  target: 'node20',
  platform: 'node',
  outDir: 'dist',
  clean: true,
  sourcemap: true,
  noExternal: ['@carebridge/shared'],
});
