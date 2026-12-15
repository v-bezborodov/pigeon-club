import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

// Tests run against the domain sources, so no build step is needed first.
export default defineConfig({
  resolve: {
    alias: {
      '@pigeon/domain': fileURLToPath(new URL('../../packages/domain/src/index.ts', import.meta.url)),
    },
  },
});
