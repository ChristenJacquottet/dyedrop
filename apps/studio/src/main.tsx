import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { opensStudio } from './links.js';

// Each page is its own chunk: the landing page never downloads the WebGL viewer. Keep one loader
// function per page. In a single conditional the minifier merges the two imports, and both pages
// then load the same stylesheet.
const PAGES = {
  landing: {
    title: 'DyeDrop — Object Studio',
    fonts:
      'family=IBM+Plex+Mono:wght@500&family=Instrument+Sans:wght@400..700&family=Instrument+Serif:ital@1',
    load: async () => (await import('./landing/ObjectStudio.js')).ObjectStudio,
  },
  studio: {
    title: 'DyeDrop Studio — 3D Gaussian Splat Colorway Studio',
    fonts: 'family=Archivo:wdth,wght@62..125,100..900',
    load: async () => (await import('./App.js')).App,
  },
};

const page = PAGES[opensStudio(window.location.search) ? 'studio' : 'landing'];

document.title = page.title;
const fonts = document.createElement('link');
fonts.rel = 'stylesheet';
fonts.href = `https://fonts.googleapis.com/css2?${page.fonts}&display=swap`;
document.head.append(fonts);

void page.load().then((Page) => {
  createRoot(document.getElementById('root') as HTMLElement).render(
    <StrictMode>
      <Page />
    </StrictMode>,
  );
});
