import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

const rootDir = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  resolve: {
    alias: {
      '@subtract/contracts': path.resolve(rootDir, 'packages/contracts/src/index.ts'),
      '@subtract/engine': path.resolve(rootDir, 'packages/engine/src/index.ts'),
      '@subtract/fixtures/reference': path.resolve(rootDir, 'packages/fixtures/src/commercial-reference.ts'),
      '@subtract/fixtures/hr-reference': path.resolve(rootDir, 'packages/fixtures/src/hr-reference.ts'),
      '@subtract/fixtures': path.resolve(rootDir, 'packages/fixtures/src/index.ts'),
    },
  },
  test: {
    include: ['tests/unit/**/*.test.ts', 'tests/contracts/**/*.test.ts', 'tests/integration/**/*.test.ts', 'tests/regression/**/*.test.ts', 'tests/acceptance/**/*.test.ts'],
    environment: 'node',
    globals: true,
    testTimeout: 15000,
    reporters: ['default'],
  },
});
