import {chromium} from 'playwright';
import assert from 'node:assert/strict';
import {mkdir} from 'node:fs/promises';
const browser=await chromium.launch({executablePath:process.env.CHROME_PATH,args:['--enable-unsafe-swiftshader']});
const output=process.env.SCREENSHOT_DIR;
if(output)await mkdir(output,{recursive:true});
try{
  const page=await browser.newPage({viewport:{width:1280,height:720}});
  const errors=[];
  const models=new Set();
  page.on('pageerror',e=>errors.push(e.message));
  page.on('console',msg=>{if(msg.type()==='error')errors.push(msg.text())});
  page.on('response',r=>{
    if(r.status()>=400)errors.push(r.status()+' '+r.url());
    if(r.url().includes('/vehicles/'))models.add(r.url());
  });
  await page.goto(process.env.TEST_URL??'http://localhost:5173',{waitUntil:'networkidle'});
  const courses=page.locator('.route');
  const cars=page.locator('.car-choice');
  assert.equal(await courses.count(),20);
  assert.equal(await cars.count(),28);
  for(let i=0;i<28;i++){
    const course=courses.nth(i%20);
    await course.click();
    await page.locator(`input[name="day"][value="${i%2?'day':'night'}"]`).check();
    await page.selectOption('#quality',['minimum','performance','high','ultra'][i%4]);
    await cars.nth(i).click();
    await page.evaluate(()=>window.scrollTo(0,0));
    await page.waitForTimeout(550);
    assert.equal(await cars.nth(i).getAttribute('aria-pressed'),'true');
    assert.equal(await course.getAttribute('aria-pressed'),'true');
    assert.deepEqual(errors,[]);
    if(output)await page.screenshot({path:output+'/'+i+'.jpg'});
  }
  assert.equal(models.size,25);
  assert.deepEqual(errors,[]);
  console.log('20 course selections, 28 cars including '+models.size+' GLBs, both times and all presets');
}finally{await browser.close()}
