import path from 'node:path';
import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

const dir = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(dir, '../..');

export default defineConfig({
  root: dir,
  base: './',
  plugins: [react()],
  resolve: {
    alias: {
      '@subtract/contracts': path.resolve(root, 'packages/contracts/src/index.ts'),
      '@subtract/engine': path.resolve(root, 'packages/engine/src/index.ts'),
      '@subtract/fixtures/reference': path.resolve(root, 'packages/fixtures/src/commercial-reference.ts'),
      '@subtract/fixtures/hr-reference': path.resolve(root, 'packages/fixtures/src/hr-reference.ts'),
      '@subtract/fixtures': path.resolve(root, 'packages/fixtures/src/index.ts'),
    },
  },
  build: {
    outDir: path.resolve(dir, 'dist'),
    emptyOutDir: true,
    sourcemap: false,
    rollupOptions: {
      input: path.resolve(dir, 'index.html'),
    },
  },
  server: {
    port: 4173,
    strictPort: true,
    fs: {
      allow: [root],
    },
  },
});
