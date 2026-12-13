import {chromium} from 'playwright';
import assert from 'node:assert/strict';
const browser=await chromium.launch({executablePath:process.env.CHROME_PATH,args:['--enable-unsafe-swiftshader']});
try{
  const page=await browser.newPage({viewport:{width:1280,height:720}});
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  page.on('console',m=>{if(m.type()==='error')errors.push(m.text())});
  await page.addInitScript(()=>{
    window.draws=0;
    const proto=WebGL2RenderingContext.prototype;
    for(const name of ['drawArrays','drawElements','drawArraysInstanced','drawElementsInstanced']){
      const draw=proto[name];
      proto[name]=function(...args){window.draws++;return draw.apply(this,args)};
    }
  });
  await page.goto((process.env.TEST_URL??'http://localhost:5173')+'/?quality=low',{waitUntil:'networkidle'});
  await page.evaluate(()=>{window.__nativeRandom=Math.random;Math.random=()=>.2;});
  console.log(await page.evaluate(()=>{
    const gl=document.querySelector('#world').getContext('webgl2');
    const debug=gl.getExtension('WEBGL_debug_renderer_info');
    return gl.getParameter(debug?debug.UNMASKED_RENDERER_WEBGL:gl.RENDERER);
  }));
  await page.selectOption('#day',process.env.TIME_OF_DAY??'night');
  await page.click('#launch');
  await page.evaluate(()=>{Math.random=window.__nativeRandom;delete window.__nativeRandom;});
  const weather=await page.locator('#weather').textContent();
  assert.match(weather,/WET/,'Benchmark should exercise the overcast wet-road rendering path');
  await page.keyboard.down('KeyW');
  await page.waitForFunction(()=>Number(document.querySelector('#speed').textContent)>0);
  const samples={};
  for(const quality of ['performance','high','ultra']){
    await page.selectOption('#quality',quality);
    await page.waitForTimeout(350);
    const sample=await page.evaluate(async ()=>{
      const frame=()=>new Promise(resolve=>requestAnimationFrame(resolve));
      for(let i=0;i<10;i++)await frame();
      let previous=await frame();
      const durations=[],calls=[];
      for(let i=0;i<40;i++){
        window.draws=0;
        const now=await frame();
        durations.push(now-previous);
        calls.push(window.draws);
        previous=now;
      }
      const average=durations.reduce((a,b)=>a+b)/durations.length;
      durations.sort((a,b)=>a-b);
      calls.sort((a,b)=>a-b);
      return {fps:Math.round(10000/average)/10,medianMs:Math.round(durations[20]),p95Ms:Math.round(durations[37]),drawCalls:calls[20],peak:calls.at(-1)};
    });
    samples[quality]=sample;
    console.log(quality,sample);
  }
  assert.ok(samples.high.drawCalls>samples.performance.drawCalls*1.3,'Wet-road SSR should add reflection draw calls in HIGH');
  assert.ok(samples.ultra.drawCalls>samples.performance.drawCalls*1.3,'Wet-road SSR should add reflection draw calls in ULTRA');
  assert.deepEqual(errors,[]);
}finally{await browser.close()}
