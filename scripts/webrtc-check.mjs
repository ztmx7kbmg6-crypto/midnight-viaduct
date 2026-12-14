import assert from 'node:assert/strict';
import {chromium} from 'playwright';

const baseUrl=process.env.TEST_URL??'https://ztmx7kbmg6-crypto.github.io/midnight-viaduct/';
const url=Number(process.env.TEST_RAF_THROTTLE_MS??0)>=70?`${baseUrl}${baseUrl.includes('?')?'&':'?'}quality=low`:baseUrl;
const executablePath=process.env.CHROME_PATH;
const browser=await chromium.launch({executablePath,args:['--enable-unsafe-swiftshader']});
const pages=[];
const viewport=Number(process.env.TEST_RAF_THROTTLE_MS??0)>=70?{width:844,height:390}:{width:1280,height:800};
async function readWorkerPulseCount(page){return page.evaluate(()=>new Promise(resolve=>{const worker=window.__rtc.networkWorker;if(!worker){resolve(null);return;}const timeout=setTimeout(()=>{worker.removeEventListener('message',handler);resolve(null);},1500);const handler=event=>{if(event.data?.type==='metrics'){clearTimeout(timeout);worker.removeEventListener('message',handler);resolve(event.data.pulseCount);}};worker.addEventListener('message',handler);worker.postMessage({type:'metrics'});}));}
async function instrument(page){
  await page.addInitScript(frameThrottle=>{
    window.__rtc={channels:[],connections:[],packets:0,sentPoses:0,frames:0,wsPulses:0,workerPulseTotal:0,workerPulseBaseline:0,workerMetricsSamples:0,wsInputs:0,probes:[],wsRtts:[],states:[],roomPhases:[]};
    const raf=window.requestAnimationFrame.bind(window);window.requestAnimationFrame=callback=>raf(time=>{const run=()=>{window.__rtc.frames++;callback(time);};if(frameThrottle>0)setTimeout(run,frameThrottle);else run();});
    const NativeWorker=window.Worker;window.Worker=new Proxy(NativeWorker,{construct(target,args){const worker=Reflect.construct(target,args);window.__rtc.networkWorker=worker;const send=worker.postMessage.bind(worker);worker.postMessage=(data,...rest)=>{if(data?.type==='send'&&data.message?.type==='input')window.__rtc.wsInputs++;return send(data,...rest);};worker.addEventListener('message',event=>{if(event.data?.type==='metrics'){window.__rtc.workerPulseTotal=event.data.pulseCount;window.__rtc.workerMetricsSamples++;return;}if(event.data?.type!=='packet'||!event.data.message)return;const packet=event.data.message;if(packet.type==='room'&&packet.room){window.__rtc.roomPhases.push(packet.room.phase+':'+packet.room.tick);if(Number.isFinite(packet.workerPulseTotal)){window.__rtc.workerPulseTotal=packet.workerPulseTotal;window.__rtc.wsPulses=Math.max(0,packet.workerPulseTotal-window.__rtc.workerPulseBaseline);}if(Number.isFinite(packet.workerRttMs))window.__rtc.wsRtts.push(packet.workerRttMs);}});return worker;}});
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
  },Number(process.env.TEST_RAF_THROTTLE_MS??0));
}
async function setup(page,name){
  await page.goto(url,{waitUntil:'domcontentloaded',timeout:45000});
  await page.locator('#online-tab').click();await page.locator('#setup-launch').click();
  if(Number(process.env.TEST_RAF_THROTTLE_MS??0)>=70)await page.locator('#quality').selectOption('minimum');
  await page.locator('#driver').fill(name);
}
try{
  const host=await browser.newPage({viewport});pages.push(host);await instrument(host);await setup(host,'RTC Host');
  await host.locator('#create').click();await host.waitForFunction(()=>document.getElementById('room-code').textContent.length===6,{timeout:15000});
  const code=await host.locator('#room-code').innerText();
  const guest=await browser.newPage({viewport});pages.push(guest);await instrument(guest);await setup(guest,'RTC Guest');
  await guest.locator('#code').fill(code);await guest.locator('#join').click();
  await Promise.all(pages.map(page=>page.waitForFunction(()=>document.querySelectorAll('#players li').length===2,null,{polling:100,timeout:15000})));
  await Promise.all(pages.map(page=>page.waitForFunction(()=>window.__rtc?.states.includes('open'),null,{polling:100,timeout:25000})));
  await host.locator('#start-room').click();
  await Promise.all(pages.map(page=>page.waitForFunction(()=>document.body.classList.contains('driving'),null,{polling:100,timeout:15000})));
  await Promise.all(pages.map(page=>page.waitForFunction(()=>window.__rtc?.sentPoses>=2&&window.__rtc?.packets>0,null,{polling:100,timeout:30000})));
  await Promise.all(pages.map(page=>page.evaluate(async()=>{const worker=window.__rtc.networkWorker;if(worker)await new Promise(resolve=>{const timeout=setTimeout(resolve,1500);const handler=event=>{if(event.data?.type==='metrics'){clearTimeout(timeout);worker.removeEventListener('message',handler);resolve();}};worker.addEventListener('message',handler);worker.postMessage({type:'metrics'});});window.__rtc.frames=0;window.__rtc.workerPulseBaseline=window.__rtc.workerPulseTotal;window.__rtc.wsPulses=0;window.__rtc.wsInputs=0;window.__rtc.sentPoses=0;window.__rtc.packets=0;window.__rtc.probes=[];window.__rtc.wsRtts=[];})));
  await new Promise(resolve=>setTimeout(resolve,3000));
  const pulseCounts=await Promise.all(pages.map(readWorkerPulseCount));
  await Promise.all(pages.map((page,index)=>page.evaluate(count=>{if(Number.isFinite(count))window.__rtc.wsPulses=Math.max(0,count-window.__rtc.workerPulseBaseline);},pulseCounts[index])));
  const packetDeadline=Date.now()+10000;
  while(Date.now()<packetDeadline){const counts=await Promise.all(pages.map(page=>page.evaluate(()=>window.__rtc.packets)));if(counts.every(count=>count>0))break;await new Promise(resolve=>setTimeout(resolve,150));}
  const result=await Promise.all(pages.map(page=>page.evaluate(async()=>{
    const route=[];for(const pc of window.__rtc.connections){const report=await pc.getStats();let selected;
      for(const stat of report.values())if(stat.type==='transport'&&stat.selectedCandidatePairId)selected=report.get(stat.selectedCandidatePairId);
      if(!selected)for(const stat of report.values())if(stat.type==='candidate-pair'&&stat.state==='succeeded'&&stat.nominated){selected=stat;break;}
      if(selected){const local=report.get(selected.localCandidateId),remote=report.get(selected.remoteCandidateId),rtt=selected.currentRoundTripTime;route.push({rttMs:Number.isFinite(rtt)&&rtt>0?Math.round(rtt*1000):null,local:local?.candidateType,remote:remote?.candidateType});}
    }
    const lowQuantile=values=>{const ordered=[...values].sort((a,b)=>a-b);return ordered.length?Math.round(ordered[Math.floor((ordered.length-1)*.2)]*10)/10:null;};
    const p2pRtt=lowQuantile(window.__rtc.probes),workerRtt=lowQuantile(window.__rtc.wsRtts);
    return {states:window.__rtc.states,packets:window.__rtc.packets,sentPoses:window.__rtc.sentPoses,frames:window.__rtc.frames,wsPulses:window.__rtc.wsPulses,workerMetricsSamples:window.__rtc.workerMetricsSamples,wsInputs:window.__rtc.wsInputs,raceCount:document.getElementById('count')?.textContent,visibility:document.visibilityState,p2pProbeSamples:window.__rtc.probes.length,p2pRttLowQuantileMs:p2pRtt,workerPulseSamples:window.__rtc.wsRtts.length,workerPulseTurnaroundLowQuantileMs:workerRtt,expectedPosePath:p2pRtt===null?'websocket':workerRtt!==null&&p2pRtt>workerRtt*1.2?'websocket':'webrtc',channelCount:window.__rtc.channels.length,route};
  })));
  assert.ok(result.every(row=>row.states.includes('open')&&row.channelCount===1),'P2P DataChannel should be open on both clients');
  const lowFps=Number(process.env.TEST_RAF_THROTTLE_MS??0)>=70?{renderWasThrottled:result.every(row=>row.frames<55),workerMetricsVerified:result.every(row=>row.workerMetricsSamples>=2),workerPulseNear20Hz:result.every(row=>row.wsPulses>=35),inputNear20Hz:result.every(row=>row.wsInputs>=35),peerPoseNear20Hz:result.every(row=>row.sentPoses>=35&&row.packets>=30)}:undefined;
  if(process.env.TEST_REQUIRE_CADENCE==='1')assert.ok(lowFps?.renderWasThrottled&&lowFps.workerMetricsVerified&&lowFps.workerPulseNear20Hz,'dedicated Worker heartbeat cadence target failed: '+JSON.stringify({lowFps,result}));
  console.log(JSON.stringify({ok:result.every(row=>row.states.includes('open')&&row.packets>0),route:'public Worker signaling + direct WebRTC DataChannel',binaryPoseReceived:result.every(row=>row.packets>0),lowFps,result}));
}catch(error){const diagnostic=await Promise.all(pages.map(page=>page.evaluate(()=>({url:location.href,bodyClass:document.body.className,roomCode:document.getElementById('room-code')?.textContent,players:document.querySelectorAll('#players li').length,notice:document.getElementById('notice')?.textContent,states:window.__rtc?.states,roomPhases:window.__rtc?.roomPhases?.slice(-8),frames:window.__rtc?.frames,wsPulses:window.__rtc?.wsPulses,sentPoses:window.__rtc?.sentPoses,packets:window.__rtc?.packets})).catch(()=>({pageClosed:true}))));console.error(JSON.stringify({diagnostic}));throw error;}finally{for(const page of pages)await page.close();await browser.close();}
