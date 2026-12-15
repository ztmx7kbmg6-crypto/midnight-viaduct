import {selectTime,launchSetup} from './wizard-test-helpers.mjs';
import assert from 'node:assert/strict';
import {mkdir} from 'node:fs/promises';
import {chromium} from 'playwright';

const url=process.env.TEST_URL??'http://127.0.0.1:5173';
const output=process.env.SCREENSHOT_DIR;
const browser=await chromium.launch({executablePath:process.env.CHROME_PATH,args:['--enable-unsafe-swiftshader']});
const errors=[];
if(output)await mkdir(output,{recursive:true});
try{
  const page=await browser.newPage({viewport:{width:1440,height:900}});
  page.on('pageerror',error=>errors.push(error.message));
  page.on('console',message=>{if(message.type()==='error')errors.push(message.text());});
  page.on('response',response=>{if(response.status()>=400)errors.push(`${response.status()} ${response.url()}`);});
  const city=page.waitForResponse(r=>r.url().includes('/city/c1/tile-')&&r.ok());
  await page.goto(url+'/?quality=high',{waitUntil:'networkidle'});

  for(const [time,rain,label] of [
    ['night',false,'night-dry'],['day',false,'day-dry'],
    ['night',true,'night-wet'],['day',true,'day-wet'],
  ]){
    await selectTime(page,time);
    await page.evaluate(wet=>{
      window.__mvRandom=Math.random;
      Math.random=()=>wet?.2:.8;
    },rain);
    await launchSetup(page);await city;
    await page.evaluate(()=>{Math.random=window.__mvRandom;delete window.__mvRandom;});
    await page.waitForFunction(expected=>document.querySelector('#weather').textContent.includes(expected),rain?'WET':'DRY');
    await page.waitForFunction(()=>!document.querySelector('#count').textContent.trim(),null,{timeout:25000});
    await page.waitForTimeout(350);
    assert.equal(await page.locator('#scene-meta b').textContent(),time==='day'?'14:00 JST':'00:42 JST');
    if(output)await page.screenshot({path:`${output}/${label}.png`});
    console.log(label,await page.locator('#weather').textContent(),await page.locator('#scene-meta').innerText());
    await page.locator('#exit').click();
  }
  assert.deepEqual(errors,[]);
  console.log('Four day/night and dry/wet render states loaded without browser or HTTP errors.');
}finally{await browser.close();}
