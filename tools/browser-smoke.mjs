import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createReadStream, mkdirSync, statSync, writeFileSync } from 'node:fs';
import { createServer as createHttpServer } from 'node:http';
import { createRequire } from 'node:module';
import { createServer } from 'node:net';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { chromium, expect } from '@playwright/test';
import { ROOT, run, watchDir } from './lib.mjs';

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.wasm': 'application/wasm',
  '.spz': 'application/octet-stream',
  '.bin': 'application/octet-stream',
};

async function freePort(preferred = []) {
  for (const candidate of preferred) {
    const ok = await new Promise((resolvePort) => {
      const server = createServer();
      server.once('error', () => resolvePort(false));
      server.listen(candidate, '127.0.0.1', () => server.close(() => resolvePort(true)));
    });
    if (ok) return candidate;
  }
  const server = createServer();
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const value = server.address().port;
  await new Promise((r) => server.close(r));
  return value;
}

async function wait(url) {
  for (let i = 0; i < 120; i++) {
    try {
      const r = await fetch(url);
      if (r.status === 200) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 250));
  }
  throw Error(`Server failed to become available: ${url}`);
}

/** Serve built Studio assets strictly under `/dyedrop/` to mirror GitHub Pages subpath hosting. */
function startSubpathServer(distDir, prefix, port) {
  const base = resolve(distDir);
  const server = createHttpServer((req, res) => {
    let pathname;
    try {
      pathname = decodeURIComponent(new URL(req.url ?? '/', 'http://127.0.0.1').pathname);
    } catch {
      res.writeHead(400).end();
      return;
    }
    if (pathname === prefix.slice(0, -1)) {
      res.writeHead(302, { Location: prefix }).end();
      return;
    }
    if (!pathname.startsWith(prefix)) {
      res.writeHead(404, { 'Content-Type': 'text/plain' }).end('Not found');
      return;
    }
    const rel = pathname.slice(prefix.length) || 'index.html';
    const target = resolve(base, normalize(rel).replace(/^([/\\])+/, ''));
    if (target !== base && !target.startsWith(base + sep)) {
      res.writeHead(403).end();
      return;
    }
    let stats;
    try {
      stats = statSync(target);
    } catch {
      stats = null;
    }
    if (!stats?.isFile()) {
      res.writeHead(404, { 'Content-Type': 'text/plain' }).end('Not found');
      return;
    }
    res.writeHead(200, {
      'Content-Type': MIME_TYPES[extname(target).toLowerCase()] ?? 'application/octet-stream',
      'Content-Length': stats.size,
      'Cache-Control': 'no-store',
    });
    if (req.method === 'HEAD') res.end();
    else createReadStream(target).pipe(res);
  });
  return new Promise((resolveServer, rejectServer) => {
    server.once('error', rejectServer);
    server.listen(port, '127.0.0.1', () => resolveServer(server));
  });
}

async function captureViewport(page, filePath, isCi) {
  const options = { path: filePath, fullPage: false, animations: 'disabled', timeout: 20_000 };
  try {
    await page.screenshot(options);
    return { captured: true, retried: false };
  } catch (error) {
    if (!isCi) throw error;
    await page.waitForTimeout(400);
    await page.screenshot(options);
    return { captured: true, retried: true };
  }
}

async function measureCanvasFps(page, sampleMs = 1000) {
  return page.evaluate(
    (durationMs) =>
      new Promise((resolveMeasure) => {
        let frames = 0;
        const started = performance.now();
        const step = (now) => {
          frames += 1;
          if (now - started >= durationMs) {
            const elapsedSec = Math.max((now - started) / 1000, 0.001);
            resolveMeasure({
              fps: Number((frames / elapsedSec).toFixed(1)),
              frames,
            });
            return;
          }
          requestAnimationFrame(step);
        };
        requestAnimationFrame(step);
      }),
    sampleMs,
  );
}

for (const name of ['@dyedrop/studio', '@dyedrop/web']) {
  const r = run('pnpm', ['--filter', name, 'build']);
  if (!r.ok) throw Error(r.stderr || r.stdout);
}

const isCi = Boolean(process.env.CI);
const webPort = await freePort([8744, 8746, 8748]);
const watchPort = await freePort([8745, 8747, 8749]);
const pagesPort = await freePort([8743, 8741, 8740]);
const requireWeb = createRequire(join(ROOT, 'apps/web/package.json'));
const children = [
  spawn(
    process.execPath,
    [requireWeb.resolve('next/dist/bin/next'), 'start', '--hostname', '127.0.0.1', '--port', String(webPort)],
    { cwd: join(ROOT, 'apps/web'), stdio: 'ignore', env: { ...process.env, NEXT_TELEMETRY_DISABLED: '1' } },
  ),
  spawn(process.execPath, ['tools/watch/server.mjs', '--port', String(watchPort), '--no-demo-build'], {
    cwd: ROOT,
    stdio: 'ignore',
  }),
];
const pagesServer = await startSubpathServer(join(ROOT, 'apps/studio/dist'), '/dyedrop/', pagesPort);

let browser;
const output = join(watchDir(), 'browser');
mkdirSync(output, { recursive: true });
const results = [];
const sampleSpz = join(ROOT, 'apps/studio/public/demos/bottle/splat.lite.spz');
const spzSizes = {
  sneakerDesktopBytes: statSync(join(ROOT, 'apps/studio/public/demos/sneaker/splat.spz')).size,
  sneakerLiteBytes: statSync(join(ROOT, 'apps/studio/public/demos/sneaker/splat.lite.spz')).size,
  bottleDesktopBytes: statSync(join(ROOT, 'apps/studio/public/demos/bottle/splat.spz')).size,
  bottleLiteBytes: statSync(join(ROOT, 'apps/studio/public/demos/bottle/splat.lite.spz')).size,
};

try {
  await Promise.all([
    wait(`http://127.0.0.1:${webPort}`),
    wait(`http://127.0.0.1:${watchPort}/demo/`),
    wait(`http://127.0.0.1:${pagesPort}/dyedrop/`),
  ]);

  // Verify the published OG preview image is served cleanly under /dyedrop/og-preview.png
  const ogRes = await fetch(`http://127.0.0.1:${pagesPort}/dyedrop/og-preview.png`);
  assert.equal(ogRes.status, 200, 'Expected /dyedrop/og-preview.png to return HTTP 200');
  assert.match(ogRes.headers.get('content-type') ?? '', /^image\/png/);

  const launchArgs = isCi
    ? [
        '--use-gl=angle',
        '--use-angle=swiftshader',
        '--enable-unsafe-swiftshader',
        '--enable-webgl',
        '--ignore-gpu-blocklist',
        '--disable-dev-shm-usage',
      ]
    : ['--use-gl=angle', '--enable-webgl', '--ignore-gpu-blocklist'];

  browser = await chromium.launch({
    headless: true,
    channel: isCi ? undefined : 'chrome',
    args: launchArgs,
  });

  for (const viewport of [
    { width: 1440, height: 900 },
    { width: 390, height: 844 },
  ]) {
    const isMobile = viewport.width <= 768;
    const context = await browser.newContext({ viewport });
    const page = await context.newPage();
    const errors = [];
    const localHttpFailures = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('response', (res) => {
      if (res.url().startsWith('http://127.0.0.1:') && res.status() >= 400) {
        localHttpFailures.push(`${res.status()} ${res.url()}`);
      }
    });

    // 1. Web shell check
    await page.goto(`http://127.0.0.1:${webPort}`);
    await expect(page.getByRole('heading', { name: 'Dyedrop', exact: true })).toBeVisible();
    await captureViewport(page, join(output, `web-${viewport.width}.png`), isCi);

    // 2. Studio served under /dyedrop/ subpath (verifies GitHub Pages relative ./ base + zero 404s)
    await page.goto(`http://127.0.0.1:${pagesPort}/dyedrop/`);
    await expect(page.locator('canvas')).toBeVisible();
    await expect(page.getByText('Procedural 3DGS Demo', { exact: true })).toBeVisible();
    const expectedTier = isMobile ? 'lite .spz' : 'desktop .spz';
    await expect(page.locator('footer.foot')).toContainText(expectedTier, { timeout: 20_000 });

    // Confirm canonical Open Graph and Twitter card meta tags are present
    const ogUrl = await page.locator('meta[property="og:url"]').getAttribute('content');
    const ogImage = await page.locator('meta[property="og:image"]').getAttribute('content');
    const twitterCard = await page.locator('meta[name="twitter:card"]').getAttribute('content');
    const twitterImage = await page.locator('meta[name="twitter:image"]').getAttribute('content');
    assert.equal(ogUrl, 'https://christenjacquottet.github.io/dyedrop/');
    assert.equal(ogImage, 'https://christenjacquottet.github.io/dyedrop/og-preview.png');
    assert.equal(twitterCard, 'summary_large_image');
    assert.equal(twitterImage, 'https://christenjacquottet.github.io/dyedrop/og-preview.png');

    // Measure live canvas rendering FPS + verify non-zero canvas size
    const canvasBox = await page.locator('canvas').boundingBox();
    assert.ok(
      canvasBox && canvasBox.width > 100 && canvasBox.height > 100,
      'Canvas must have visible bounds',
    );
    const fpsSample = await measureCanvasFps(page, 1000);
    assert.ok(fpsSample.frames >= 1, 'Expected active animation frames');

    // Switch demo product to Matte Bottle and confirm its parts load
    await page.getByRole('button', { name: 'Matte Bottle', exact: true }).click();
    await expect(page.locator('aside.parts')).toContainText('Grip Sleeve', { timeout: 20_000 });
    await page.waitForTimeout(400);

    // Switch back to Trail Runner and exercise colorway create / edit / delete
    await page.getByRole('button', { name: 'Trail Runner', exact: true }).click();
    await expect(page.locator('aside.parts')).toContainText('Midsole', { timeout: 20_000 });
    const before = await page.getByRole('navigation', { name: 'Colorways' }).getByRole('button').count();
    await page.getByRole('button', { name: 'New colorway', exact: true }).click();
    await expect(page.getByRole('textbox', { name: 'Colorway name' })).toBeVisible();
    const color = page.locator('input[type=color]').first();
    await color.fill('#2070b0');
    await expect(page.locator('.colorway code').first()).toHaveText('#2070B0');
    await expect(page.getByRole('navigation', { name: 'Colorways' }).getByRole('button')).toHaveCount(
      before + 1,
    );
    await captureViewport(page, join(output, `studio-${viewport.width}.png`), isCi);
    await page.getByRole('button', { name: 'Delete colorway', exact: true }).click();
    await expect(page.getByRole('navigation', { name: 'Colorways' }).getByRole('button')).toHaveCount(before);

    // 3. Export 6s Dye-Cycle video dialog UI check
    await page.getByRole('button', { name: 'Export 6s video', exact: true }).click();
    const exportDialog = page.getByRole('dialog', { name: 'Export 6s dye-cycle video' });
    await expect(exportDialog).toBeVisible();
    await exportDialog.getByRole('button', { name: '9:16 Vertical', exact: true }).click();
    await expect(exportDialog.getByRole('button', { name: 'Render & Download', exact: true })).toBeVisible();
    await exportDialog.getByRole('button', { name: 'Close', exact: true }).click();

    // 4. Import .spz via file input and verify OKLab experimental color grouping
    const importTimeout = isCi ? 45_000 : 20_000;
    await page.locator('input[type="file"]').setInputFiles(sampleSpz);
    await expect(page.getByText('Imported 3DGS', { exact: true })).toBeVisible({ timeout: importTimeout });
    await expect(page.locator('footer.foot')).toContainText('experimental OKLab color groups', {
      timeout: importTimeout,
    });

    // 5. Shareable Drop mode deep-link on watch server /demo/ (?drop=sneaker&c=cobalt) + swatch URL sync
    await page.goto(`http://127.0.0.1:${watchPort}/demo/?drop=sneaker&c=cobalt`);
    await expect(page.locator('canvas')).toBeVisible();
    await expect(page.getByText('Procedural 3DGS Demo', { exact: true })).toBeVisible();
    const cobaltPill = page
      .getByRole('navigation', { name: 'Colorways' })
      .getByRole('button', { name: 'Cobalt' });
    await expect(cobaltPill).toHaveAttribute('aria-pressed', 'true', { timeout: 20_000 });
    await page.waitForTimeout(400);
    await captureViewport(page, join(output, `drop-${viewport.width}.png`), isCi);
    const voltPill = page
      .getByRole('navigation', { name: 'Colorways' })
      .getByRole('button', { name: 'Volt' });
    await voltPill.click();
    await expect(voltPill).toHaveAttribute('aria-pressed', 'true');
    assert.match(page.url(), /[?&]c=volt/);

    assert.deepEqual(localHttpFailures, [], `Unexpected local 4xx/5xx responses: ${localHttpFailures}`);
    assert.deepEqual(errors, []);
    results.push({
      viewport,
      passed: true,
      bundleTier: expectedTier,
      measuredFps: fpsSample.fps,
      measuredFrames: fpsSample.frames,
      localHttpFailures: 0,
      scope:
        'web shell + /dyedrop/ subpath Studio (0 404s, OG meta, desktop/lite .spz, product switch, colorway CRUD, .spz import, export UI, Drop deep-link)',
    });
    await context.close();
  }

  // 6. Verify prefers-reduced-motion: reduce (shortened transition + no auto-cycle drift)
  const reducedCtx = await browser.newContext({
    viewport: { width: 1280, height: 800 },
    reducedMotion: 'reduce',
  });
  const reducedPage = await reducedCtx.newPage();
  const reducedErrors = [];
  reducedPage.on('pageerror', (e) => reducedErrors.push(e.message));
  await reducedPage.goto(`http://127.0.0.1:${pagesPort}/dyedrop/`);
  await expect(reducedPage.locator('footer.foot')).toContainText('desktop .spz', { timeout: 20_000 });
  const reducedCheck = await reducedPage.evaluate(() => ({
    matchesMedia: window.matchMedia('(prefers-reduced-motion: reduce)').matches,
    transitionDuration: getComputedStyle(document.querySelector('.studio')).transitionDuration,
  }));
  assert.equal(reducedCheck.matchesMedia, true);
  assert.equal(reducedCheck.transitionDuration, '0.2s');
  const cobaltBtn = reducedPage
    .getByRole('navigation', { name: 'Colorways' })
    .getByRole('button', { name: /Cobalt/ });
  await cobaltBtn.click();
  await expect(cobaltBtn).toHaveAttribute('aria-pressed', 'true');
  await reducedPage.waitForTimeout(3500);
  await expect(cobaltBtn).toHaveAttribute('aria-pressed', 'true');
  assert.deepEqual(reducedErrors, []);
  await reducedCtx.close();

  // 7. Verify disabled-WebGL2 fallback renders cleanly with zero uncaught exceptions
  const noWebglCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  await noWebglCtx.addInitScript(() => {
    const originalGetContext = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function patchedGetContext(type, ...rest) {
      if (type === 'webgl2' || type === 'webgl' || type === 'experimental-webgl') return null;
      return originalGetContext.call(this, type, ...rest);
    };
  });
  const noWebglPage = await noWebglCtx.newPage();
  const noWebglErrors = [];
  noWebglPage.on('pageerror', (e) => noWebglErrors.push(e.message));
  await noWebglPage.goto(`http://127.0.0.1:${pagesPort}/dyedrop/`);
  await expect(noWebglPage.getByRole('alert')).toContainText('3D Viewer Unavailable', { timeout: 15_000 });
  await expect(noWebglPage.getByRole('alert')).toContainText('WebGL2 is required');
  await noWebglPage.goto(`http://127.0.0.1:${pagesPort}/dyedrop/?drop=sneaker&c=cobalt`);
  await expect(noWebglPage.getByRole('alert')).toContainText('3D Viewer Unavailable', { timeout: 15_000 });
  assert.deepEqual(noWebglErrors, []);
  await noWebglCtx.close();

  const summary = {
    date: new Date().toISOString(),
    rendererMode: isCi ? 'swiftshader-ci' : 'chrome-gpu',
    spzSizes,
    reducedMotion: { passed: true, transitionDuration: reducedCheck.transitionDuration },
    webglFallback: { passed: true, uncaughtErrors: 0 },
    results,
  };
  writeFileSync(join(output, 'results.json'), `${JSON.stringify(summary, null, 2)}\n`);

  const desktopResult = results.find((r) => r.viewport.width === 1440);
  const mobileResult = results.find((r) => r.viewport.width === 390);
  console.log(
    `Metrics [${summary.rendererMode}]: desktop=${desktopResult?.measuredFps} fps, mobile=${mobileResult?.measuredFps} fps | ` +
      `.spz bytes: sneaker=${spzSizes.sneakerDesktopBytes}B (lite ${spzSizes.sneakerLiteBytes}B), ` +
      `bottle=${spzSizes.bottleDesktopBytes}B (lite ${spzSizes.bottleLiteBytes}B)`,
  );
  console.log(
    'PASS browser: /dyedrop/ subpath (0 404s), desktop/mobile Spark 2.4.0 3DGS Studio, OG meta, reduced-motion, WebGL2 fallback, and Drop mode; zero page errors',
  );
} finally {
  await browser?.close();
  pagesServer.closeAllConnections?.();
  pagesServer.close();
  pagesServer.unref?.();
  for (const child of children) child.kill();
}
