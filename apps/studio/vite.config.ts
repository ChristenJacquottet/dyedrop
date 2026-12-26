import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  // Relative asset paths, so the build works under any path: GitHub Pages, the watch
  // server's /demo/, or a folder opened from disk.
  base: './',
  plugins: [react()],
  // Ship the bundled libraries' copyright and license notices with the site.
  build: { license: { fileName: 'licenses.md' } },
  server: { port: 8742 },
});
