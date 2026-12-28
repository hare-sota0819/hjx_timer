import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import type { Plugin } from 'postcss';

// The app's names are kept in one place, electron/brand.cjs; the interface gets them from here.
const brand: { name: string; file: string } = createRequire(import.meta.url)(
  './electron/brand.cjs',
);
const { version } = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8'));
const at = (path: string) => fileURLToPath(new URL(path, import.meta.url));
/** Whether a selector says :hover outside any brackets, as in `a:hover:not(:disabled)`. */
const hovers = (selector: string) => {
  let depth = 0,
    bare = '';
  for (const letter of selector) {
    if (letter === '(') depth++;
    else if (letter === ')') depth--;
    else if (!depth) bare += letter;
  }
  return bare.includes(':hover');
};
/**
 * A finger leaves :hover stuck on the last thing it touched, until something else is touched. So
 * in the web app a hover style is only for a pointer that can hover; pressing has its own (:active).
 */
const hoverNeedsPointer: Plugin = {
  postcssPlugin: 'hover-needs-pointer',
  Rule(rule, { AtRule }) {
    const inside = rule.parent;
    if (inside?.type === 'atrule' && (inside as { params?: string }).params === '(hover: hover)')
      return;
    const hover = rule.selectors.filter(hovers);
    if (!hover.length) return;
    const rest = rule.selectors.filter((selector) => !hovers(selector));
    const media = new AtRule({ name: 'media', params: '(hover: hover)' });
    media.append(rule.clone({ selectors: hover }));
    rule.after(media);
    if (rest.length) rule.selectors = rest;
    else rule.remove();
  },
};
// The web app: the same interface, with electron/*.cjs running in a worker (web/core/worker.ts).
// Build it to run it: those files are CommonJS, which Vite bundles but its dev server cannot serve.
export default defineConfig({
  root: at('./web'),
  base: './',
  define: {
    __APP_VERSION__: JSON.stringify(version),
    __APP_NAME__: JSON.stringify(brand.name),
    __APP_FILE__: JSON.stringify(brand.file),
  },
  plugins: [react()],
  css: { postcss: { plugins: [hoverNeedsPointer] } },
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
