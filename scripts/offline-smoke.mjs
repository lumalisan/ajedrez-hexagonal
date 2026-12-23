import { existsSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';

import { chromium } from 'playwright-core';
import { preview } from 'vite';
import {
  INITIAL_LAYOUT_LABELS,
  chooseSelectOption,
  selectedOptionLabel,
} from './select-helpers.mjs';

const candidates =
  process.platform === 'win32'
    ? [
        'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
        'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
        'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
      ]
    : [
        '/usr/bin/microsoft-edge',
        '/usr/bin/google-chrome',
        '/usr/bin/chromium',
        '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      ];
const executablePath = process.env.PLAYWRIGHT_BROWSER_PATH || candidates.find(existsSync);
assert(executablePath, 'No browser found. Set PLAYWRIGHT_BROWSER_PATH to Chrome or Edge.');

const origin = 'http://127.0.0.1:4177';
const server = await preview({
  logLevel: 'silent',
  preview: { host: '127.0.0.1', port: 4177, strictPort: true },
});
let browser;
const runtimeErrors = [];

try {
  const assetsDirectory = resolve(server.config.root, server.config.build.outDir, 'assets');
  assert(existsSync(assetsDirectory), 'Production assets are missing. Run pnpm build first.');
  const builtAssets = readdirSync(assetsDirectory, { recursive: true })
    .filter((file) => /\.(?:js|css|bin)$/.test(file))
    .map((file) => `/assets/${file.replaceAll('\\', '/')}`);
  const achievementDirectory = resolve(
    server.config.root,
    server.config.build.outDir,
    'achievements',
    'hexagonal',
  );
  assert(
    existsSync(achievementDirectory),
    'Production achievement artwork is missing. Run pnpm build first.',
  );
  const achievementImages = readdirSync(achievementDirectory)
    .filter((file) => file.endsWith('.webp'))
    .map((file) => `/achievements/hexagonal/${file}`);
  assert(achievementImages.length === 100, 'The build must contain all 100 achievement images.');
  const unitDirectory = resolve(server.config.root, server.config.build.outDir, 'units');
  const unitImages = readdirSync(unitDirectory)
    .filter((file) => file.endsWith('.webp'))
    .map((file) => `/units/${file}`);
  assert(unitImages.length === 9, 'The build must contain all nine official unit references.');
  const storyDirectory = resolve(server.config.root, server.config.build.outDir, 'story');
  const storyImages = readdirSync(storyDirectory)
    .filter((file) => file.endsWith('.webp'))
    .map((file) => `/story/${file}`);
  assert(storyImages.length === 10, 'The build must contain all ten chapter illustrations.');
  assert(
    builtAssets.some((asset) => asset.endsWith('.js')),
    'The build must contain JavaScript.',
  );
  assert(
    builtAssets.some((asset) => asset.endsWith('.css')),
    'The build must contain CSS.',
  );
  const neuralModel = builtAssets.find((asset) => /\/hex-value-[^/]+\.bin$/.test(asset));
  assert(neuralModel, 'The experimental neural model must be emitted as a versioned build asset.');
  const dialogChunks = ['game-dialogs', 'utility-dialogs'].map((name) => {
    const chunk = builtAssets.find((asset) => new RegExp(`/${name}-[^/]+\\.js$`).test(asset));
    assert(chunk, `Missing lazy ${name} chunk. Run pnpm build with the current source.`);
    return chunk;
  });

  browser = await chromium.launch({ executablePath, headless: true });
  for (const [decision, width, height] of [
    ['Aceptar', 1440, 900],
    ['Rechazar', 390, 844],
  ]) {
    const visitPage = await browser.newPage({
      locale: 'es-ES',
      viewport: { width, height },
      serviceWorkers: 'block',
    });
    visitPage.setDefaultTimeout(8000);
    let posts = 0;
    await visitPage.route('**/api/visit', (route) => {
      if (route.request().method() === 'POST') posts++;
      return route.fulfill({ json: { enabled: true } });
    });
    await visitPage.clock.setFixedTime(new Date('2027-01-31T12:00:00Z'));
    await visitPage.goto(origin);
    const prompt = visitPage.getByRole('dialog', { name: 'Tu privacidad nos importa' });
    await prompt.waitFor();
    assert(await prompt.evaluate((element) => element.matches(':modal')), 'Consent must be modal.');
    assert(
      await prompt
        .getByRole('button', { name: 'Aceptar' })
        .evaluate((button) => button.matches(':focus-visible')),
      'Aceptar must have visible focus when the consent dialog opens.',
    );
    if (process.env.UI_SCREENSHOT)
      await visitPage.screenshot({
        path: process.env.UI_SCREENSHOT + '-privacy-' + width + '.png',
      });
    await visitPage.keyboard.press('Escape');
    await visitPage.mouse.click(5, 5);
    assert(await prompt.isVisible(), 'Only a decision should dismiss consent.');
    assert(posts === 0, 'No tracking before consent.');
    const sent =
      decision === 'Aceptar' &&
      visitPage.waitForResponse(
        (response) =>
          response.url().endsWith('/api/visit') && response.request().method() === 'POST',
      );
    await prompt.getByRole('button', { name: decision }).click();
    if (sent) await sent;
    await prompt.waitFor({ state: 'hidden' });
    await visitPage.reload({ waitUntil: 'networkidle' });
    await visitPage.locator('#home-settings-button').click();
    assert(await prompt.isHidden(), 'The decision must survive reload.');
    await visitPage.getByText('Medición de visitas', { exact: true }).click();
    assert(
      await visitPage
        .getByRole('button', { name: decision, exact: true, pressed: true })
        .isVisible(),
      'Settings must show the saved decision.',
    );
    assert(posts === (decision === 'Aceptar' ? 1 : 0), 'Respect the saved visit preference.');
    const previousPosts = posts;
    await visitPage.clock.setFixedTime(new Date('2027-04-30T12:00:00Z'));
    await visitPage.reload({ waitUntil: 'networkidle' });
    await prompt.waitFor();
    assert(posts === previousPosts, 'Expired consent must not send another visit.');
    await visitPage.close();
  }
  const context = await browser.newContext({
    locale: 'es-ES',
    viewport: { width: 1440, height: 900 },
    reducedMotion: 'reduce',
    serviceWorkers: 'allow',
  });
  const page = await context.newPage();
  page.setDefaultTimeout(15_000);
  const offlineModules = new Set();
  let offline = false;

  page.on('pageerror', (error) => runtimeErrors.push(error.message));
  page.on('console', (message) => {
    if (
      message.type() === 'error' &&
      /failed to (?:fetch dynamically imported module|load module script)|importing a module script failed|unable to preload CSS|MIME type/i.test(
        message.text(),
      )
    )
      runtimeErrors.push(message.text());
  });
  page.on('requestfailed', (request) => {
    if (['script', 'stylesheet'].includes(request.resourceType()))
      runtimeErrors.push(`${request.url()}: ${request.failure()?.errorText ?? 'request failed'}`);
  });
  page.on('response', (response) => {
    const request = response.request();
    if (!['script', 'stylesheet'].includes(request.resourceType())) return;
    const type = response.headers()['content-type'] ?? '';
    const expectedType = request.resourceType() === 'script' ? /javascript|ecmascript/i : /css/i;
    if (!response.ok() || !expectedType.test(type))
      runtimeErrors.push(
        `${response.status()} ${response.url()} returned ${type || 'no MIME type'}`,
      );
    if (offline && response.fromServiceWorker())
      offlineModules.add(new URL(response.url()).pathname);
  });

  // Only the home screen is visited online: neither lazy dialog has been opened.
  await page.goto(origin, { waitUntil: 'networkidle' });
  await page.locator('[data-home-action="new"]').waitFor({ state: 'visible' });
  await page.waitForFunction(() => Boolean(navigator.serviceWorker.controller), null, {
    timeout: 30_000,
  });
  const registration = await page.evaluate(async () => {
    const ready = await navigator.serviceWorker.ready;
    return { active: ready.active?.state, controlled: Boolean(navigator.serviceWorker.controller) };
  });
  assert(
    registration.active === 'activated' && registration.controlled,
    'The installed service worker must be ready and control the home page.',
  );

  const initialResources = await page.evaluate(() =>
    performance.getEntriesByType('resource').map((entry) => new URL(entry.name).pathname),
  );
  for (const chunk of dialogChunks)
    assert(
      !initialResources.includes(chunk),
      `${chunk} must not load before its dialog is opened.`,
    );

  const cachedAssets = await page.evaluate(async () => {
    const names = (await caches.keys()).filter((name) => name.startsWith('protocolo-hexagonal-'));
    const requests = await Promise.all(names.map(async (name) => (await caches.open(name)).keys()));
    return {
      names,
      paths: requests.flat().map((request) => new URL(request.url).pathname),
    };
  });
  assert(cachedAssets.names.length > 0, 'The production service worker must create its cache.');
  assert(
    !existsSync(resolve(server.config.root, server.config.build.outDir, 'rules')) &&
      !cachedAssets.paths.some((path) => path.startsWith('/rules/')),
    'Obsolete static rules illustrations must be absent from the build and offline cache.',
  );
  const missingAssets = builtAssets.filter((asset) => !cachedAssets.paths.includes(asset));
  assert(
    missingAssets.length === 0,
    `All generated JS, CSS and models must be precached: ${missingAssets.join(', ')}`,
  );
  const missingAchievementImages = achievementImages.filter(
    (asset) => !cachedAssets.paths.includes(asset),
  );
  assert(
    missingAchievementImages.length === 0,
    `All achievement images must be precached before the collection is opened: ${missingAchievementImages.join(', ')}`,
  );

  offline = true;
  const missingUnitImages = unitImages.filter((asset) => !cachedAssets.paths.includes(asset));
  assert(
    missingUnitImages.length === 0,
    `All unit references must be precached before the manual is opened: ${missingUnitImages.join(', ')}`,
  );
  await context.setOffline(true);
  assert(
    storyImages.every((asset) => cachedAssets.paths.includes(asset)),
    'Every chapter illustration must be precached before opening the story.',
  );
  const reload = await page.reload({ waitUntil: 'networkidle' });
  assert(
    reload?.fromServiceWorker(),
    'The home page must reload through the service worker offline.',
  );
  await page.locator('[data-home-action="new"]').waitFor({ state: 'visible' });
  assert(await page.evaluate(() => !navigator.onLine), 'The browser must remain offline.');
  await chooseSelectOption(page, 'Idioma', 'English');
  await page
    .locator('html[lang="en"] [data-home-action="new"]')
    .getByText('New match', { exact: true })
    .waitFor();
  await page.reload({ waitUntil: 'networkidle' });
  await page.locator('html[lang="en"] #home-screen').waitFor();
  await chooseSelectOption(page, 'Language', 'Español');
  await page.locator('html[lang="es"] #home-screen').waitFor();
  const brandAssets = await page.evaluate(async () => {
    const manifest = await fetch('/manifest.webmanifest').then((response) => response.json());
    return [
      ...manifest.icons.map(({ src }) => src),
      ...[...document.querySelectorAll('link[rel="icon"], link[rel="apple-touch-icon"]')].map(
        (link) => new URL(link.href).pathname,
      ),
    ];
  });
  assert(
    brandAssets.length === 5 && brandAssets.every((path) => cachedAssets.paths.includes(path)),
    'All five browser and app icons must be precached for offline use.',
  );
  await page.locator('.home-brand img').evaluate((image) => image.decode());
  const modelMagic = await page.evaluate(async (url) => {
    const response = await fetch(url);
    if (!response.ok) throw new Error('Offline neural model unavailable');
    const bytes = new Uint8Array(await response.arrayBuffer());
    return new TextDecoder().decode(bytes.subarray(0, 4));
  }, neuralModel);
  assert(modelMagic === 'HXNN', 'The trained neural model must load from the offline cache.');

  await page.locator('[data-home-action="achievements"]').click();
  await page.getByRole('heading', { name: 'Logros', exact: true }).waitFor();
  assert(
    await page.getByText('¡Chúpate esa!', { exact: true }).isVisible(),
    'The achievement collection and its descriptions must be available offline.',
  );
  await page.waitForFunction(() =>
    [...document.querySelectorAll('[data-achievement-id] .achievement-icon')].every(
      (image) => image instanceof HTMLImageElement && image.complete && image.naturalWidth > 0,
    ),
  );
  const offlineArtwork = await page
    .locator('[data-achievement-id] img.achievement-icon')
    .evaluateAll((images) =>
      images.map((image) => ({
        source: new URL(image.currentSrc).pathname,
        width: image.naturalWidth,
        height: image.naturalHeight,
      })),
    );
  assert(
    offlineArtwork.length === 20 &&
      new Set(offlineArtwork.map(({ source }) => source)).size === 20 &&
      offlineArtwork.every(
        ({ source, width, height }) =>
          achievementImages.includes(source) && width === 512 && height === 400,
      ),
    'All 20 visible achievement images must load at 512×400 on the first collection visit while offline.',
  );
  await page.keyboard.press('Escape');
  await page.locator('#game-dialog').waitFor({ state: 'hidden' });

  await page.locator('[data-home-action="rules"]').click();
  await page.locator('[data-rule-section="soldado"]').click();
  await page.locator('#rules-article .rule-unit-reference img').evaluate((image) => image.decode());
  assert(
    (await page.locator('#rules-article .rule-unit-reference img').getAttribute('src'))?.endsWith(
      '/units/soldier.webp',
    ),
    'The official Asaltador reference must open for the first time while offline.',
  );
  await page.locator('[data-rule-section="desarrollo"]').click();
  const rulesPreview = page.locator('[data-rules-layout-preview]');
  await page.locator('[data-rules-layout-preview][data-renderer-status="ready"]').waitFor();
  assert(
    (await rulesPreview.getAttribute('data-layout')) === '3' &&
      (await rulesPreview.getAttribute('data-piece-count')) === '36',
    'The real default deployment must render on the first rules visit while offline.',
  );
  await chooseSelectOption(page, 'Disposición inicial', INITIAL_LAYOUT_LABELS[5]);
  assert(
    (await rulesPreview.getAttribute('data-layout')) === '5' &&
      (await rulesPreview.getAttribute('data-piece-count')) === '44',
    'The live rules board must show the selected complete deployment offline.',
  );
  await page.locator('.rules-close').click();

  await page.locator('[data-home-action="story"]').click();
  for (let chapter = 1; chapter <= 10; chapter++) {
    await page.locator(`[data-story-chapter="chapter-${chapter}"]`).click();
    const artwork = page.locator('.story-illustration');
    await artwork.evaluate((image) => image.decode());
    assert(
      await artwork.evaluate((image) => image.naturalWidth > 0),
      `Chapter ${chapter} illustration must load on its first visit offline.`,
    );
  }
  await page.locator('.rules-close').click();

  await page.locator('[data-home-action="new"]').click();
  await page.locator('[data-home-mode="local"]').click();
  await chooseSelectOption(page, 'Puntos de vida de la Fortaleza', '3');
  await chooseSelectOption(page, 'Tiempo por turno', '60 segundos');
  await chooseSelectOption(page, 'Tiempo total', '10 minutos');
  assert(
    (await selectedOptionLabel(page, 'Puntos de vida de la Fortaleza')) === '3' &&
      (await selectedOptionLabel(page, 'Tiempo por turno')) === '60 segundos' &&
      (await selectedOptionLabel(page, 'Tiempo total')) === '10 minutos',
    'Fortress health and both independent time limits must be selectable offline.',
  );
  await chooseSelectOption(page, 'Disposición inicial', INITIAL_LAYOUT_LABELS[5]);
  assert(
    (await selectedOptionLabel(page, 'Disposición inicial')) === INITIAL_LAYOUT_LABELS[5],
    'The layout selector must accept a new value on its first offline visit.',
  );
  assert(
    (await page.locator('[data-layout-preview]').getAttribute('data-layout')) === '5',
    'The layout preview must update offline.',
  );
  await page.locator('[data-start-free]').click();
  await page.getByRole('button', { name: 'Comenzar partida', exact: true }).click();
  await page.locator('#game-dialog').waitFor({ state: 'hidden' });
  await page.locator('#game-canvas').waitFor({ state: 'visible' });
  await page.locator('#game-canvas[data-renderer-status="ready"]').waitFor();
  assert(
    (await page.locator('#game-canvas').getAttribute('data-renderer'))?.startsWith('pixi-'),
    'Pixi and its renderer modules must initialize offline.',
  );
  assert(
    !(await page.locator('#app').evaluate((element) => element.classList.contains('home-active'))),
    'Starting the offline game must leave the home screen.',
  );

  await page.locator('#settings-button').click();
  await chooseSelectOption(page, 'Confirmación de órdenes', 'Solo críticas');
  assert(
    (await selectedOptionLabel(page, 'Confirmación de órdenes')) === 'Solo críticas',
    'The confirmation selector must work on the first offline settings visit.',
  );
  await page.getByRole('button', { name: 'Guardar cambios', exact: true }).click();
  const savedConfirmation = await page.evaluate(
    () => JSON.parse(localStorage.getItem('atlas-preferences-v2') ?? '{}').confirmation,
  );
  assert(savedConfirmation === 'critical', 'The offline settings change must persist locally.');
  for (const chunk of dialogChunks)
    assert(
      offlineModules.has(chunk),
      `${chunk} must be fetched from the service worker when first opened offline.`,
    );

  // A missing asset must fail; serving the navigation fallback would hide a broken precache.
  const missingModule = await page.evaluate(async () => {
    try {
      const response = await fetch('/assets/__offline-missing-module__.js');
      return {
        failed: false,
        ok: response.ok,
        contentType: response.headers.get('content-type') ?? '',
      };
    } catch {
      return { failed: true, ok: false, contentType: '' };
    }
  });
  assert(
    missingModule.failed || (!missingModule.ok && !/html/i.test(missingModule.contentType)),
    'An unknown JavaScript asset must fail offline instead of receiving the HTML shell.',
  );
  assert(runtimeErrors.length === 0, `Offline runtime errors:\n${runtimeErrors.join('\n')}`);
  console.log(
    `Offline smoke passed: ${builtAssets.length} generated JS/CSS/model assets and 100 achievement images precached, neural weights loaded offline, collection artwork, live rules layouts and both lazy dialogs opened for the first time offline.`,
  );
} catch (error) {
  if (runtimeErrors.length > 0)
    console.error(`Offline runtime errors:\n${runtimeErrors.join('\n')}`);
  throw error;
} finally {
  try {
    await browser?.close();
  } finally {
    await new Promise((complete, reject) => {
      server.httpServer.close((error) => (error ? reject(error) : complete()));
    });
  }
}

function assert(condition, message) {
  if (!condition) throw new Error(message);
}
