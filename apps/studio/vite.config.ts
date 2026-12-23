import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  // Relative asset paths, so the build works under any path: GitHub Pages, the watch
  // server's /demo/, or a folder opened from disk.
  base: './',
  plugins: [react()],
  server: { port: 8742 },
});
