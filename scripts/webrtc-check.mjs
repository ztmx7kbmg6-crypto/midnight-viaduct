import assert from 'node:assert/strict';
import {chromium} from 'playwright';

const url=process.env.TEST_URL??'https://ztmx7kbmg6-crypto.github.io/midnight-viaduct/';
const executablePath=process.env.CHROME_PATH;
const browser=await chromium.launch({executablePath,args:['--enable-unsafe-swiftshader']});
const pages=[];
async function instrument(page){
  await page.addInitScript(()=>{
    window.__rtc={channels:[],connections:[],packets:0,sentPoses:0,frames:0,probes:[],states:[]};
    const raf=window.requestAnimationFrame.bind(window);window.requestAnimationFrame=callback=>raf(time=>{window.__rtc.frames++;callback(time);});
    const Native=window.RTCPeerConnection;if(!Native)return;
    const watch=(channel)=>{
      window.__rtc.channels.push(channel);
      const send=channel.send.bind(channel);channel.send=data=>{if(data instanceof ArrayBuffer&&data.byteLength===36)window.__rtc.sentPoses++;return send(data);};
      channel.addEventListener('open',()=>window.__rtc.states.push('open'));
      channel.addEventListener('message',event=>{if(!(event.data instanceof ArrayBuffer))return;if(event.data.byteLength===36)window.__rtc.packets++;if(event.data.byteLength===10){const view=new DataView(event.data);if(view.getUint8(0)===0xa7&&view.getUint8(1)===1){const rtt=performance.now()-view.getFloat64(2,true);if(Number.isFinite(rtt)&&rtt>0&&rtt<10000)window.__rtc.probes.push(rtt);}}});
    };
    window.RTCPeerConnection=new Proxy(Native,{construct(target,args){
      const pc=Reflect.construct(target,args);window.__rtc.connections.push(pc);pc.addEventListener('datachannel',event=>watch(event.channel));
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
  await Promise.all(pages.map(page=>page.waitForFunction(()=>document.querySelectorAll('#players li').length===2,null,{polling:100,timeout:15000})));
  await Promise.all(pages.map(page=>page.waitForFunction(()=>window.__rtc?.states.includes('open'),null,{polling:100,timeout:25000})));
  await host.locator('#start-room').click();
  await Promise.all(pages.map(page=>page.waitForFunction(()=>document.body.classList.contains('driving'),null,{polling:100,timeout:15000})));
  await Promise.all(pages.map(page=>page.waitForFunction(()=>document.body.classList.contains('driving')&&document.getElementById('clock')?.textContent!=='00:00.000',null,{polling:100,timeout:20000})));
  const packetDeadline=Date.now()+10000;
  while(Date.now()<packetDeadline){const counts=await Promise.all(pages.map(page=>page.evaluate(()=>window.__rtc.packets)));if(counts.every(count=>count>0))break;await new Promise(resolve=>setTimeout(resolve,150));}
  const result=await Promise.all(pages.map(page=>page.evaluate(async()=>{
    const route=[];for(const pc of window.__rtc.connections){const report=await pc.getStats();let selected;
      for(const stat of report.values())if(stat.type==='transport'&&stat.selectedCandidatePairId)selected=report.get(stat.selectedCandidatePairId);
      if(!selected)for(const stat of report.values())if(stat.type==='candidate-pair'&&stat.state==='succeeded'&&stat.nominated){selected=stat;break;}
      if(selected){const local=report.get(selected.localCandidateId),remote=report.get(selected.remoteCandidateId),rtt=selected.currentRoundTripTime;route.push({rttMs:Number.isFinite(rtt)&&rtt>0?Math.round(rtt*1000):null,local:local?.candidateType,remote:remote?.candidateType});}
    }
    const ordered=[...window.__rtc.probes].sort((a,b)=>a-b),lowQuantile=ordered.length?ordered[Math.floor((ordered.length-1)*.2)]:null;
    return {states:window.__rtc.states,packets:window.__rtc.packets,sentPoses:window.__rtc.sentPoses,frames:window.__rtc.frames,raceCount:document.getElementById('count')?.textContent,visibility:document.visibilityState,probeSamples:ordered.length,probeRttLowQuantileMs:lowQuantile===null?null:Math.round(lowQuantile*10)/10,channelCount:window.__rtc.channels.length,route};
  })));
  assert.ok(result.every(row=>row.states.includes('open')&&row.channelCount===1),'P2P DataChannel should be open on both clients');
  console.log(JSON.stringify({ok:true,route:'public Worker signaling + direct WebRTC DataChannel',binaryPoseReceived:result.every(row=>row.packets>0),result}));
}finally{for(const page of pages)await page.close();await browser.close();}
