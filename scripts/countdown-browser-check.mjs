import assert from 'node:assert/strict';
import {chromium} from 'playwright';

const url=process.env.TEST_URL??'http://127.0.0.1:5173';
const browser=await chromium.launch({executablePath:process.env.CHROME_PATH,args:['--enable-unsafe-swiftshader']});
const pages=[];
function observeCountdown(page){
  return page.evaluate(()=>{
    const element=document.getElementById('count');
    let plans=[];let armedAt=0;
    const inspect=()=>{
      if(!element.classList.contains('wall-clock-countdown'))return;
      if(!element.querySelector('span'))return;
      plans=[];
      armedAt=Date.now();
      for(const span of element.querySelectorAll('span'))plans.push({value:span.textContent,delay:getComputedStyle(span).animationDelay,duration:getComputedStyle(span).animationDuration});
      window.__countdownPlan=plans;
    };
    new MutationObserver(inspect).observe(element,{attributes:true,attributeFilter:['class'],childList:true,subtree:true});
    inspect();
    window.__countdownPlan=plans;
    window.__countdownArmedAt=()=>armedAt;
  });
}
async function selectOnline(page,name){
  await page.goto(url+'/?quality=minimum',{waitUntil:'networkidle'});
  await page.locator('#online-tab').click();
  await page.locator('#setup-launch').click();
  await page.locator('#room-dialog').waitFor({state:'visible',timeout:15000});
  await page.locator('#driver').fill(name);
}
async function waitUntil(condition,label,timeout=15000){
  const stop=Date.now()+timeout;
  while(Date.now()<stop){if(await condition())return;await new Promise(resolve=>setTimeout(resolve,40));}
  throw new Error('Timed out waiting for '+label);
}
try{
  const slow=await browser.newPage({viewport:{width:1280,height:800}});pages.push(slow);
  const slowCdp=await slow.context().newCDPSession(slow);
  await slowCdp.send('Emulation.setCPUThrottlingRate',{rate:2});
  const fast=await browser.newPage({viewport:{width:1280,height:800}});pages.push(fast);
  for(const [name,page] of [['slow',slow],['fast',fast]]){
    page.on('pageerror',error=>console.error(name+' pageerror',error.message));
    page.on('console',message=>{if(message.type()==='error')console.error(name+' console',message.text());});
  }
  await Promise.all([selectOnline(slow,'Slow device'),selectOnline(fast,'Fast device')]);
  await slow.locator('#create').click();
  await slow.waitForFunction(()=>document.getElementById('room-code')?.textContent.length===6);
  const code=await slow.locator('#room-code').innerText();
  await fast.locator('#code').fill(code);
  await fast.locator('#join').click();
  await waitUntil(async()=>await slow.locator('#players li').count()===2&&await fast.locator('#players li').count()===2,'both players in lobby');
  await Promise.all([observeCountdown(slow),observeCountdown(fast)]);
  await slow.locator('#start-room').click();
  await Promise.all([
    slow.waitForFunction(()=>document.body.classList.contains('driving'),null,{timeout:30000}),
    fast.waitForFunction(()=>document.body.classList.contains('driving'),null,{timeout:30000})
  ]);
  for(const page of pages){
    try{await page.waitForFunction(()=>window.__countdownPlan.length===4,null,{timeout:35000});}
    catch(error){console.error('countdown diagnostics',await page.evaluate(()=>({plan:window.__countdownPlan,roomDialog:document.getElementById('room-dialog')?.open,status:document.getElementById('startup-status')?.innerText,count:document.getElementById('count')?.innerText,roomCode:document.getElementById('room-code')?.innerText})));throw error;}
  }
  const plans=await Promise.all(pages.map(page=>page.evaluate(()=>({plan:window.__countdownPlan,armedAt:window.__countdownArmedAt()}))));
  const plannedStarts=plans.map(({plan,armedAt})=>{
    assert.equal(plan.length,4,'all three numerals and GO must be independently compositor timed');
    assert.ok(parseFloat(plan[0].delay)>-.5,'both clients must arm their countdown compositor before the first numeral has mostly elapsed');
    for(let i=1;i<plan.length;i++)assert.ok(Math.abs(parseFloat(plan[i].delay)-parseFloat(plan[i-1].delay)-1)<.001,'each display slot must be exactly one second apart');
    return armedAt+parseFloat(plan[0].delay)*1000+3000;
  });
  const startSpread=Math.abs(plannedStarts[0]-plannedStarts[1]);
  assert.ok(startSpread<500,'both countdown animations should target the same wall-clock start; got '+startSpread+'ms');
  console.log(JSON.stringify({ok:true,cpuThrottle:2,sharedStartSpreadMs:startSpread,plans}));
}finally{
  await Promise.all(pages.map(page=>page.close().catch(()=>{})));
  await browser.close();
}
