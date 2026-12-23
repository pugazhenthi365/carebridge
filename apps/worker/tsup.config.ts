import { defineConfig } from 'tsup';

// Bundles the worker together with the TypeScript-source workspace packages it
// uses (@carebridge/api job runtime, @carebridge/shared). npm dependencies stay external.
export default defineConfig({
  entry: ['src/index.ts'],
  format: ['esm'],
  target: 'node20',
  platform: 'node',
  outDir: 'dist',
  clean: true,
  sourcemap: true,
  noExternal: ['@carebridge/api', '@carebridge/shared'],
});
