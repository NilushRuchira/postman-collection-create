import { defineConfig } from 'vitest/config';

export default defineConfig({
  // Scanning a real project loads the TypeScript compiler and its dependencies' types.
  test: { testTimeout: 30_000 },
});
