import assert from 'node:assert/strict';
import {chromium} from 'playwright';

const url=process.env.TEST_URL??'https://ztmx7kbmg6-crypto.github.io/midnight-viaduct/';
const executablePath=process.env.CHROME_PATH;
const browser=await chromium.launch({executablePath,args:['--enable-unsafe-swiftshader']});
const pages=[];
async function instrument(page){
  await page.addInitScript(()=>{
    window.__rtc={channels:[],packets:0,states:[]};
    const Native=window.RTCPeerConnection;if(!Native)return;
    const watch=(channel)=>{
      window.__rtc.channels.push(channel);
      channel.addEventListener('open',()=>window.__rtc.states.push('open'));
      channel.addEventListener('message',event=>{if(event.data instanceof ArrayBuffer&&event.data.byteLength===36)window.__rtc.packets++;});
    };
    window.RTCPeerConnection=new Proxy(Native,{construct(target,args){
      const pc=Reflect.construct(target,args);pc.addEventListener('datachannel',event=>watch(event.channel));
      const create=pc.createDataChannel.bind(pc);pc.createDataChannel=(...parameters)=>{const channel=create(...parameters);watch(channel);return channel;};
      pc.addEventListener('connectionstatechange',()=>window.__rtc.states.push(pc.connectionState));return pc;
    }});
  });
}
async function setup(page,name){
  await page.goto(url,{waitUntil:'domcontentloaded',timeout:45000});
  await page.locator('#online-tab').click();await page.locator('#setup-launch').click();
  await page.locator('#driver').fill(name);
}
try{
  const host=await browser.newPage({viewport:{width:1280,height:800}});pages.push(host);await instrument(host);await setup(host,'RTC Host');
  await host.locator('#create').click();await host.waitForFunction(()=>document.getElementById('room-code').textContent.length===6,{timeout:15000});
  const code=await host.locator('#room-code').innerText();
  const guest=await browser.newPage({viewport:{width:1280,height:800}});pages.push(guest);await instrument(guest);await setup(guest,'RTC Guest');
  await guest.locator('#code').fill(code);await guest.locator('#join').click();
  await Promise.all(pages.map(page=>page.waitForFunction(()=>document.querySelectorAll('#players li').length===2,{timeout:15000})));
  await Promise.all(pages.map(page=>page.waitForFunction(()=>window.__rtc?.states.includes('open'),{timeout:25000})));
  await host.locator('#start-room').click();
  await Promise.all(pages.map(page=>page.waitForFunction(()=>document.body.classList.contains('driving'),{timeout:15000})));
  await Promise.all(pages.map(page=>page.waitForFunction(()=>window.__rtc.packets>0,{timeout:10000})));
  const result=await Promise.all(pages.map(page=>page.evaluate(()=>({states:window.__rtc.states,packets:window.__rtc.packets,channelCount:window.__rtc.channels.length}))));
  assert.ok(result.every(row=>row.packets>0));console.log(JSON.stringify({ok:true,route:'public Worker signaling + direct WebRTC DataChannel',result}));
}finally{for(const page of pages)await page.close();await browser.close();}
