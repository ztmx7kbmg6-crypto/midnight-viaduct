import assert from 'node:assert/strict';
import {chromium} from 'playwright';

const baseUrl=process.env.TEST_URL??'https://ztmx7kbmg6-crypto.github.io/midnight-viaduct/';
const testUrl=new URL(baseUrl);if(Number(process.env.TEST_RAF_THROTTLE_MS??0)>=70)testUrl.searchParams.set('quality','low');testUrl.searchParams.set('netdebug','1');const url=testUrl.href;
const executablePath=process.env.CHROME_PATH;
const browserArgs=process.env.TEST_USE_HARDWARE_GPU==='1'?[]:['--enable-unsafe-swiftshader'];
// Intercepted worker scripts have an opaque address space in Chromium.
// Allow their loopback socket only for the local impairment test.
if(process.env.TEST_WS_IMPAIRMENT==='1'&&['localhost','127.0.0.1','[::1]'].includes(testUrl.hostname))
  browserArgs.push('--disable-features=LocalNetworkAccessChecks');
const browser=await chromium.launch({executablePath,args:browserArgs});
const pages=[];
const clientCount=Math.max(2,Math.min(5,Math.trunc(Number(process.env.TEST_CLIENT_COUNT??2))||2));
const viewport=Number(process.env.TEST_RAF_THROTTLE_MS??0)>=70?{width:844,height:390}:{width:1280,height:800};
const startTimeout=Number(process.env.TEST_START_TIMEOUT_MS??65000);
async function instrument(page){
  if(process.env.TEST_BROWSER_DEBUG==='1'){
    page.on('pageerror',error=>console.error('page error:',error.message));
    page.on('console',message=>{if(message.type()==='error')console.error('console:',message.text());});
    page.on('websocket',socket=>socket.on('socketerror',error=>console.error('socket error:',error)));
  }
  if(process.env.TEST_WS_IMPAIRMENT==='1')await page.route('**/network.worker-*.js',async route=>{
    const response=await route.fetch(),source=await response.text();
    // Delay the actual worker's incoming frames, keeping WebSocket order.
    // Do not disturb lobby or connection control messages.
    const hook=`(()=>{
      const Native=WebSocket;
      class ImpairedSocket extends Native{
        addEventListener(type,listener,options){
          if(type!=='message')return super.addEventListener(type,listener,options);
          let first=0,index=0,delivery=0,blackholed=0,dropped=0,resumed=false;
          return super.addEventListener(type,event=>{
            const binary=event.data instanceof ArrayBuffer;
            let raceRoom=false;
            if(typeof event.data==='string')try{raceRoom=JSON.parse(event.data)?.room?.phase==='race';}catch{}
            if(binary&&!first)first=performance.now();
            if(!first||(!binary&&!raceRoom)){listener.call(this,event);return;}
            const now=performance.now(),age=now-first;
            if(age>=1200&&age<2000){blackholed++;return;}
            if(binary&&++index%7===0){dropped++;return;}
            if(age>=2000&&!resumed){resumed=true;self.postMessage({type:'test-ws-impairment',blackholed,dropped,resumed});}
            const delay=[8,42,17,65,12,30][index%6];
            delivery=Math.max(now+delay,delivery+.01);
            setTimeout(()=>listener.call(this,event),delivery-now);
          },options);
        }
      }
      self.WebSocket=ImpairedSocket;
    })();\n`;
    await route.fulfill({response,body:hook+source});
  });
  await page.route('**/physics.worker-*.js',async route=>{
    const response=await route.fetch();const source=await response.text();
    const delay=Number(process.env.TEST_RTC_DELAY_MS??0),jitter=Number(process.env.TEST_RTC_JITTER_MS??0),loss=Math.max(0,Math.min(1,Number(process.env.TEST_RTC_LOSS_RATE??0))),blackout=Number(process.env.TEST_RTC_BLACKOUT_MS??0),seed=0x51f15e+(pages.indexOf(page)+1)*0x10001;
    if(delay<=0&&jitter<=0&&loss<=0&&blackout<=0){await route.fulfill({response});return;}
    const hook=`(()=>{
      let seed=${seed}>>>0;const random=()=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed/4294967296};
      const stats={delayMs:${delay},jitterMs:${jitter},lossRate:${loss},blackoutMs:${blackout},delayed:0,dropped:0,blackholed:0,resumedPackets:0,blackoutUntil:0,lastPoseAt:0,poseGaps:[]};
      const proto=RTCDataChannel.prototype,send=proto.send;
      proto.send=function(payload){if(payload instanceof ArrayBuffer&&payload.byteLength===36){const now=performance.now();if(now<stats.blackoutUntil){stats.blackholed++;return}if(stats.blackoutUntil&&now>=stats.blackoutUntil)stats.resumedPackets++;if(random()<stats.lossRate){stats.dropped++;return}const wait=Math.max(0,stats.delayMs+(random()*2-1)*stats.jitterMs);if(wait>0){stats.delayed++;const copy=payload.slice(0);setTimeout(()=>{if(this.readyState==='open')send.call(this,copy)},wait);return}}return send.call(this,payload)};
      const owner=self;let descriptor;for(let p=owner;p&&!descriptor;p=Object.getPrototypeOf(p))descriptor=Object.getOwnPropertyDescriptor(p,'onmessage');
      if(descriptor?.set){let assigned;Object.defineProperty(owner,'onmessage',{configurable:true,get:()=>assigned,set:handler=>{assigned=function(event){if(event.data?.type==='test-blackout'){stats.blackoutUntil=performance.now()+Math.max(100,Math.min(5000,Number(event.data.durationMs)||1000));owner.postMessage({type:'test-blackout-ack',durationMs:stats.blackoutMs,until:stats.blackoutUntil})}return handler.call(owner,event)};descriptor.set.call(owner,assigned)}})}
      const post=owner.postMessage.bind(owner);owner.postMessage=function(message,...args){if(message&&message.type==='peer-pose'){const now=performance.now();if(stats.lastPoseAt){stats.poseGaps.push(now-stats.lastPoseAt);if(stats.poseGaps.length>100)stats.poseGaps.shift()}stats.lastPoseAt=now}if(message&&message.type==='peer-metrics'){const gaps=[...stats.poseGaps].sort((a,b)=>a-b);message.testRtcImpairment={delayMs:stats.delayMs,jitterMs:stats.jitterMs,lossRate:stats.lossRate,blackoutMs:stats.blackoutMs,delayed:stats.delayed,dropped:stats.dropped,blackholed:stats.blackholed,resumedPackets:stats.resumedPackets,poseGapP90Ms:gaps.length?Math.round(gaps[Math.floor((gaps.length-1)*.9)]*10)/10:null,poseGapMaxMs:gaps.length?Math.round(gaps.at(-1)*10)/10:null,poseGapSamples:gaps.length}}return post(message,...args)}
    })();\n`;
    await route.fulfill({response,body:hook+source});
  });
  await page.addInitScript(options=>{
    const {frameThrottle,dropFirstDisplayReady,disableRtc,rtcDelayMs,rtcJitterMs,rtcLossRate,rtcBlackoutMs}=options;
    window.__rtc={channels:[],connections:[],packets:0,sentPoses:0,workerSentTotal:0,workerReceivedTotal:0,workerSentBaseline:0,workerReceivedBaseline:0,workerMetricsAt:0,workerMetricsBaselineAt:0,workerChannelCount:0,transferredChannels:new WeakSet(),frames:0,wsPulses:0,workerPulseTotal:0,workerPulseBaseline:0,workerPulseAt:0,workerPulseBaselineAt:0,workerInputTotal:0,workerInputBaseline:0,workerInputAt:0,workerInputBaselineAt:0,wsInputs:0,probes:[],wsRtts:[],serverSamples:[],states:[],roomPhases:[],roomTrace:[],remoteSnapshots:[],displayReadyCommands:[],peerContacts:[],rtcBlackoutCommands:[],rtcBlackoutAcks:[],errors:[],rtcImpairment:{delayMs:rtcDelayMs,jitterMs:rtcJitterMs,lossRate:rtcLossRate,blackoutMs:rtcBlackoutMs,delayed:0,dropped:0,blackholed:0,resumedPackets:0}};
    addEventListener('error',event=>window.__rtc.errors.push(String(event.message)));
    addEventListener('unhandledrejection',event=>window.__rtc.errors.push(String(event.reason)));
    const raf=window.requestAnimationFrame.bind(window);window.requestAnimationFrame=callback=>raf(time=>{const run=()=>{window.__rtc.frames++;callback(time);};if(frameThrottle>0)setTimeout(run,frameThrottle);else run();});
    const NativeWorker=window.Worker;window.Worker=new Proxy(NativeWorker,{construct(target,args){const worker=Reflect.construct(target,args),url=String(args[0]);if(url.includes('physics.worker')){window.__rtc.physicsWorker=worker;return worker;}if(!url.includes('network.worker'))return worker;window.__rtc.networkWorker=worker;const send=worker.postMessage.bind(worker);worker.postMessage=(data,...rest)=>{if(data?.type==='send'&&data.message?.type==='input')window.__rtc.wsInputs++;if(data?.type==='send'&&data.message?.type==='display-ready'){if(dropFirstDisplayReady&&!window.__rtc.droppedDisplayReady){window.__rtc.droppedDisplayReady=true;return;}window.__rtc.displayReadyCommands.push({startAt:data.message.startAt,at:Date.now()});}return send(data,...rest);};worker.addEventListener('message',event=>{if(event.data?.type==='test-ws-impairment'){window.__rtc.wsImpairment=event.data;return;}if(event.data?.type!=='packet'||!event.data.message)return;const packet=event.data.message;if(packet.type==='hello')window.__rtc.playerId=packet.id;if(packet.room){window.__rtc.players=packet.room.players;window.__rtc.roomPhases.push(packet.room.phase+':'+packet.room.tick);const other=packet.room.players?.find(p=>p.id!==window.__rtc.playerId);if(other&&packet.room.phase==='race')window.__rtc.remoteSnapshots.push({at:performance.now(),tick:packet.room.tick,s:other.state.s,speed:other.state.speed});window.__rtc.roomTrace.push({phase:packet.room.phase,deadline:packet.room.prepareDeadlineAt,startAt:packet.room.startAt,players:packet.room.players?.map(p=>({name:p.name,ready:p.ready,synced:p.synced,displayReady:p.displayReady})),serverNow:packet.serverNow});if(window.__rtc.roomTrace.length>40)window.__rtc.roomTrace.shift();if(Number.isFinite(packet.workerPulseTotal)){window.__rtc.workerPulseTotal=packet.workerPulseTotal;window.__rtc.workerPulseAt=performance.now();window.__rtc.wsPulses=Math.max(0,packet.workerPulseTotal-window.__rtc.workerPulseBaseline);}if(Number.isFinite(packet.workerInputTotal)){window.__rtc.workerInputTotal=packet.workerInputTotal;window.__rtc.workerInputAt=performance.now();window.__rtc.wsInputs=Math.max(0,packet.workerInputTotal-window.__rtc.workerInputBaseline);}if(Number.isFinite(packet.workerRttMs)){window.__rtc.wsRtts.push(packet.workerRttMs);window.__rtc.serverSamples.push({rtt:packet.workerRttMs,work:packet.serverWorkMs,stages:packet.serverStagesMs});}}});return worker;}});
    const WorkerWithNetworkHooks=window.Worker;window.Worker=new Proxy(WorkerWithNetworkHooks,{construct(target,args){const worker=Reflect.construct(target,args);if(!String(args[0]).includes('physics.worker'))return worker;const post=worker.postMessage.bind(worker);worker.postMessage=(data,transfer)=>{const channel=data?.type==='peer-channel'?data.channel:null;if(data?.type==='test-blackout')window.__rtc.rtcBlackoutCommands.push(performance.now());const result=post(data,transfer);if(channel){window.__rtc.transferredChannels.add(channel);window.__rtc.workerChannelCount++;}return result;};worker.addEventListener('message',event=>{const m=event.data;if(m?.type==='state')window.__rtc.localState=m.state;if(m?.type==='peer-contact-predicted')window.__rtc.peerContacts.push({seq:m.seq,at:m.at});if(m?.type==='peer-channel-state'&&m.state==='open')window.__rtc.states.push('open');if(m?.type==='peer-rtt')window.__rtc.probes.push(m.rtt);if(m?.type==='test-blackout-ack')window.__rtc.rtcBlackoutAcks.push({at:performance.now(),until:m.until});if(m?.type==='peer-metrics'){window.__rtc.workerSentTotal=m.sent;window.__rtc.workerReceivedTotal=m.received;window.__rtc.workerMetricsAt=performance.now();if(m.testRtcImpairment)window.__rtc.rtcImpairment=m.testRtcImpairment;}});return worker;}});
    const Native=window.RTCPeerConnection;if(disableRtc){Object.defineProperty(window,'RTCPeerConnection',{value:undefined,configurable:true});return;}if(!Native)return;
    const watch=(channel)=>{
      window.__rtc.channels.push(channel);
      const transferred=()=>window.__rtc.transferredChannels.has(channel);
      const send=channel.send.bind(channel);channel.send=data=>{if(!transferred()&&data instanceof ArrayBuffer&&data.byteLength===36)window.__rtc.sentPoses++;return send(data);};
      channel.addEventListener('open',()=>{if(!transferred())window.__rtc.states.push('open');});
      channel.addEventListener('message',event=>{if(transferred()||!(event.data instanceof ArrayBuffer))return;if(event.data.byteLength===36)window.__rtc.packets++;if(event.data.byteLength===10){const view=new DataView(event.data);if(view.getUint8(0)===0xa7&&view.getUint8(1)===1){const rtt=performance.now()-view.getFloat64(2,true);if(Number.isFinite(rtt)&&rtt>0&&rtt<10000)window.__rtc.probes.push(rtt);}}});
    };
    window.RTCPeerConnection=new Proxy(Native,{construct(target,args){
      const pc=Reflect.construct(target,args);window.__rtc.connections.push(pc);pc.addEventListener('datachannel',event=>watch(event.channel));
      const create=pc.createDataChannel.bind(pc);pc.createDataChannel=(...parameters)=>{const channel=create(...parameters);watch(channel);return channel;};
      pc.addEventListener('connectionstatechange',()=>window.__rtc.states.push(pc.connectionState));return pc;
    }});
  },{frameThrottle:Number(process.env.TEST_RAF_THROTTLE_MS??0),dropFirstDisplayReady:process.env.TEST_DROP_FIRST_DISPLAY_READY==='1',disableRtc:process.env.TEST_DISABLE_RTC==='1',rtcDelayMs:Number(process.env.TEST_RTC_DELAY_MS??0),rtcJitterMs:Number(process.env.TEST_RTC_JITTER_MS??0),rtcLossRate:Math.max(0,Math.min(1,Number(process.env.TEST_RTC_LOSS_RATE??0))),rtcBlackoutMs:Number(process.env.TEST_RTC_BLACKOUT_MS??0)});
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
  for(let index=1;index<clientCount;index++){
    const guest=await browser.newPage({viewport});pages.push(guest);await instrument(guest);await setup(guest,`RTC Guest ${index}`);
    await guest.locator('#code').fill(code);await guest.locator('#join').click();
  }
  await Promise.all(pages.map(page=>page.waitForFunction(count=>document.querySelectorAll('#players li').length===count,clientCount,{polling:100,timeout:15000})));
  const forcedReconnect=process.env.TEST_FORCE_RTC_RECONNECT==='1';
  const allowNoRtc=process.env.TEST_ALLOW_NO_RTC==='1'||process.env.TEST_DISABLE_RTC==='1';
  if(!allowNoRtc)await Promise.all(pages.map(page=>page.waitForFunction(()=>window.__rtc?.states.includes('open'),null,{polling:100,timeout:25000})));
  if(forcedReconnect){
    assert.ok(!allowNoRtc,'forced RTC reconnect requires WebRTC');
    await Promise.all(pages.map(page=>page.evaluate(()=>{const pc=window.__rtc.connections[0];if(!pc)throw new Error('no initial peer connection');pc.close();pc.dispatchEvent(new Event('connectionstatechange'));})));
    await Promise.all(pages.map(page=>page.waitForFunction(()=>window.__rtc.connections.length>=2&&window.__rtc.states.includes('closed')&&window.__rtc.states.filter(state=>state==='open').length>=2,null,{polling:100,timeout:25000})));
  }
  await host.locator('#start-room').click();
  await Promise.all(pages.map(page=>page.waitForFunction(()=>document.body.classList.contains('driving'),null,{polling:100,timeout:startTimeout})));
  await Promise.all(pages.map(page=>page.waitForFunction(()=>window.__rtc?.roomPhases.some(phase=>phase.startsWith('race:')),null,{polling:100,timeout:startTimeout})));
  await Promise.all(pages.map(page=>page.evaluate(()=>window.__rtc.physicsWorker?.postMessage({type:'controls',input:{gas:1,brake:0,steer:0,lights:true,manual:false,gearUp:false,gearDown:false}}))));
  if(process.env.TEST_DROP_FIRST_DISPLAY_READY==='1'){
    const retried=await Promise.all(pages.map(page=>page.evaluate(()=>window.__rtc.droppedDisplayReady&&window.__rtc.displayReadyCommands.length>0)));
    assert.ok(retried.every(Boolean),'display-ready must retry after a dropped acknowledgement');
  }
  if(!allowNoRtc){
    const deadline=Date.now()+12000;let counters=[];
    while(Date.now()<deadline){
      counters=await Promise.all(pages.map(page=>page.evaluate(()=>({sent:window.__rtc.sentPoses+window.__rtc.workerSentTotal,received:window.__rtc.packets+window.__rtc.workerReceivedTotal}))));
      if(counters.every(row=>row.sent>=2&&row.received>0))break;
      await new Promise(resolve=>setTimeout(resolve,250));
    }
    assert.ok(counters.every(row=>row.sent>=2&&row.received>0),'P2P pose packets did not arrive: '+JSON.stringify(counters));
  }
  await Promise.all(pages.map(page=>page.evaluate(()=>{window.__raceNetDiagnostics={};window.__rtc.remoteSnapshots=[];window.__rtc.frames=0;window.__rtc.workerPulseBaseline=window.__rtc.workerPulseTotal;window.__rtc.workerPulseBaselineAt=performance.now();window.__rtc.workerInputBaseline=window.__rtc.workerInputTotal;window.__rtc.workerInputBaselineAt=performance.now();window.__rtc.workerSentBaseline=window.__rtc.workerSentTotal;window.__rtc.workerReceivedBaseline=window.__rtc.workerReceivedTotal;window.__rtc.workerMetricsBaselineAt=window.__rtc.workerMetricsAt;window.__rtc.wsPulses=0;window.__rtc.wsInputs=0;window.__rtc.sentPoses=0;window.__rtc.packets=0;window.__rtc.probes=[];window.__rtc.wsRtts=[];})));
  const blackoutMs=Number(process.env.TEST_RTC_BLACKOUT_MS??0);
  if(blackoutMs>0){
    await Promise.all(pages.map(page=>page.evaluate(durationMs=>window.__rtc.physicsWorker?.postMessage({type:'test-blackout',durationMs}),blackoutMs)));
    await Promise.all(pages.map(page=>page.waitForFunction(()=>window.__rtc.rtcBlackoutAcks.length>0,null,{polling:50,timeout:5000})));
  }
  if(process.env.TEST_FORCE_CONTACT==='1')await Promise.all(pages.map(page=>page.evaluate(()=>{const driveTowardCenter=()=>{const state=window.__rtc.localState;if(!state)return;const steer=Math.max(-.5,Math.min(.5,-state.offset*.18));window.__rtc.physicsWorker?.postMessage({type:'controls',input:{gas:1,brake:0,steer,lights:true,manual:false,gearUp:false,gearDown:false}});};driveTowardCenter();window.__rtc.contactTimer=setInterval(driveTowardCenter,50);})));
  await new Promise(resolve=>setTimeout(resolve,process.env.TEST_FORCE_CONTACT==='1'?8000:Math.max(3000,blackoutMs+1800)));
  await Promise.all(pages.map(page=>page.evaluate(()=>clearInterval(window.__rtc.contactTimer))));
  if(!allowNoRtc){const packetDeadline=Date.now()+3000;
    while(Date.now()<packetDeadline){const counts=await Promise.all(pages.map(page=>page.evaluate(()=>window.__rtc.packets+Math.max(0,window.__rtc.workerReceivedTotal-window.__rtc.workerReceivedBaseline))));if(counts.every(count=>count>0))break;await new Promise(resolve=>setTimeout(resolve,100));}}
  const result=await Promise.all(pages.map(page=>page.evaluate(async()=>{
    const route=[];for(const pc of window.__rtc.connections){const report=await pc.getStats();let selected;
      for(const stat of report.values())if(stat.type==='transport'&&stat.selectedCandidatePairId)selected=report.get(stat.selectedCandidatePairId);
      if(!selected)for(const stat of report.values())if(stat.type==='candidate-pair'&&stat.state==='succeeded'&&stat.nominated){selected=stat;break;}
      if(selected){const local=report.get(selected.localCandidateId),remote=report.get(selected.remoteCandidateId),rtt=selected.currentRoundTripTime;route.push({rttMs:Number.isFinite(rtt)&&rtt>0?Math.round(rtt*1000):null,local:local?.candidateType,remote:remote?.candidateType});}
    }
    const lowQuantile=values=>{const ordered=[...values].sort((a,b)=>a-b);return ordered.length?Math.round(ordered[Math.floor((ordered.length-1)*.2)]*10)/10:null;};
    const median=values=>{const ordered=values.filter(Number.isFinite).sort((a,b)=>a-b);return ordered.length?Math.round(ordered[Math.floor(ordered.length/2)]*10)/10:null;};
    const p90=values=>{const ordered=values.filter(Number.isFinite).sort((a,b)=>a-b);return ordered.length?Math.round(ordered[Math.floor((ordered.length-1)*.9)]*10)/10:null;};
    const p2pRtt=lowQuantile(window.__rtc.probes),workerRtt=lowQuantile(window.__rtc.wsRtts);
    const inputElapsed=window.__rtc.workerInputAt-window.__rtc.workerInputBaselineAt;
    const workerInputRateHz=inputElapsed>0?Math.round(window.__rtc.wsInputs*1000/inputElapsed*10)/10:null;
    const workerElapsed=(window.__rtc.workerMetricsAt-window.__rtc.workerMetricsBaselineAt)/1000;
    const workerSentDelta=Math.max(0,window.__rtc.workerSentTotal-window.__rtc.workerSentBaseline);
    const workerReceivedDelta=Math.max(0,window.__rtc.workerReceivedTotal-window.__rtc.workerReceivedBaseline);
    const sentPoses=window.__rtc.sentPoses+workerSentDelta;
    const packets=window.__rtc.packets+workerReceivedDelta;
    const poseSendRateHz=window.__rtc.workerChannelCount&&workerElapsed>0?Math.round(workerSentDelta/workerElapsed*10)/10:Math.round(window.__rtc.sentPoses/3*10)/10;
    const poseReceiveRateHz=window.__rtc.workerChannelCount&&workerElapsed>0?Math.round(workerReceivedDelta/workerElapsed*10)/10:Math.round(window.__rtc.packets/3*10)/10;
    const readStages=window.__rtc.serverSamples.map(sample=>sample.stages).filter(Boolean),primaryReads=readStages.filter(stage=>typeof stage?.roomReadPrimary==='boolean'),raceReadStages=readStages.filter(stage=>stage?.roomSnapshotPhase==='race');
    const serverDiagnostics={rttMedianMs:median(window.__rtc.serverSamples.map(sample=>sample.rtt)),workMedianMs:median(window.__rtc.serverSamples.map(sample=>sample.work)),frameSource:readStages.at(-1)?.frameSource,inputFlushMedianMs:median(readStages.map(stage=>stage?.inputFlush)),frameReadMedianMs:median(readStages.map(stage=>stage?.frameRead)),roomReadMedianMs:median(readStages.map(stage=>stage?.roomRead)),roomReadRoute:readStages.map(stage=>stage?.roomReadRoute).filter(Boolean).at(-1),roomReadRegion:readStages.map(stage=>stage?.roomReadRegion).filter(Boolean).at(-1),roomReadPrimaryRate:primaryReads.length?Math.round(primaryReads.filter(stage=>stage?.roomReadPrimary===true).length/primaryReads.length*100):null,roomSnapshotAgeP90Ms:p90(raceReadStages.map(stage=>stage?.roomSnapshotAgeMs)),roomSnapshotAgeRaceSamples:raceReadStages.length,roomWriteMedianMs:median(readStages.map(stage=>stage?.roomWrite))};
    const snapshotIntervals=window.__rtc.remoteSnapshots.slice(1).map((sample,index)=>sample.at-window.__rtc.remoteSnapshots[index].at).sort((a,b)=>a-b);
    const snapshotGapP90=snapshotIntervals.length?snapshotIntervals[Math.floor((snapshotIntervals.length-1)*.9)]:null;
    const duplicateSnapshotTicks=window.__rtc.remoteSnapshots.slice(1).filter((sample,index)=>sample.tick===window.__rtc.remoteSnapshots[index].tick).length;
    const repeatedSnapshotPositions=window.__rtc.remoteSnapshots.slice(1).filter((sample,index)=>Math.abs(sample.s-window.__rtc.remoteSnapshots[index].s)<.001).length;
    const remoteTravel=window.__rtc.remoteSnapshots.length>1?window.__rtc.remoteSnapshots.at(-1).s-window.__rtc.remoteSnapshots[0].s:0;
    const renderDiagnostics=Object.entries(window.__raceNetDiagnostics??{}).map(([id,d])=>{const gaps=[...d.gaps].sort((a,b)=>a-b),ages=[...d.poseAges].sort((a,b)=>a-b),buffers=[...(d.websocketBufferTicks??[])].sort((a,b)=>a-b),peerBuffers=[...(d.peerBufferTicks??[])].sort((a,b)=>a-b),peerLags=[...(d.peerLagMeters??[])].sort((a,b)=>a-b),steps=[...(d.peerStepMeters??[])].sort((a,b)=>a-b),rawSteps=[...(d.rawPeerStepMeters??[])].sort((a,b)=>a-b),sourceSteps=[...(d.sourceStepMeters??[])].sort((a,b)=>a-b),sourceTicks=[...(d.sourceTickDeltas??[])].sort((a,b)=>a-b),targetSteps=[...(d.sampleTargetDeltas??[])].sort((a,b)=>a-b),sampleGaps=[...(d.sampleGapTicks??[])].sort((a,b)=>a-b),fractions=[...(d.sampleInterpolationFractions??[])].sort((a,b)=>a-b);return {id,frames:d.frames,activeFrames:d.activeFrames,stalledFrames:d.stalledFrames,nearZeroMovementFrames:d.nearZeroMovementFrames,nearZeroWhileLatestAdvancing:d.nearZeroWhileLatestAdvancing,nearZeroRunMax:d.nearZeroRunMax,transitionFrames:d.transitionFrames,transitionNearZeroFrames:d.transitionNearZeroFrames,nearZeroRunMaxMs:Math.round(d.nearZeroRunMax*1000/60),renderStepP10m:steps.length?Math.round(steps[Math.floor((steps.length-1)*.1)]*1000)/1000:null,renderStepP50m:steps.length?Math.round(steps[Math.floor((steps.length-1)*.5)]*1000)/1000:null,rawPeerStepP10m:rawSteps.length?Math.round(rawSteps[Math.floor((rawSteps.length-1)*.1)]*1000)/1000:null,rawPeerStepP50m:rawSteps.length?Math.round(rawSteps[Math.floor((rawSteps.length-1)*.5)]*1000)/1000:null,targetStepP10:targetSteps.length?Math.round(targetSteps[Math.floor((targetSteps.length-1)*.1)]*100)/100:null,targetStepP50:targetSteps.length?Math.round(targetSteps[Math.floor((targetSteps.length-1)*.5)]*100)/100:null,zeroTargetSteps:targetSteps.filter(step=>step<.05).length,sampleModes:d.sampleModes,sampleFreezeTrace:d.sampleFreezeTrace?.slice(-24),sampleGapP50:sampleGaps.length?sampleGaps[Math.floor((sampleGaps.length-1)*.5)]:null,sampleFractionP50:fractions.length?Math.round(fractions[Math.floor((fractions.length-1)*.5)]*100)/100:null,sourceStepP10m:sourceSteps.length?Math.round(sourceSteps[Math.floor((sourceSteps.length-1)*.1)]*1000)/1000:null,sourceStepP50m:sourceSteps.length?Math.round(sourceSteps[Math.floor((sourceSteps.length-1)*.5)]*1000)/1000:null,sourceTickP10:sourceTicks.length?sourceTicks[Math.floor((sourceTicks.length-1)*.1)]:null,sourceTickP50:sourceTicks.length?sourceTicks[Math.floor((sourceTicks.length-1)*.5)]:null,sourceTickP90:sourceTicks.length?sourceTicks[Math.floor((sourceTicks.length-1)*.9)]:null,impactFrames:d.impactFrames,stalledWithImpact:d.stalledWithImpact,reverseFrames:d.reverseFrames,forwardMeters:Math.round(d.forwardMeters*10)/10,sourceTravelMeters:Math.round(d.sourceTravelMeters*10)/10,sourceStationaryPackets:d.sourceStationaryPackets,sourceSpeedMean:d.sourceSpeedSamples?Math.round(d.sourceSpeedTotal/d.sourceSpeedSamples*10)/10:null,peerLagMeanMeters:peerLags.length?Math.round(peerLags.reduce((sum,v)=>sum+v,0)/peerLags.length*10)/10:null,peerLagP90Meters:peerLags.length?Math.round(peerLags[Math.floor((peerLags.length-1)*.9)]*10)/10:null,peerLagMaxMeters:peerLags.length?Math.round(peerLags.at(-1)*10)/10:null,peerFrames:d.peerFrames,websocketFrames:d.websocketFrames,peerFallbacks:d.peerFallbacks,posePackets:d.posePackets,duplicatePoseTicks:d.duplicatePoseTicks,outOfOrderPoseTicks:d.outOfOrderPoseTicks,newestPoseTick:d.newestPoseTick,poseAgeP90Ms:ages.length?Math.round(ages[Math.floor((ages.length-1)*.9)]):null,poseAgeMaxMs:ages.length?Math.round(ages.at(-1)):null,peerBufferP90Ms:peerBuffers.length?Math.round(peerBuffers[Math.floor((peerBuffers.length-1)*.9)]*1000/60):null,peerBufferMaxMs:peerBuffers.length?Math.round(peerBuffers.at(-1)*1000/60):null,websocketBufferP90Ms:buffers.length?Math.round(buffers[Math.floor((buffers.length-1)*.9)]*1000/60):null,websocketBufferMaxMs:buffers.length?Math.round(buffers.at(-1)*1000/60):null,gapP90Ms:gaps.length?Math.round(gaps[Math.floor((gaps.length-1)*.9)]):null,maxGapMs:Math.round(d.maxGapMs)}});
    return {states:window.__rtc.states,connectionCount:window.__rtc.connections.length,packets,sentPoses,poseSendRateHz,poseReceiveRateHz,peerContactPredictions:window.__rtc.peerContacts.length,frames:window.__rtc.frames,wsPulses:window.__rtc.wsPulses,workerPulseBaseline:window.__rtc.workerPulseBaseline,workerPulseTotal:window.__rtc.workerPulseTotal,wsInputs:window.__rtc.wsInputs,workerInputRateHz,displayReadyRetransmissions:window.__rtc.displayReadyCommands.length,droppedDisplayReady:window.__rtc.droppedDisplayReady,rtcBlackoutAcks:window.__rtc.rtcBlackoutAcks.length,rtcImpairment:window.__rtc.rtcImpairment,wsImpairment:window.__rtc.wsImpairment??null,remoteSnapshotCount:window.__rtc.remoteSnapshots.length,remoteSnapshotGapP90Ms:snapshotGapP90,duplicateSnapshotTicks,repeatedSnapshotPositions,remoteTravelMeters:remoteTravel,renderDiagnostics,raceCount:document.getElementById('count')?.textContent,visibility:document.visibilityState,p2pProbeSamples:window.__rtc.probes.length,p2pRttLowQuantileMs:p2pRtt,workerPulseSamples:window.__rtc.wsRtts.length,workerPulseTurnaroundLowQuantileMs:workerRtt,serverDiagnostics,expectedPosePath:p2pRtt===null?'websocket':workerRtt!==null&&p2pRtt>workerRtt*1.2?'websocket':'webrtc',channelCount:window.__rtc.channels.length,workerChannelCount:window.__rtc.workerChannelCount,route};
  })));
  const throttledRender=Number(process.env.TEST_RAF_THROTTLE_MS??0)>=70;
  if(process.env.TEST_WS_IMPAIRMENT==='1')assert.ok(result.every(row=>row.wsImpairment?.resumed&&row.wsImpairment.blackholed>0&&row.wsImpairment.dropped>0&&row.remoteTravelMeters>0&&row.renderDiagnostics.every(d=>d.reverseFrames===0&&d.stalledFrames/d.activeFrames<.5)),'WebSocket blackout recovery failed: '+JSON.stringify(result));
  if(process.env.TEST_DISABLE_RTC==='1')assert.ok(result.every(row=>row.channelCount===0&&row.remoteSnapshotCount>=3&&row.remoteTravelMeters>0&&row.renderDiagnostics.every(d=>d.frames>=(throttledRender?20:120)&&d.websocketFrames===d.frames&&d.activeFrames>=(throttledRender?10:30)&&d.reverseFrames===0&&d.stalledFrames/d.activeFrames<.5)),'WebSocket-only fallback did not deliver continuous forward motion: '+JSON.stringify(result));
  if(!allowNoRtc)assert.ok(result.filter(row=>row.expectedPosePath==='webrtc').every(row=>row.renderDiagnostics.some(d=>d.peerFrames>0)),'fresh P2P poses were received but never selected for remote rendering: '+JSON.stringify(result.map(row=>({expectedPosePath:row.expectedPosePath,renderDiagnostics:row.renderDiagnostics}))));
  const impairedPoseTest=blackoutMs>0||Number(process.env.TEST_RTC_DELAY_MS??0)>0||Number(process.env.TEST_RTC_JITTER_MS??0)>0||Number(process.env.TEST_RTC_LOSS_RATE??0)>0;
  if(!allowNoRtc&&!impairedPoseTest&&Number(process.env.TEST_RAF_THROTTLE_MS??0)<70)assert.ok(result.filter(row=>row.expectedPosePath==='webrtc').every(row=>row.renderDiagnostics.some(d=>d.frames>=120&&d.peerFrames/d.frames>=.9)),'healthy low-RTT peer poses should remain the render source for at least 90% of race frames: '+JSON.stringify(result.map(row=>({expectedPosePath:row.expectedPosePath,renderDiagnostics:row.renderDiagnostics}))));
  if(!allowNoRtc&&!impairedPoseTest&&Number(process.env.TEST_RAF_THROTTLE_MS??0)<70)assert.ok(result.every(row=>row.poseSendRateHz>=30&&row.poseReceiveRateHz>=30),'healthy P2P pose cadence should exceed 30Hz after the 25ms send interval: '+JSON.stringify(result.map(row=>({sendHz:row.poseSendRateHz,receiveHz:row.poseReceiveRateHz}))));
  if(Number(process.env.TEST_RTC_DELAY_MS??0)>0||Number(process.env.TEST_RTC_JITTER_MS??0)>0||Number(process.env.TEST_RTC_LOSS_RATE??0)>0)assert.ok(result.some(row=>row.rtcImpairment.delayed>0||row.rtcImpairment.dropped>0),'requested RTC impairment was not applied inside the physics worker: '+JSON.stringify(result.map(row=>row.rtcImpairment)));
  if(blackoutMs>0)assert.ok(result.every(row=>row.rtcBlackoutAcks>0&&row.rtcImpairment.blackholed>0&&row.rtcImpairment.resumedPackets>0&&row.packets>0&&row.wsPulses>0),'RTC pose blackout did not recover while WebSocket remained live: '+JSON.stringify(result.map(row=>({acks:row.rtcBlackoutAcks,impairment:row.rtcImpairment,packets:row.packets,wsPulses:row.wsPulses}))));
  if(!allowNoRtc){const minChannels=forcedReconnect?2:1;assert.ok(result.every(row=>row.states.includes('open')&&row.channelCount>=minChannels&&( !forcedReconnect||row.connectionCount>=2&&row.states.filter(state=>state==='open').length>=2)),forcedReconnect?'P2P DataChannel did not reopen after the forced connection failure':'P2P DataChannel should be open on both clients');}
  const lowFps=Number(process.env.TEST_RAF_THROTTLE_MS??0)>=70?{renderWasThrottled:result.every(row=>row.frames<55),workerHeartbeatContinued:result.every(row=>row.wsPulses>0),inputNear20Hz:result.every(row=>row.workerInputRateHz!==null&&row.workerInputRateHz>=15),peerPoseNear20Hz:result.every(row=>row.poseSendRateHz>=15&&row.poseReceiveRateHz>=15)}:undefined;
  if(process.env.TEST_REQUIRE_PEER_CONTACT==='1')assert.ok(result.some(row=>row.peerContactPredictions>0),'fresh peer contact prediction not observed: '+JSON.stringify(result));
  if(process.env.TEST_REQUIRE_CADENCE==='1')assert.ok(lowFps?.renderWasThrottled&&lowFps.workerHeartbeatContinued&&lowFps.inputNear20Hz&&(allowNoRtc||lowFps.peerPoseNear20Hz),'low-fps input/pose cadence target failed: '+JSON.stringify({lowFps,result}));
  const ok=allowNoRtc?result.every(row=>row.wsInputs>0):result.every(row=>row.states.includes('open')&&row.packets>0);
  const route=allowNoRtc?'server-authoritative WebSocket + Physics Worker':'public Worker signaling + direct WebRTC DataChannel';
  const report={ok,route,clientCount,peerPoseReceived:result.some(row=>row.packets>0),lowFps,result};
  if(process.env.TEST_COMPACT==='1')report.result=result.map(row=>({frames:row.frames,channelCount:row.channelCount,poseSendRateHz:row.poseSendRateHz,poseReceiveRateHz:row.poseReceiveRateHz,p2pRttLowQuantileMs:row.p2pRttLowQuantileMs,workerPulseTurnaroundLowQuantileMs:row.workerPulseTurnaroundLowQuantileMs,remoteSnapshotCount:row.remoteSnapshotCount,remoteSnapshotGapP90Ms:row.remoteSnapshotGapP90Ms,remoteTravelMeters:row.remoteTravelMeters,serverDiagnostics:row.serverDiagnostics,renderDiagnostics:row.renderDiagnostics.map(d=>({frames:d.frames,activeFrames:d.activeFrames,stalledFrames:d.stalledFrames,nearZeroMovementFrames:d.nearZeroMovementFrames,nearZeroWhileLatestAdvancing:d.nearZeroWhileLatestAdvancing,nearZeroRunMaxMs:d.nearZeroRunMaxMs,peerFrames:d.peerFrames,websocketFrames:d.websocketFrames,peerBufferP90Ms:d.peerBufferP90Ms,websocketBufferP90Ms:d.websocketBufferP90Ms,maxGapMs:d.maxGapMs}))}));
  console.log(JSON.stringify(report));
}catch(error){const diagnostic=await Promise.all(pages.map(page=>page.evaluate(()=>({url:location.href,bodyClass:document.body.className,roomCode:document.getElementById('room-code')?.textContent,roomError:document.getElementById('room-error')?.textContent,startup:document.getElementById('startup-status')?.innerText,players:document.querySelectorAll('#players li').length,notice:document.getElementById('notice')?.textContent,states:window.__rtc?.states,displayReadyCommands:window.__rtc?.displayReadyCommands,errors:window.__rtc?.errors,roomPhases:window.__rtc?.roomPhases?.slice(-12),roomTrace:window.__rtc?.roomTrace,frames:window.__rtc?.frames,wsPulses:window.__rtc?.wsPulses,sentPoses:window.__rtc?.sentPoses,workerSentTotal:window.__rtc?.workerSentTotal,packets:window.__rtc?.packets,workerReceivedTotal:window.__rtc?.workerReceivedTotal})).catch(()=>({pageClosed:true}))));console.error(JSON.stringify({diagnostic}));throw error;}finally{for(const page of pages)await page.close();await browser.close();}
