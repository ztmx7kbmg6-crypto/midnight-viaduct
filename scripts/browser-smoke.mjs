import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { mkdir, readFile } from 'node:fs/promises';

const url=process.env.TEST_URL ?? 'http://127.0.0.1:5173';
const executablePath=process.env.CHROME_PATH;
const browser=await chromium.launch({executablePath,args:['--enable-unsafe-swiftshader']});
const errors=[];
const screenshots=process.env.SCREENSHOT_DIR;
if(screenshots)await mkdir(screenshots,{recursive:true});
function watch(page){
  page.on('pageerror',error=>errors.push(String(error)));
  page.on('console',message=>{if(message.type()==='error')errors.push(message.text());});
  page.on('response',response=>{if(response.status()>=400)errors.push(response.status()+' '+response.url());});
}
try {
  const p=await browser.newPage({viewport:{width:1440,height:900}});
  await p.addInitScript(()=>{
    window.__exhaustStarts=0;
    const start=AudioBufferSourceNode.prototype.start;
    AudioBufferSourceNode.prototype.start=function(...args){if(this.buffer?.duration>10)window.__exhaustStarts++;return start.apply(this,args);};
  });
  watch(p);
  await p.goto(url+'/?quality=low',{waitUntil:'networkidle'});
  assert.equal(await p.locator('.route').count(),20);
  assert.equal(await p.locator('.car-choice').count(),28);
  const exhaustLoaded=p.waitForResponse(response=>response.url().includes('/audio/supercar_exhaust_rev.mp3')&&response.status()===200,{timeout:30000});
  await p.locator('[data-car="5"]').click();
  await exhaustLoaded;
  if(screenshots)await p.screenshot({path:screenshots+'/db11.png'});
  await p.locator('[data-car="3"]').click();
  if(screenshots)await p.screenshot({path:screenshots+'/menu.png'});
  for(const course of ['b','daikoku','hakone','iroha']){
    await p.locator('.route[data-id='+course+']').click();
    assert.equal(await p.locator('.route[data-id='+course+']').getAttribute('aria-pressed'),'true');
  }
  await p.locator('.route[data-id=c1]').click();
  await p.locator('[data-car="1"]').click();
  await p.locator('#setup-launch').click();
  await p.waitForFunction(()=>document.body.classList.contains('driving'),null,{timeout:30000});
  await p.bringToFront();
  await p.keyboard.down('ArrowUp');
  await p.waitForFunction(()=>Number(document.getElementById('speed').textContent)>26,null,{timeout:25000});
  await p.waitForFunction(()=>window.__exhaustStarts>0,null,{timeout:10000});
  await p.keyboard.up('ArrowUp');
  if(screenshots)await p.screenshot({path:screenshots+'/race.png'});
  await p.locator('#exit').click();
  await p.locator('#online-tab').click();
  await p.locator('#setup-launch').click();
  await p.locator('#driver').fill('首都高テスト');
  await p.locator('#create').click();
  await p.waitForFunction(()=>document.getElementById('room-code').textContent.length===6);
  const code=await p.locator('#room-code').innerText();
  const q=await browser.newPage({viewport:{width:1000,height:680}});
  watch(q);
  await q.goto(url+'/?quality=low');
  await q.locator('#online-tab').click();
  await q.locator('#setup-launch').click();
  await q.locator('#driver').fill('Rival');
  await q.locator('#code').fill(code);
  await q.locator('#join').click();
  await q.waitForFunction(()=>document.querySelectorAll('#players li').length===2);
  await q.locator('#chat-input').fill('Night run');
  await q.locator('#chat-form button').click();
  await p.waitForFunction(()=>document.querySelector('#chat-log')?.textContent.includes('Night run'));
  await p.locator('#start-room').click();
  await Promise.all([
    p.waitForFunction(()=>document.body.classList.contains('driving'),null,{timeout:15000}),
    q.waitForFunction(()=>document.body.classList.contains('driving'),null,{timeout:15000})
  ]);
  await p.bringToFront();
  await p.keyboard.down('ArrowUp');
  await p.waitForFunction(()=>Number(document.getElementById('speed').textContent)>16,null,{timeout:30000});
  await p.keyboard.up('ArrowUp');
  await q.bringToFront();
  await q.waitForFunction(()=>document.getElementById('rivals')?.textContent.includes('首都高テスト'));
  await q.waitForFunction(()=>document.getElementById('weather')?.textContent.length>0);
  assert.equal(await q.locator('#weather').textContent(),await p.locator('#weather').textContent());
  assert.ok(await q.locator('#mirror').isVisible());
  if(screenshots)await q.screenshot({path:screenshots+'/online.png'});
  await q.waitForFunction(()=>document.getElementById('position').textContent.endsWith('/ 2'));
  assert.match(await q.locator('#position').innerText(),/\/ 2$/);
  await p.locator('#exit').click();
  await q.close();
  await p.close();
  const high=await browser.newPage({viewport:{width:1024,height:768}});
  watch(high);
  await high.goto(url,{waitUntil:'networkidle'});
  assert.equal(await high.evaluate(()=>performance.getEntriesByType('resource').some(entry=>entry.name.includes('/src/client/render.ts')||/\/assets\/render-/.test(entry.name))),false,'showroom renderer should stay unloaded before a race');
  await high.locator('#setup-launch').click();
  await high.waitForTimeout(650);
  const drawing=await high.locator('#world').evaluate(canvas=>canvas.width>0&&!!canvas.getContext('webgl2'));
  assert.equal(drawing,true);
  await high.locator('#quality').selectOption('minimum');
  assert.equal(await high.locator('#quality').inputValue(),'minimum');
  if(screenshots)await high.screenshot({path:screenshots+'/reflections.png'});
  await high.close();
  const mobile=await browser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true,deviceScaleFactor:1});
  watch(mobile);
  await mobile.goto(url+'/?quality=low');
  const mobileGestures=await mobile.evaluate(()=>({viewport:document.querySelector('meta[name="viewport"]')?.content,touch:getComputedStyle(document.body).touchAction,select:getComputedStyle(document.body).userSelect,webkitSelect:getComputedStyle(document.body).webkitUserSelect}));
  assert.match(mobileGestures.viewport,/maximum-scale=1/);
  assert.match(mobileGestures.viewport,/user-scalable=no/);
  assert.equal(mobileGestures.touch,'manipulation');
  assert.equal(mobileGestures.select,'none');
  assert.equal(mobileGestures.webkitSelect,'none');
  assert.match(await readFile(new URL('../src/client/style.css',import.meta.url),'utf8'),/-webkit-touch-callout:none/);
  const blockedGestures=await mobile.evaluate(()=>{
    const doubleTap=new MouseEvent('dblclick',{bubbles:true,cancelable:true});document.body.dispatchEvent(doubleTap);
    const selection=new Event('selectstart',{bubbles:true,cancelable:true});document.body.dispatchEvent(selection);
    return {doubleTap:doubleTap.defaultPrevented,selection:selection.defaultPrevented};
  });
  assert.deepEqual(blockedGestures,{doubleTap:true,selection:true});
  await mobile.locator('#online-tab').click();
  assert.equal(await mobile.locator('#room-dialog').isVisible(),false,'online mode should show car selection before the room lobby');
  await mobile.locator('#setup-launch').tap();
  assert.equal(await mobile.locator('#room-dialog').isVisible(),true,'online room lobby should follow the selected car/setup');
  await mobile.locator('#room-dialog').evaluate(dialog=>dialog.close());
  await mobile.locator('#solo-tab').click();
  await mobile.locator('input[name=transmission][value=manual]').check();
  await mobile.locator('#setup-launch').tap();
  await mobile.locator('#touch [data-key=gas]').waitFor();
  assert.ok(await mobile.locator('#touch').isVisible());
  assert.equal(await mobile.locator('#touch [data-key=drift]').count(),0,'mobile HUD should not show a manual drift button');
  assert.ok(await mobile.locator('#gear-controls').isVisible(),'manual shifters should be reachable on a phone');
  const touchAlpha=await mobile.locator('#touch [data-key=gas]').evaluate(button=>Number(getComputedStyle(button).backgroundColor.match(/,\s*([\d.]+)\s*\)$/)?.[1]??1));
  assert.ok(touchAlpha<.9,'touch controls should remain translucent');
  await mobile.locator('#gear-controls [data-key=shiftUp]').tap();
  await mobile.waitForFunction(()=>document.getElementById('gear').textContent==='2',null,{timeout:7000});
  await mobile.close();
  const tablet=await browser.newPage({viewport:{width:820,height:1180},isMobile:true,hasTouch:true,deviceScaleFactor:1});
  watch(tablet);
  await tablet.goto(url+'/?quality=low');
  await tablet.locator('#setup-launch').tap();
  await tablet.locator('#touch [data-key=gas]').waitFor();
  assert.ok(await tablet.locator('#touch').isVisible());
  const touchBounds=await tablet.locator('#touch').boundingBox();
  assert.ok(touchBounds&&touchBounds.x>=0&&touchBounds.x+touchBounds.width<=820,'tablet controls should fit the viewport');
  await tablet.close();
  for(const [width,height] of [[320,568],[844,390],[1180,820]]){
    const device=await browser.newPage({viewport:{width,height},isMobile:true,hasTouch:true,deviceScaleFactor:1});
    watch(device);
    await device.goto(url+'/?quality=low');
    await device.locator('#setup-launch').tap();
    await device.locator('#touch [data-key=gas]').waitFor();
    const layout=await device.evaluate(()=>{
      const rect=(selector)=>{const r=document.querySelector(selector).getBoundingClientRect();return {left:r.left,right:r.right,top:r.top,bottom:r.bottom,width:r.width,height:r.height}};
      const label=document.querySelector('#transmission-label');
      return {view:[innerWidth,innerHeight],touch:rect('#touch'),dash:rect('.dash'),labelFits:label.scrollWidth<=label.clientWidth+2};
    });
    assert.ok(layout.touch.left>=0&&layout.touch.right<=width,'touch controls should fit '+width+'x'+height);
    const overlapX=Math.max(0,Math.min(layout.touch.right,layout.dash.right)-Math.max(layout.touch.left,layout.dash.left));
    const overlapY=Math.max(0,Math.min(layout.touch.bottom,layout.dash.bottom)-Math.max(layout.touch.top,layout.dash.top));
    assert.equal(overlapX*overlapY,0,'touch controls and speed dashboard should not overlap at '+width+'x'+height);
    if(width===844){
      assert.ok(layout.dash.right<=width&&layout.dash.bottom<=height,'phone landscape dashboard must stay in viewport');
      assert.ok(layout.dash.width>=185,'phone landscape dashboard must leave usable room for gear controls');
      assert.equal(layout.labelFits,true,'transmission mode should fit in the phone landscape gear column');
    }
    await device.close();
  }
  assert.deepEqual(errors,[]);
  console.log('Browser smoke passed: five previews, driving, two-player WebSocket UI, SSR, manual mobile shifting, and touch layouts at five phone/tablet aspect ratios including landscape.');
} finally {await browser.close();}
