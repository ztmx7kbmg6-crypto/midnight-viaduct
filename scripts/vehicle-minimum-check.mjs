import {openCar,launchSetup} from './wizard-test-helpers.mjs';
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { chromium } from 'playwright';

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, args: ['--enable-unsafe-swiftshader'] });
const screenshotDir = process.env.SCREENSHOT_DIR;
if (screenshotDir) await mkdir(screenshotDir, { recursive: true });
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
  await page.goto((process.env.TEST_URL ?? 'http://127.0.0.1:5173') + '/?quality=minimum', { waitUntil: 'networkidle' });
  assert.equal(await page.locator('#quality').inputValue(), 'minimum');
  await openCar(page);
  await page.waitForFunction(()=>performance.getEntriesByType('resource').some(e=>e.name.endsWith('/vehicles/minimum/458.glb')),null,{timeout:30000});
  await page.locator('#garage-loading').waitFor({ state: 'hidden', timeout: 30000 });
  assert.ok(await page.evaluate(() => performance.getEntriesByType('resource').some(entry => entry.name.endsWith('/vehicles/minimum/458.glb'))),
    'minimum showroom preview should use the compact 458 asset');
  await page.locator('[data-car="5"]').click();
  const compactRequest = page.waitForResponse(response => response.url().endsWith('/vehicles/minimum/g500.glb'), { timeout: 30000 });
  await launchSetup(page);
  await page.waitForFunction(() => document.body.classList.contains('driving'), null, { timeout: 30000 });
  const compactResponse = await compactRequest;
  assert.equal(compactResponse.status(), 200);
  assert.ok((await compactResponse.body()).byteLength < 2_500_000, 'minimum G500 asset should remain below 2.5MB');
  await page.waitForTimeout(1000);
  if (screenshotDir) await page.screenshot({ path: `${screenshotDir}/g500-minimum.png` });

  const stillCompact = page.evaluate(() => new Promise(resolve => setTimeout(() => resolve(
    performance.getEntriesByType('resource').some(entry => entry.name.endsWith('/vehicles/minimum/g500.glb')) &&
    !performance.getEntriesByType('resource').some(entry => entry.name.endsWith('/vehicles/g500.glb'))
  ), 250)));
  await page.locator('#quality').selectOption('performance');
  assert.equal(await stillCompact, true, 'performance should keep the compact G500 model');
  await page.waitForTimeout(1000);
  if (screenshotDir) await page.screenshot({ path: `${screenshotDir}/g500-performance.png` });

  const fullRequest = page.waitForResponse(response => response.url().endsWith('/vehicles/g500.glb'), { timeout: 30000 });
  await page.locator('#quality').selectOption('high');
  assert.equal((await fullRequest).status(), 200);

  const compactAgain = page.waitForResponse(response => response.url().endsWith('/vehicles/minimum/g500.glb'), { timeout: 30000 });
  await page.locator('#quality').selectOption('minimum');
  assert.equal((await compactAgain).status(), 200);
  await page.waitForTimeout(1000);
  assert.deepEqual(errors, []);
  await page.close();

  const performancePage = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  await performancePage.goto((process.env.TEST_URL ?? 'http://127.0.0.1:5173') + '/?quality=performance', { waitUntil: 'networkidle' });
  await openCar(performancePage);
  await performancePage.waitForFunction(()=>performance.getEntriesByType('resource').some(e=>e.name.endsWith('/vehicles/minimum/458.glb')),null,{timeout:30000});
  await performancePage.locator('#garage-loading').waitFor({ state: 'hidden', timeout: 30000 });
  assert.ok(await performancePage.evaluate(() => performance.getEntriesByType('resource').some(entry => entry.name.endsWith('/vehicles/minimum/458.glb'))),
    'performance showroom preview should use the compact 458 asset');
  assert.ok(!(await performancePage.evaluate(() => performance.getEntriesByType('resource').some(entry => entry.name.endsWith('/vehicles/458.glb')))),
    'performance showroom preview should not download the full 458 asset');
  await performancePage.close();

  const variants = [
    { index: 3, id: '458', maxBytes: 1_500_000 },
    { index: 6, id: '4runner', maxBytes: 1_200_000 },
    { index: 7, id: 'mustang-scan', maxBytes: 1_300_000 },
  ];
  for (const variant of variants) {
    const variantPage = await browser.newPage({ viewport: { width: 1280, height: 720 } });
    const variantErrors = [];
    variantPage.on('pageerror', error => variantErrors.push(error.message));
    variantPage.on('console', message => { if (message.type() === 'error') variantErrors.push(message.text()); });
    await variantPage.goto((process.env.TEST_URL ?? 'http://127.0.0.1:5173') + '/?quality=minimum', { waitUntil: 'networkidle' });
    await openCar(variantPage);
    await variantPage.locator(`[data-car="${variant.index}"]`).click();
    const model = variantPage.waitForResponse(response => response.url().endsWith(`/vehicles/minimum/${variant.id}.glb`), { timeout: 30000 });
    await launchSetup(variantPage);
    await variantPage.waitForFunction(() => document.body.classList.contains('driving'), null, { timeout: 30000 });
    const response = await model;
    assert.equal(response.status(), 200);
    assert.ok((await response.body()).byteLength < variant.maxBytes, `${variant.id} minimum asset should stay compact`);
    assert.deepEqual(variantErrors, [], `${variant.id} minimum model should load without browser errors`);
    await variantPage.close();
  }
  console.log('All four compact vehicle LODs loaded; minimum/performance showroom previews stay compact; G500 switches between compact and full quality without browser errors.');
} finally {
  await browser.close();
}
