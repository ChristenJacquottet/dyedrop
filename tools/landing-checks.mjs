// Browser checks for the Object Studio landing page and its hand-off to Studio. Run through `just browser`.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { expect as baseExpect } from '@playwright/test';
import { ROOT } from './lib.mjs';

// Without a GPU, each navigation waits for queued software-rendered frames, which takes tens of
// seconds on a hosted runner. Allow for that there, and keep local failures quick.
const WAIT_MS = process.env.CI ? 120_000 : 30_000;
const expect = baseExpect.configure({ timeout: WAIT_MS });

const SAMPLE_SPZ = join(ROOT, 'apps/studio/public/demos/bottle/splat.lite.spz');

/** Pick a color other than the default for each object, so a dropped query cannot pass. */
const CHOICES = [
  { object: 'Pocket radio', product: 'radio', tab: 'Radio', color: 'Lagoon', id: 'lagoon' },
  { object: 'Trail Runner', product: 'sneaker', tab: 'Trail Runner', color: 'Terracotta', id: 'original' },
  { object: 'Studio Matte Bottle', product: 'bottle', tab: 'Matte Bottle', color: 'Glacier', id: 'glacier' },
];

/** A small 3DGS PLY with three separate colors. */
function samplePly(count = 300) {
  const names = ['x', 'y', 'z', 'f_dc_0', 'f_dc_1', 'f_dc_2', 'opacity', 'scale_0', 'scale_1', 'scale_2'];
  const header = `ply\nformat binary_little_endian 1.0\nelement vertex ${count}\n${names
    .map((name) => `property float ${name}\n`)
    .join('')}end_header\n`;
  const colors = [
    [1.2, -1, -1.1],
    [-1.2, -0.3, 1.1],
    [1.5, 1.4, 1.2],
  ];
  const body = new Float32Array(count * names.length);
  for (let i = 0; i < count; i++) {
    const group = i % 3;
    const place = [(group - 1) * 0.5 + ((i * 13) % 17) * 0.01, group * 0.4 + ((i * 7) % 11) * 0.01];
    body.set([...place, ((i * 5) % 13) * 0.01, ...colors[group], 2.5, -3.5, -3.5, -4.5], i * names.length);
  }
  return Buffer.concat([Buffer.from(header), Buffer.from(body.buffer)]);
}

/** Collect everything that must stay empty: page errors, console errors, failed files and uploads. */
function watchPage(page) {
  const problems = [];
  const requested = [];
  page.on('pageerror', (error) => problems.push(`page error: ${error.message}`));
  page.on('console', (message) => {
    if (message.type() === 'error') problems.push(`console: ${message.text()}`);
  });
  page.on('response', (response) => {
    if (response.url().startsWith('http://127.0.0.1:') && response.status() >= 400)
      problems.push(`${response.status()} ${response.url()}`);
  });
  page.on('request', (request) => {
    requested.push(request.url());
    if (request.method() !== 'GET' || request.postData()) problems.push(`upload: ${request.url()}`);
  });
  return { problems, requested };
}

const preview = (page) => page.locator('canvas.ob-main');
const pixels = (page) => preview(page).evaluate((canvas) => canvas.toDataURL());
const choose = (page, name) => page.getByRole('button', { name, exact: true }).click();

async function openLanding(page, siteUrl) {
  await page.goto(siteUrl);
  await expect(page.getByRole('heading', { name: 'Any object. Any color.' })).toBeVisible();
  for (const { object } of CHOICES)
    await expect(page.getByRole('button', { name: object, exact: true })).toBeEnabled();
  await page.evaluate(() => document.fonts.ready);
}

async function expectSelected(page, { object, color }) {
  await expect(page.getByRole('button', { name: object, exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(page.getByRole('button', { name: color, exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(preview(page)).toHaveAttribute('aria-label', new RegExp(`^${object} in ${color}\\.`));
}

async function expectStudio(page, { product, tab, color, id }) {
  await expect(page.getByRole('button', { name: tab, exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('footer.foot')).toContainText(/[\d,]+ splats/);
  // Read once. A retrying assertion would pass when auto-cycle happens to reach the color later.
  const shown = await page.locator('.rail [aria-pressed="true"] .label').textContent();
  assert.equal(shown, color, `Studio must open ${product} in ${color}`);
  await expect(page.locator('.viewport canvas')).toBeVisible();
  // Each page must load its own stylesheet, never the other one's.
  await expect(page.locator('.studio')).toHaveCSS('display', 'grid');
  await expect(page.locator('header.bar')).toHaveCSS('padding-left', '16px');
  const query = new URL(page.url()).searchParams;
  assert.equal(query.get('product'), product);
  assert.equal(query.get('c'), id);
}

async function checkPreviewControls(page) {
  for (const choice of CHOICES) {
    await choose(page, choice.object);
    await choose(page, choice.color);
    await expectSelected(page, choice);
    const canvas = preview(page);
    const resting = await pixels(page);

    await canvas.focus();
    await page.keyboard.press('ArrowRight');
    assert.notEqual(await pixels(page), resting, `${choice.object}: arrow keys rotate`);
    await page.keyboard.press('Home');
    assert.equal(await pixels(page), resting, `${choice.object}: Home resets the angle`);

    const box = await canvas.boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2 + 60, box.y + box.height / 2 + 10, { steps: 4 });
    await page.mouse.up();
    assert.notEqual(await pixels(page), resting, `${choice.object}: dragging rotates`);
    await page.keyboard.press('Home');

    await choose(page, 'View splats');
    assert.notEqual(await pixels(page), resting, `${choice.object}: splats separate`);
    await choose(page, 'Show surface');
    assert.equal(await pixels(page), resting, `${choice.object}: the surface returns`);
  }
}

async function checkGuide(page) {
  const opener = page.getByRole('button', { name: 'How it works', exact: true });
  const guide = page.getByRole('dialog', { name: 'How it works' });
  await opener.click();
  await expect(guide).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(guide).toBeHidden();
  await expect(opener).toBeFocused();
}

/** Open Studio from one selection, then use Back, Forward and Studio's link home. */
async function checkHandoff(page, choice) {
  await choose(page, choice.object);
  await choose(page, choice.color);
  const link = page.getByRole('link', { name: 'Open Studio' });
  await expect(link).toHaveAttribute('href', `?product=${choice.product}&c=${choice.id}`);
  await link.click();
  await expectStudio(page, choice);
  await page.goBack();
  await expectSelected(page, choice);
  await page.goForward();
  await expectStudio(page, choice);
  if (choice.product === 'radio') {
    // A linked color outlasts the 3.2 s auto-cycle, and Share Drop keeps the running viewer.
    await page.waitForTimeout(3600);
    await expectStudio(page, choice);
    await page.locator('.viewport canvas').evaluate((canvas) => {
      canvas.dataset.kept = 'yes';
    });
    await page.getByRole('button', { name: 'Share Drop', exact: true }).click();
    await expect(page.locator('.drop-stage canvas[data-kept="yes"]')).toBeVisible();
    assert.match(page.url(), /[?&]drop=radio/);
    await page.getByRole('button', { name: 'Edit in Studio', exact: true }).click();
    await expect(page.locator('.stage canvas[data-kept="yes"]')).toBeVisible();
  }
  await page.getByRole('link', { name: 'Back to DyeDrop' }).click();
  await expect(page.getByRole('heading', { name: 'Any object. Any color.' })).toBeVisible();
}

/** Reject unusable files, then open a real .spz and .ply without sending anything. */
async function checkImport(page, siteUrl, output, name) {
  await openLanding(page, siteUrl);
  await page.getByRole('link', { name: 'Open your splat' }).first().click();
  const dialog = page.getByRole('dialog', { name: 'Bring your own object' });
  await expect(dialog).toBeVisible();
  await expect(dialog).toHaveCSS('border-radius', '20px');
  await page.screenshot({ path: join(output, `import-${name}.png`), animations: 'disabled' });

  const pick = async (file) => {
    const chooser = page.waitForEvent('filechooser');
    await dialog.getByRole('button', { name: 'Choose a splat file' }).click();
    await (await chooser).setFiles(file);
  };
  for (const file of ['photo.jpg', 'broken.ply', 'broken.spz']) {
    await pick({ name: file, mimeType: 'application/octet-stream', buffer: Buffer.from('not a splat') });
    await expect(dialog.getByRole('alert')).toBeVisible();
  }
  await pick(SAMPLE_SPZ);
  await expect(dialog).toBeHidden();
  await expect(page.getByText('Imported 3DGS', { exact: true })).toBeVisible();
  await expect(page.locator('footer.foot')).toContainText('Imported splat.lite.spz');

  // A local file is gone after a reload, so Studio asks again instead of showing the landing page.
  await page.reload();
  await expect(dialog).toBeVisible();
  await pick({ name: 'three-colors.ply', mimeType: 'application/octet-stream', buffer: samplePly() });
  await expect(page.locator('footer.foot')).toContainText('Imported three-colors.ply');
  await expect(page.locator('footer.foot')).toContainText('300 splats');

  await choose(page, 'Radio');
  await expect(page.locator('aside.parts')).toContainText('Speaker and fittings');
  assert.equal(new URL(page.url()).searchParams.get('import'), null);
}

/** Run one flow in its own browser context and fail on anything watchPage recorded. */
async function inPage(browser, options, flow) {
  const context = await browser.newContext(options);
  const page = await context.newPage();
  page.setDefaultTimeout(WAIT_MS);
  const log = watchPage(page);
  await flow(page, log);
  assert.deepEqual(log.problems, []);
  await context.close();
}

async function checkFirstView(page, { siteUrl, output, name, log }) {
  await openLanding(page, siteUrl);
  assert.ok(!log.requested.some((url) => /\/App-[^/]+\.js/.test(url)), 'The viewer must not load up front');
  await page.screenshot({ path: join(output, `landing-${name}.png`), animations: 'disabled' });
  const overflow = await page.evaluate(() => [
    document.documentElement.scrollWidth - window.innerWidth,
    document.documentElement.scrollHeight - window.innerHeight,
  ]);
  assert.ok(Math.max(...overflow) <= 0, `The page must fit one ${name} px screen: ${overflow}`);
  await checkGuide(page);
  await checkPreviewControls(page);
}

/** Independent flows for one screen size. */
function viewportJobs({ browser, siteUrl, output, viewport, isCi }) {
  const options = { viewport, hasTouch: viewport.width < 768 };
  const name = String(viewport.width);
  // The smallest window with Studio's desktop layout and full demo files is far cheaper to draw in software.
  const handoff = isCi && viewport.width > 900 ? { viewport: { width: 900, height: 600 } } : options;
  return [
    () => inPage(browser, options, (page, log) => checkFirstView(page, { siteUrl, output, name, log })),
    () => inPage(browser, options, (page) => checkImport(page, siteUrl, output, name)),
    ...CHOICES.map(
      (choice) => () =>
        inPage(browser, handoff, async (page) => {
          await openLanding(page, siteUrl);
          await checkHandoff(page, choice);
        }),
    ),
  ];
}

async function checkNarrowAndReduced({ browser, siteUrl, output }) {
  const context = await browser.newContext({
    viewport: { width: 320, height: 640 },
    reducedMotion: 'reduce',
  });
  const page = await context.newPage();
  const { problems } = watchPage(page);
  await openLanding(page, siteUrl);
  await page.screenshot({ path: join(output, 'landing-320.png'), animations: 'disabled', fullPage: true });
  assert.ok(
    await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    'No sideways scrolling at 320 px',
  );
  await choose(page, 'Iris');
  assert.equal(await page.locator('.ob-cover').evaluate((cover) => cover.getAnimations().length), 0);
  await expectSelected(page, { object: 'Pocket radio', color: 'Iris' });
  assert.deepEqual(problems, []);
  await context.close();
}

async function checkWithoutWebgl({ browser, siteUrl }) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  await context.addInitScript(() => {
    const getContext = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function patched(type, ...rest) {
      return String(type).includes('webgl') ? null : getContext.call(this, type, ...rest);
    };
  });
  const page = await context.newPage();
  const { problems } = watchPage(page);
  await openLanding(page, siteUrl);
  await choose(page, 'Studio Matte Bottle');
  await expectSelected(page, { object: 'Studio Matte Bottle', color: 'Matcha' });
  assert.deepEqual(problems, []);
  await context.close();
}

/** If a demo file is missing, the radio still works and the demo becomes a plain Studio link. */
async function checkMissingDemo({ browser, siteUrl }) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await context.newPage();
  await page.route('**/demos/bottle/**', (route) => route.abort());
  await page.goto(siteUrl);
  await expect(page.getByRole('link', { name: 'Studio Matte Bottle' })).toHaveAttribute(
    'href',
    '?product=bottle',
  );
  await expectSelected(page, { object: 'Pocket radio', color: 'Poppy' });
  await context.close();
}

export async function checkLanding({ browser, siteUrl, output, isCi }) {
  const viewports = [
    { width: 1440, height: 900 },
    { width: 390, height: 844 },
  ];
  const jobs = [
    ...viewports.flatMap((viewport) => viewportJobs({ browser, siteUrl, output, viewport, isCi })),
    () => checkNarrowAndReduced({ browser, siteUrl, output }),
    () => checkWithoutWebgl({ browser, siteUrl }),
    () => checkMissingDemo({ browser, siteUrl }),
  ];
  // CI renders WebGL in software on few cores, so it takes one job at a time.
  const queue = jobs.values();
  const work = async () => {
    for (const job of queue) await job();
  };
  await Promise.all(Array.from({ length: isCi ? 1 : 5 }, work));
  return { passed: true, viewports };
}
