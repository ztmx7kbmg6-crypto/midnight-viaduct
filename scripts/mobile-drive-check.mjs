import {openCar,openCourse,launchSetup} from './wizard-test-helpers.mjs';
import assert from 'node:assert/strict';
import {mkdir} from 'node:fs/promises';
import {chromium} from 'playwright';

const browser=await chromium.launch({executablePath:process.env.CHROME_PATH,args:['--enable-unsafe-swiftshader']});
const output=process.env.SCREENSHOT_DIR;
if(output)await mkdir(output,{recursive:true});
const url=process.env.TEST_URL??'http://127.0.0.1:5173';
const reports=[];
try{
  const devices=[
    {name:'phone-landscape',width:844,height:390},
    {name:'tablet-landscape',width:1180,height:820},
  ].filter(device=>!process.env.TEST_DEVICE||process.env.TEST_DEVICE===device.name);
  assert.ok(devices.length,'TEST_DEVICE did not match a supported viewport');
  for(const device of devices){
    const context=await browser.newContext({viewport:{width:device.width,height:device.height},isMobile:true,hasTouch:true,deviceScaleFactor:1});
    const page=await context.newPage();
    page.setDefaultTimeout(12000);
    const errors=[];
    page.on('pageerror',error=>errors.push(error.message));
    page.on('console',message=>{if(message.type()==='error')errors.push(message.text());});
    page.on('response',response=>{if(response.status()>=400)errors.push(`${response.status()} ${response.url()}`);});
    await page.goto(url+'/?quality=minimum',{waitUntil:'networkidle'});
    await openCar(page);await page.locator('[data-car="5"]').click();await openCourse(page);
    await page.locator('.route[data-id="b"]').click();
    const compactVehicle=page.waitForResponse(response=>response.url().endsWith('/vehicles/minimum/g500.glb'),{timeout:30000});
    await launchSetup(page);
    assert.equal((await compactVehicle).status(),200,`${device.name}: minimum G500 LOD should load`);
    const gas=page.locator('#touch [data-key="gas"]');
    const steering=page.locator('#steering-pad');
    await gas.waitFor({state:'visible'});
    await page.waitForFunction(()=>document.getElementById('count')?.textContent==='',null,{timeout:15000});
    assert.ok(await page.locator('#mirror').isVisible(),`${device.name}: rear-view mirror should be visible`);
    assert.equal(await page.locator('#gear-controls').isVisible(),false,`${device.name}: the selected automatic transmission should hide manual shifters`);
    const viewport=await page.evaluate(()=>({width:innerWidth,height:innerHeight}));
    assert.ok(viewport.width>viewport.height,`${device.name}: expected landscape viewport`);
    const controls=await page.locator('#touch').boundingBox();
    const dash=await page.locator('.dash').boundingBox();
    assert.ok(controls&&dash&&controls.x>=0&&controls.y>=0&&controls.x+controls.width<=device.width&&controls.y+controls.height<=device.height,`${device.name}: touch controls must stay in the viewport`);
    const overlapX=Math.max(0,Math.min(controls.x+controls.width,dash.x+dash.width)-Math.max(controls.x,dash.x));
    const overlapY=Math.max(0,Math.min(controls.y+controls.height,dash.y+dash.height)-Math.max(controls.y,dash.y));
    assert.equal(overlapX*overlapY,0,`${device.name}: touch controls must not cover the instrument panel`);

    const cdp=await context.newCDPSession(page);
    const touchHold=async(locator,id,duration)=>{
      const box=await locator.boundingBox();
      assert.ok(box,`${device.name}: touch target has a visible box`);
      const x=box.x+box.width*(locator===gas?0.5:0.82),y=box.y+box.height/2;
      await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x,y,id,radiusX:3,radiusY:3,force:1}]});
      await page.waitForFunction(selector=>document.querySelector(selector)?.classList.contains('pressed'),locator===gas?'#touch [data-key="gas"]':'#steering-pad');
      await page.waitForTimeout(duration);
      const steeringValue=locator===gas?undefined:Number(await locator.getAttribute('aria-valuenow'));
      await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
      await page.waitForFunction(selector=>!document.querySelector(selector)?.classList.contains('pressed'),locator===gas?'#touch [data-key="gas"]':'#steering-pad');
      return steeringValue;
    };
    await touchHold(gas,8,6500);
    const speedKmh=Number(await page.locator('#speed').textContent());
    assert.ok(speedKmh>150,`${device.name}: mobile high-speed input should exceed 150 km/h, measured ${speedKmh}`);
    const steerDuring=await touchHold(steering,8,160);
    assert.ok(steerDuring>20,`${device.name}: horizontal steering slider should produce a continuous right input`);
    const frameStats=await page.evaluate(async()=>{
      const frame=()=>new Promise(resolve=>requestAnimationFrame(resolve));
      for(let i=0;i<12;i++)await frame();
      let previous=await frame();
      const times=[];
      for(let i=0;i<45;i++){const now=await frame();times.push(now-previous);previous=now;}
      times.sort((a,b)=>a-b);
      return {fps:Math.round(45000/times.reduce((sum,time)=>sum+time,0)),p95FrameMs:Math.round(times[42]*10)/10};
    });
    const gpu=await page.evaluate(()=>{
      const gl=document.querySelector('#world').getContext('webgl2');
      const ext=gl.getExtension('WEBGL_debug_renderer_info');
      return ext?gl.getParameter(ext.UNMASKED_RENDERER_WEBGL):gl.getParameter(gl.RENDERER);
    });
    if(!/SwiftShader/i.test(gpu)){
      assert.ok(frameStats.fps>=30,`${device.name}: accelerated GPU should sustain 30 fps, measured ${frameStats.fps}`);
      assert.ok(frameStats.p95FrameMs<=33.4,`${device.name}: p95 frame time should remain under 33.4 ms`);
    }
    const report={device:device.name,speedKmh,gear:await page.locator('#gear').textContent(),weather:await page.locator('#weather').textContent(),preset:await page.locator('#quality').inputValue(),...frameStats,gpu};
    assert.deepEqual(errors,[],`${device.name}: browser errors`);
    reports.push(report);
    if(output)await page.screenshot({path:`${output}/${device.name}.png`});
    await context.close();
  }
  console.log('Landscape touch drive passed:',JSON.stringify(reports));
}finally{await browser.close();}
