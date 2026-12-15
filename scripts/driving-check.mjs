import {openCourse,selectTime,launchSetup} from './wizard-test-helpers.mjs';
import {chromium} from 'playwright';
import assert from 'node:assert/strict';
import {mkdir} from 'node:fs/promises';
const out=process.env.SCREENSHOT_DIR??'/tmp/mv-driving';
await mkdir(out,{recursive:true});
const browser=await chromium.launch({executablePath:process.env.CHROME_PATH,args:['--enable-unsafe-swiftshader']});
try{
 const page=await browser.newPage({viewport:{width:1280,height:720}});
 const errors=[];
 page.on('pageerror',e=>{errors.push(e.message);console.error(e.message)});
 page.on('console',msg=>{if(msg.type()==='error'){console.error(msg.text().slice(0,340));errors.push(msg.text())}});
 await page.goto(process.env.TEST_URL??'http://localhost:5173',{waitUntil:'networkidle'});
 for(const [id,day,wet] of [['c1','day',false],['iroha','day',true],['daikoku','night',true]]){
   await openCourse(page);await page.click('.route[data-id="'+id+'"]');
   await selectTime(page,day);
   await page.evaluate(wet=>{
     const old=Math.random;let count=0;
     Math.random=()=>{if(++count===1){Math.random=old;return wet?.12:.9}return old()};

   },wet);
   await launchSetup(page);
   await page.keyboard.down('ArrowUp');
   await page.waitForFunction(()=>document.getElementById('count').textContent===''&&Number(document.getElementById('speed').textContent)>30,null,{timeout:18000});
   await page.waitForTimeout(520);
   await page.keyboard.up('ArrowUp');
   assert.match(await page.innerText('#weather'),wet?/WET/:/DRY/);
   console.log(id,await page.innerText('#weather'),await page.locator('#rivals span').allTextContents());
   assert.equal(await page.locator('#rivals span').count(),4);
   await page.screenshot({path:out+'/'+id+'.jpg',quality:92});
   await page.click('#exit');
 }
 assert.deepEqual(errors,[]);
}finally{await browser.close()}
