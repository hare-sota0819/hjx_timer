import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

// The app's names are kept in one place, electron/brand.cjs; the interface gets them from here.
const brand: { name: string; file: string } = createRequire(import.meta.url)(
  './electron/brand.cjs',
);
const { version } = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8'));
export default defineConfig(({ command }) => ({
  base: './',
  define: {
    __APP_VERSION__: JSON.stringify(version),
    __APP_NAME__: JSON.stringify(brand.name),
    __APP_FILE__: JSON.stringify(brand.file),
  },
  plugins: [
    react(),
    {
      name: 'development-csp',
      transformIndexHtml(html) {
        return command === 'serve'
          ? html.replace("script-src 'self'", "script-src 'self' 'unsafe-inline'")
          : html;
      },
    },
    {
      // The page's title is the app's name until the window sets its own.
      name: 'app-name',
      transformIndexHtml: (html) =>
        html.replace(/<title>[^<]*<\/title>/, () => `<title>${brand.name}</title>`),
    },
  ],
  server: { host: '127.0.0.1', port: 5173, strictPort: true },
}));
