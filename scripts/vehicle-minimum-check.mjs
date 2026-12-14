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
  await page.locator('[data-car="5"]').click();
  const compactRequest = page.waitForResponse(response => response.url().endsWith('/vehicles/minimum/g500.glb'), { timeout: 30000 });
  await page.locator('#setup-launch').click();
  await page.waitForFunction(() => document.body.classList.contains('driving'), null, { timeout: 30000 });
  const compactResponse = await compactRequest;
  assert.equal(compactResponse.status(), 200);
  assert.ok((await compactResponse.body()).byteLength < 2_500_000, 'minimum G500 asset should remain below 2.5MB');
  await page.waitForTimeout(1000);
  if (screenshotDir) await page.screenshot({ path: `${screenshotDir}/g500-minimum.png` });

  const fullRequest = page.waitForResponse(response => response.url().endsWith('/vehicles/g500.glb'), { timeout: 30000 });
  await page.locator('#quality').selectOption('performance');
  assert.equal((await fullRequest).status(), 200);
  await page.waitForTimeout(1000);
  if (screenshotDir) await page.screenshot({ path: `${screenshotDir}/g500-performance.png` });

  const compactAgain = page.waitForResponse(response => response.url().endsWith('/vehicles/minimum/g500.glb'), { timeout: 30000 });
  await page.locator('#quality').selectOption('minimum');
  assert.equal((await compactAgain).status(), 200);
  await page.waitForTimeout(1000);
  assert.deepEqual(errors, []);
  await page.close();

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
    await variantPage.locator(`[data-car="${variant.index}"]`).click();
    const model = variantPage.waitForResponse(response => response.url().endsWith(`/vehicles/minimum/${variant.id}.glb`), { timeout: 30000 });
    await variantPage.locator('#setup-launch').click();
    await variantPage.waitForFunction(() => document.body.classList.contains('driving'), null, { timeout: 30000 });
    const response = await model;
    assert.equal(response.status(), 200);
    assert.ok((await response.body()).byteLength < variant.maxBytes, `${variant.id} minimum asset should stay compact`);
    assert.deepEqual(variantErrors, [], `${variant.id} minimum model should load without browser errors`);
    await variantPage.close();
  }
  console.log('All four minimum vehicle LODs loaded; G500 switched to full quality and back without browser errors.');
} finally {
  await browser.close();
}
