import {openCar,openCourse,launchSetup} from './wizard-test-helpers.mjs';
import { chromium } from 'playwright';
import assert from 'node:assert/strict';

const width = Number(process.env.BENCH_WIDTH ?? 844);
const height = Number(process.env.BENCH_HEIGHT ?? 390);
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, args: ['--enable-unsafe-swiftshader'] });
try {
  const context = await browser.newContext({
    viewport: { width, height },
    isMobile: true,
    hasTouch: true,
    deviceScaleFactor: 1,
  });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
  const assets = [];
  page.on('response', response => {
    if (response.url().includes('/vehicles/')) assets.push({ url: response.url(), status: response.status() });
  });
  await page.addInitScript(() => {
    window.__benchmarkRandom = Math.random;
    Math.random = () => 0.2;
    window.__benchmarkDraws = 0;
    const proto = WebGL2RenderingContext.prototype;
    for (const name of ['drawArrays', 'drawElements', 'drawArraysInstanced', 'drawElementsInstanced']) {
      const draw = proto[name];
      proto[name] = function (...args) {
        window.__benchmarkDraws++;
        return draw.apply(this, args);
      };
    }
  });

  await page.goto((process.env.TEST_URL ?? 'http://127.0.0.1:5173') + '/?quality=minimum', { waitUntil: 'networkidle' });
  await openCar(page);await page.locator('[data-car="5"]').click();await openCourse(page);
  await page.locator('.route[data-id="b"]').click();
  const minimumAsset = page.waitForResponse(response => response.url().endsWith('/vehicles/minimum/g500.glb'), { timeout: 30000 });
  await launchSetup(page);
  await page.waitForFunction(() => document.body.classList.contains('driving'), null, { timeout: 30000 });
  await page.waitForFunction(() => document.getElementById('count')?.textContent === '', null, { timeout: 15000 });
  assert.equal((await minimumAsset).status(), 200);
  await page.evaluate(() => { Math.random = window.__benchmarkRandom; delete window.__benchmarkRandom; });
  await page.keyboard.down('ArrowUp');
  await page.waitForFunction(() => Number(document.getElementById('speed')?.textContent) > 150, null, { timeout: 20000 });
  const gpu = await page.evaluate(() => {
    const gl = document.querySelector('#world').getContext('webgl2');
    const debug = gl.getExtension('WEBGL_debug_renderer_info');
    return gl.getParameter(debug ? debug.UNMASKED_RENDERER_WEBGL : gl.RENDERER);
  });
  const samples = {};
  for (const quality of ['minimum', 'performance', 'high', 'ultra']) {
    await page.locator('#quality').selectOption(quality);
    if (quality === 'performance') {
      await page.waitForTimeout(250);
      assert.ok(assets.some(asset => asset.url.endsWith('/vehicles/minimum/g500.glb')),
        'performance quality should retain the compact G500 model');
      assert.ok(!assets.some(asset => asset.url.endsWith('/vehicles/g500.glb')),
        'performance quality should not download the full G500 model');
    }
    await page.waitForTimeout(quality === 'ultra' ? 1800 : 1000);
    const sample = await page.evaluate(async () => {
      const frame = () => new Promise(resolve => requestAnimationFrame(resolve));
      for (let i = 0; i < 20; i++) await frame();
      let previous = await frame();
      const durations = [], drawCalls = [];
      for (let i = 0; i < 90; i++) {
        window.__benchmarkDraws = 0;
        const now = await frame();
        durations.push(now - previous);
        drawCalls.push(window.__benchmarkDraws);
        previous = now;
      }
      const average = durations.reduce((sum, value) => sum + value, 0) / durations.length;
      durations.sort((a, b) => a - b);
      drawCalls.sort((a, b) => a - b);
      return {
        fps: Math.round(10000 / average) / 10,
        medianMs: Math.round(durations[45] * 10) / 10,
        p95Ms: Math.round(durations[85] * 10) / 10,
        medianDrawCalls: drawCalls[45],
        p95DrawCalls: drawCalls[85],
        speedKmh: Number(document.getElementById('speed').textContent),
        weather: document.getElementById('weather').textContent,
      };
    });
    samples[quality] = sample;
    console.log(quality, JSON.stringify(sample));
  }
  await page.keyboard.up('ArrowUp');
  assert.match(samples.minimum.weather, /WET/, 'deterministic benchmark must exercise the wet-road scene');
  assert.ok(samples.minimum.fps >= 30, 'minimum quality should sustain at least 30 fps on an accelerated GPU');
  assert.ok(samples.minimum.p95Ms <= 33.4, 'minimum quality p95 frame time should fit within 30 fps');
  for (const quality of ['performance', 'high', 'ultra']) {
    assert.ok(samples[quality].fps >= 30, `${quality} quality should sustain at least 30 fps`);
    assert.ok(samples[quality].p95Ms <= 33.4, `${quality} quality p95 frame time should fit within 30 fps`);
  }
  assert.ok(samples.high.medianDrawCalls > samples.performance.medianDrawCalls * 1.15, 'wet-road SSR should increase draw calls at HIGH');
  assert.ok(samples.ultra.medianDrawCalls > samples.performance.medianDrawCalls * 1.15, 'wet-road SSR should increase draw calls at ULTRA');
  assert.deepEqual(errors, []);
  console.log(JSON.stringify({ gpu, viewport: `${width}x${height}`, assets, samples }, null, 2));
  await context.close();
} finally {
  await browser.close();
}
