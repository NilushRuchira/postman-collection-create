import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  // Scanning a real project loads the TypeScript compiler and its dependencies' types.
  test: {
    testTimeout: 30_000,
    // VS Code only provides this module inside the editor.
    alias: { vscode: fileURLToPath(new URL('./packages/vscode/test/vscode-mock.ts', import.meta.url)) },
  },
});
