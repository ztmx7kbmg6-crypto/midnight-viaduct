import assert from 'node:assert/strict';
import { chromium } from 'playwright';

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, args: ['--enable-unsafe-swiftshader'] });
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  const errors = [];
  const audioResponses = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
  page.on('response', response => { if (response.url().includes('/audio/')) audioResponses.push({ url: response.url(), status: response.status() }); });
  await page.addInitScript(() => {
    window.__audioMeter = null;
    window.__audioSession = { type: 'auto' };
    Object.defineProperty(navigator, 'audioSession', { configurable: true, value: window.__audioSession });
    const connect = AudioNode.prototype.connect;
    AudioNode.prototype.connect = function (destination, ...args) {
      if (destination instanceof AudioDestinationNode && !window.__audioMeter) {
        const meter = this.context.createAnalyser();
        meter.fftSize = 2048;
        connect.call(this, meter);
        connect.call(meter, destination);
        window.__audioMeter = meter;
        return meter;
      }
      return connect.call(this, destination, ...args);
    };
  });

  await page.goto((process.env.TEST_URL ?? 'http://127.0.0.1:5173') + '/', { waitUntil: 'networkidle' });
  const button = page.locator('#sound');
  assert.equal(await button.getAttribute('aria-pressed'), 'true', 'audio should be ON by default');
  assert.match(await button.innerText(), /サウンド ON/);

  await button.click();
  assert.equal(await button.getAttribute('aria-pressed'), 'false', 'the first sound-button click should turn audio off');
  assert.equal(await page.evaluate(() => window.__audioMeter), null, 'muting before the first gesture must not unlock or briefly play audio');

  const toggleStarted=await page.evaluate(()=>performance.now());
  await button.click();
  await page.waitForFunction(() => document.querySelector('#sound')?.getAttribute('aria-pressed') === 'true');
  await page.waitForFunction(() => window.__audioMeter !== null, null, { timeout: 5000 });
  assert.equal(await page.evaluate(() => window.__audioSession.type), 'playback', 'audio should request a media playback session');
  await page.waitForFunction(() => {
    const meter=window.__audioMeter;
    if(!meter)return false;
    const samples=new Float32Array(meter.fftSize);
    meter.getFloatTimeDomainData(samples);
    const rms=Math.sqrt(samples.reduce((sum,sample)=>sum+sample*sample,0)/samples.length);
    if(rms>.0001){window.__audioSignalAt??=performance.now();return true;}
    return false;
  }, null, { timeout: 5000 });
  const audibleMs=await page.evaluate(started=>window.__audioSignalAt-started,toggleStarted);
  await page.waitForTimeout(350);
  const active = await page.evaluate(() => {
    const meter = window.__audioMeter;
    const samples = new Float32Array(meter.fftSize);
    meter.getFloatTimeDomainData(samples);
    return { rms: Math.sqrt(samples.reduce((sum, sample) => sum + sample * sample, 0) / samples.length), state: meter.context.state, sampleRate: meter.context.sampleRate };
  });
  if(process.env.AUDIO_DEBUG)console.log(JSON.stringify({active,audioResponses,errors}));
  assert.ok(active.rms > 0.0001, `unmuted Web Audio graph should carry a non-zero signal (RMS ${active.rms}, state ${active.state})`);

  await button.click();
  assert.equal(await button.getAttribute('aria-pressed'), 'false', 'a later click should mute sound');
  await page.waitForTimeout(250);
  const muted = await page.evaluate(() => {
    const meter = window.__audioMeter;
    const samples = new Float32Array(meter.fftSize);
    meter.getFloatTimeDomainData(samples);
    return Math.sqrt(samples.reduce((sum, sample) => sum + sample * sample, 0) / samples.length);
  });
  assert.ok(muted < active.rms * .25, `muted Web Audio graph should attenuate output (active ${active.rms}, muted ${muted})`);
  assert.deepEqual(errors, []);
  console.log(JSON.stringify({ ok: true, initial: 'on', firstClick: 'off', secondClick: 'on', thirdClick: 'off', audibleMs, activeRms: active.rms, mutedRms: muted }));
} finally {
  await browser.close();
}
