import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const { version } = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8'));
const at = (path: string) => fileURLToPath(new URL(path, import.meta.url));
// The web app: the same interface, with electron/*.cjs running in a worker (web/core/worker.ts).
// Build it to run it: those files are CommonJS, which Vite bundles but its dev server cannot serve.
export default defineConfig({
  root: at('./web'),
  base: './',
  define: { __APP_VERSION__: JSON.stringify(version) },
  plugins: [react()],
  resolve: {
    alias: Object.fromEntries(
      ['sqlite', 'crypto', 'path', 'fs'].map((name) => [
        `node:${name}`,
        at(`./web/core/node/${name}.cjs`),
      ]),
    ),
  },
  worker: { format: 'es' },
  build: { outDir: at('./dist-web'), emptyOutDir: true },
  preview: { host: '127.0.0.1', port: 4173 },
});
