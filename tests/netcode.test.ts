import {test} from 'node:test';
import assert from 'node:assert/strict';
import {decodePeerPose,decodeRttProbe,encodePeerPose,encodeRttProbe,extrapolateRoadState,peerRetryDelayMs,PeerPoseBuffer,RemoteRenderContinuity,RemoteSnapshotBuffer,RttWindow,shouldUsePeerPose} from '../src/client/netcode.js';
import {spawn,type State} from '../src/shared/physics.js';

test('peer pose uses a 36-byte binary packet and round-trips driving state',()=>{
  const source=spawn(2);Object.assign(source,{s:8234.25,offset:-3.125,yaw:.61,direction:-.23,speed:91.42,slip:-4.18,steer:.73,rpm:7212,roll:.08,pitch:-.04,slide:.66,impact:.24,throttle:.83,lights:false,braking:true,gear:5});
  const packet=encodePeerPose(4294967200,source);
  assert.equal(packet.byteLength,36);
  const decoded=decodePeerPose(packet,spawn(),1234);
  assert.ok(decoded);assert.equal(decoded.tick,4294967200);assert.equal(decoded.receivedAt,1234);
  assert.ok(Math.abs(decoded.state.s-source.s)<.002);assert.ok(Math.abs(decoded.state.offset-source.offset)<.002);
  assert.ok(Math.abs(decoded.state.yaw-source.yaw)<.011);assert.ok(Math.abs(decoded.state.speed-source.speed)<.011);
  assert.equal(decoded.state.lights,false);assert.equal(decoded.state.braking,true);assert.equal(decoded.state.gear,5);
  assert.equal(decodePeerPose(new ArrayBuffer(12),spawn()),null);
});

test('fresh direct peer poses are used before the first RTT probe, then demoted only when measured slower',()=>{
  assert.equal(shouldUsePeerPose(35,undefined,Infinity,110,120),true,'a fresh P2P stream should not wait for its first one-second RTT probe');
  assert.equal(shouldUsePeerPose(35,240,200,100,100),false,'known slower P2P path yields to the faster WebSocket path');
  assert.equal(shouldUsePeerPose(35,240,200,undefined,Infinity),true,'unknown fallback RTT must not demote live direct poses');
  assert.equal(shouldUsePeerPose(280,12,100,110,100),false,'stale peer poses are never rendered');
  assert.equal(shouldUsePeerPose(280,12,100,110,100,450),true,'rendering may coast through a brief 280 ms pose gap');
  assert.equal(shouldUsePeerPose(451,12,100,110,100,450),false,'visual extrapolation still yields to fallback after its safety bound');
});

test('peer pose buffer reorders snapshots, absorbs jitter and extrapolates packet loss through 180ms',()=>{
  const buffer=new PeerPoseBuffer(),base=spawn();
  const push=(tick:number,at:number,s:number)=>{const state={...base,s,speed:30,offset:0,slip:0};buffer.push({tick,state,receivedAt:at});};
  push(0,1000,0);push(6,1104,3);push(3,1051,1.5);push(12,1200,6); // deliberately out of order
  assert.ok(buffer.bufferTicks>=2&&buffer.bufferTicks<=8);
  const sampled=buffer.sample(15);
  assert.ok(sampled);assert.ok(sampled.s>=3&&sampled.s<=6+30*.075+1e-6,'interpolates or briefly extrapolates in tick order');
  const extrapolated=buffer.sample(40);
  assert.ok(extrapolated);assert.ok(extrapolated.s<=6+30*.18+1e-6,'loss extrapolation is capped at 180ms');
  assert.ok(buffer.freshestAt>=1200);
});

test('peer pose freshness follows the latest arrival even when packet ticks are reordered',()=>{
  const buffer=new PeerPoseBuffer(),base=spawn();
  buffer.push({tick:100,state:{...base,s:10},receivedAt:1000});
  buffer.push({tick:102,state:{...base,s:12},receivedAt:1040});
  buffer.push({tick:101,state:{...base,s:11},receivedAt:1070});
  assert.equal(buffer.freshestAt,1070,'freshness follows receive time while the interpolation timeline stays sorted by sender tick');
  buffer.push({tick:103,state:{...base,s:13},receivedAt:1060});
  assert.equal(buffer.freshestAt,1070,'a delayed timestamp cannot move freshness backwards');
});

test('live peer interpolation follows local arrival time when sender ticks have a different epoch',()=>{
  const buffer=new PeerPoseBuffer(),base=spawn();
  const push=(tick:number,at:number,s:number)=>buffer.push({tick,receivedAt:at,state:{...base,s,speed:30,direction:0,offset:0}});
  push(9000,1000,0);push(9002,1033,1);push(9004,1067,2);
  const rendered=buffer.sampleLive(1100,.18);
  assert.ok(rendered);
  assert.ok(rendered.s>1&&rendered.s<2,'sampling stays near the live peer timeline rather than falling back to the unrelated room tick epoch');
});

test('live peer interpolation advances on render frames between 30 Hz pose packets',()=>{
  const buffer=new PeerPoseBuffer(),base=spawn(),packetInterval=1000/33;
  let nextPacketAt=0,lastS:number|undefined,nearZeroFrames=0,activeFrames=0;
  for(let now=0;now<=3000;now+=1000/60){
    while(nextPacketAt<=now){
      const senderTick=Math.round(nextPacketAt*60/1000);
      buffer.push({tick:senderTick,receivedAt:nextPacketAt,state:{...base,s:nextPacketAt*.02,speed:20,direction:0,offset:0}});
      nextPacketAt+=packetInterval;
    }
    const state=buffer.sampleLive(now,.18);
    if(!state)continue;
    if(lastS!==undefined&&now>100){activeFrames++;if(Math.abs(state.s-lastS)<.005)nearZeroFrames++;}
    lastS=state.s;
  }
  assert.ok(activeFrames>150);
  assert.ok(nearZeroFrames<=2,`rendered pose stopped between packets on ${nearZeroFrames}/${activeFrames} frames`);
});

test('P2P interpolation coasts forward instead of freezing under a small server correction rollback',()=>{
  const buffer=new PeerPoseBuffer(),base=spawn();
  buffer.push({tick:0,receivedAt:1000,state:{...base,s:0,speed:30,direction:0,offset:0}});
  buffer.push({tick:2,receivedAt:1033,state:{...base,s:1,speed:30,direction:0,offset:0}});
  const before=buffer.sample(4,.18);assert.ok(before);
  buffer.push({tick:4,receivedAt:1067,state:{...base,s:-1,speed:30,direction:0,offset:0}});
  const after=buffer.sample(7,.18);assert.ok(after);
  assert.ok(after.s>before.s,`forward-moving peer froze at ${before.s.toFixed(2)} after a rollback, next sample was ${after.s.toFixed(2)}`);
  assert.ok(after.s-before.s<=2.1,'rollback coasting remains bounded to the peer speed and elapsed fixed steps');
});

test('live peer interpolation coasts smoothly through irregular 30 Hz pose arrival times',()=>{
  const buffer=new PeerPoseBuffer(),base=spawn(),packetInterval=1000/33,delays=[8,52,17,93,11,36,64,20];
  const arrivals:Array<{at:number;tick:number;state:State}>=[];
  for(let sentAt=0,tickIndex=0;sentAt<=3000;sentAt+=packetInterval,tickIndex++){
    if(tickIndex%11===4||tickIndex%17===0)continue;
    const tick=Math.round(sentAt*60/1000),state={...base,s:sentAt*.02,speed:20,direction:0,offset:0};
    arrivals.push({at:sentAt+delays[tickIndex%delays.length],tick,state});
  }
  arrivals.sort((a,b)=>a.at-b.at);
  let cursor=0,lastS:number|undefined,zeroRun=0,maxZeroRun=0,reverseFrames=0;
  for(let now=0;now<=3200;now+=1000/60){
    while(cursor<arrivals.length&&arrivals[cursor].at<=now){const packet=arrivals[cursor++];buffer.push({tick:packet.tick,receivedAt:packet.at,state:packet.state});}
    const state=buffer.sampleLive(now,.35,12,1000);if(!state)continue;
    if(lastS!==undefined&&now>150){const delta=state.s-lastS;if(delta<-.001)reverseFrames++;if(Math.abs(delta)<.005){zeroRun++;maxZeroRun=Math.max(maxZeroRun,zeroRun);}else zeroRun=0;}
    lastS=state.s;
  }
  assert.equal(reverseFrames,0);
  assert.ok(maxZeroRun<=4,`jitter left the peer frozen for ${maxZeroRun} consecutive frames`);
});

test('peer pose interpolation stays continuous with jitter, 15% loss and reordered delivery',()=>{
  const buffer=new PeerPoseBuffer(),base=spawn();
  const delays=[8,52,17,93,11,36,64,20];
  const packets:Array<{arrival:number;tick:number}> = [];
  for(let tick=0;tick<300;tick++){
    if(tick%11===4||tick%17===0)continue;
    packets.push({tick,arrival:tick*1000/60+delays[tick%delays.length]});
  }
  packets.sort((a,b)=>a.arrival-b.arrival);
  let cursor=0,previousS=-Infinity,maxStep=0,lastState:State|undefined;
  for(let wall=0;wall<=5200;wall+=1000/60){
    while(cursor<packets.length&&packets[cursor].arrival<=wall){
      const {tick,arrival}=packets[cursor++];
      buffer.push({tick,receivedAt:arrival,state:{...base,s:tick*.5,offset:Math.sin(tick/30),speed:30,direction:0}});
    }
    const sampled=buffer.sample(wall*60/1000,.35,12,1000);
    if(!sampled)continue;
    assert.ok(Number.isFinite(sampled.s)&&Number.isFinite(sampled.offset));
    assert.ok(sampled.s>=previousS-1e-6,`remote car moved backward at ${wall.toFixed(1)} ms`);
    if(lastState)maxStep=Math.max(maxStep,sampled.s-lastState.s);
    previousS=sampled.s;lastState=sampled;
  }
  assert.ok(buffer.bufferTicks>=2&&buffer.bufferTicks<=12);
  assert.ok(maxStep<1.2,`jitter changed the render buffer by a visible jump: ${maxStep.toFixed(2)} m per frame`);
  assert.ok(lastState);
  assert.ok(lastState.s<=packets.at(-1)!.tick*.5+30*.35+1e-6,'extrapolation remains bounded after the final received pose');
});

test('peer loss prediction follows road-relative heading and stays within course and road limits',()=>{
  const buffer=new PeerPoseBuffer(),base=spawn();
  buffer.push({tick:0,receivedAt:1000,state:{...base,s:0,offset:0,speed:20,direction:.6}});
  buffer.push({tick:6,receivedAt:1100,state:{...base,s:6,offset:1,speed:20,direction:.6}});
  const predicted=buffer.sample(40,.18,2,8.5);
  assert.ok(predicted);
  assert.ok(Math.abs(predicted.s-8.5)<1e-9,'prediction clamps at the course end');
  assert.equal(predicted.offset,2,'prediction clamps lateral drift to the supplied road limit');
  const unbounded=buffer.sample(40,.18,10,100);
  assert.ok(unbounded);
  assert.ok(Math.abs(unbounded.s-(6+Math.cos(.6)*20*.18))<1e-6,'forward movement uses the road-relative heading');
  assert.ok(Math.abs(unbounded.offset-(1+Math.sin(.6)*20*.18))<1e-6,'lateral movement uses the road-relative heading');
});

test('WebSocket fallback predicts road-relative motion through long snapshot gaps without leaving road bounds',()=>{
  const state=spawn();Object.assign(state,{s:100,offset:2,direction:.2,speed:30});
  const predicted=extrapolateRoadState(state,2,1.5,500,3);
  assert.ok(Math.abs(predicted.s-(100+Math.cos(.2)*45))<1e-9,'prediction follows the road coordinate and caps time at 1.5 seconds');
  assert.ok(Math.abs(predicted.offset-3)<1e-9,'lateral prediction is bounded by the road edge');
  assert.equal(extrapolateRoadState(state,.5,1.5,100,3).s,100,'prediction stops at the finish line');
});

test('authoritative room snapshot buffer smooths jitter, absorbs loss and prevents backward snaps',()=>{
  const buffer=new RemoteSnapshotBuffer(),base=spawn();
  const delays=[18,71,33,112,9,54,87,24],packets:Array<{tick:number;arrival:number}>=[];
  for(let tick=0;tick<360;tick+=6){if(tick===42||tick===126||tick===240)continue;packets.push({tick,arrival:tick*1000/60+delays[(tick/6)%delays.length]});}
  packets.sort((a,b)=>a.arrival-b.arrival);
  let cursor=0,previous=-Infinity,largestFrameStep=0,lastState:State|undefined;
  for(let wall=0;wall<=6500;wall+=1000/60){
    while(cursor<packets.length&&packets[cursor].arrival<=wall){const {tick,arrival}=packets[cursor++];buffer.push({tick,receivedAt:arrival,state:{...base,s:tick*.5,offset:Math.sin(tick/25),direction:0,speed:30,yaw:tick*.001}});}
    const sample=buffer.sample(wall*60/1000,.5,10,1000);if(!sample)continue;
    assert.ok(sample.s>=previous-1e-8,'authoritative correction moved a visible car backwards');
    if(lastState)largestFrameStep=Math.max(largestFrameStep,sample.s-lastState.s);
    previous=sample.s;lastState=sample;
  }
  assert.ok(lastState);assert.ok(largestFrameStep<1.4,`jitter/loss caused a large per-frame jump (${largestFrameStep.toFixed(2)} m)`);
  assert.ok(buffer.bufferTicks>=3&&buffer.bufferTicks<=9,'WebSocket fallback latency buffer is capped at 150 ms');
  const before=buffer.sample(500,.5,10,1000);assert.ok(before);
  const future=buffer.sample(900,.5,10,1000);assert.ok(future);assert.ok(future.s-before.s<=30*.5+1e-6,'fallback prediction is bounded to half a second');
  buffer.clear();assert.equal(buffer.sample(900),undefined);
});

test('WebSocket live interpolation advances from arrival time across irregular snapshots',()=>{
  const buffer=new RemoteSnapshotBuffer(),base=spawn();
  buffer.push({tick:9000,receivedAt:1000,state:{...base,s:0,offset:0,direction:0,speed:30}});
  buffer.push({tick:9006,receivedAt:1100,state:{...base,s:3,offset:0,direction:0,speed:30}});
  const first=buffer.sampleLive(1150,.5,4,10000);
  const next=buffer.sampleLive(1167,.5,4,10000);
  assert.ok(first&&next);
  assert.ok(first.s>0&&first.s<3,'sample uses the peer timeline rather than an unrelated shared tick epoch');
  assert.ok(next.s>=first.s&&next.s<=3,'render target advances between room snapshots without rewinding');
  buffer.push({tick:9012,receivedAt:1200,state:{...base,s:6,offset:0,direction:0,speed:30}});
  const afterGap=buffer.sampleLive(1250,.5,4,10000);
  assert.ok(afterGap&&afterGap.s>=next.s&&afterGap.s<6,'jitter-buffered recovery remains continuous when the next delayed snapshot arrives');
});

test('WebSocket rendering keeps progressing when newer state reuses an authoritative tick',()=>{
  const buffer=new RemoteSnapshotBuffer(),base=spawn();
  buffer.push({tick:9000,receivedAt:1000,state:{...base,s:0,offset:0,direction:0,speed:30}});
  buffer.push({tick:9000,receivedAt:1100,state:{...base,s:3,offset:0,direction:0,speed:30}});
  const first=buffer.sampleLive(1150,.5,4,10000),next=buffer.sampleLive(1167,.5,4,10000);
  assert.ok(first&&next);
  assert.ok(first.s>0&&next.s>first.s,'local render time, not a repeated server tick, bounds forward progress');
});

test('switching RTC and WebSocket render sources cannot teleport or move a car backward',()=>{
  const continuity=new RemoteRenderContinuity(),base=spawn();
  const direct={...base,s:1000,offset:0,direction:0,speed:30};
  assert.equal(continuity.update(direct,'peer',1/60).s,1000);
  let shown=continuity.update({...direct,s:980,offset:-4},'websocket',1/60);
  assert.ok(shown.s>=1000&&shown.s<1001,`stale fallback moved or teleported the car (${shown.s})`);
  for(let frame=0;frame<24;frame++){
    shown=continuity.update({...direct,s:1080+frame*.5,offset:4},'websocket',1/60);
    assert.ok(shown.s>=1000,'path catch-up must not reverse travel');
    assert.ok(shown.s<1002+frame*.5,`path catch-up teleported the car on frame ${frame}`);
  }
  continuity.clear();assert.equal(continuity.update({...base,s:25},'websocket',1/60).s,25);
});

test('RTT probe frames echo a monotonic timestamp without being mistaken for a pose',()=>{
  const ping=encodeRttProbe(12345.678),decoded=decodeRttProbe(ping);
  assert.equal(ping.byteLength,10);assert.deepEqual(decoded,{sentAt:12345.678,pong:false});
  const pong=decodeRttProbe(encodeRttProbe(12345.678,true));
  assert.deepEqual(pong,{sentAt:12345.678,pong:true});
  const malformed=ping.slice(0);new DataView(malformed).setUint8(0,0);
  assert.equal(decodeRttProbe(malformed),null);assert.equal(decodeRttProbe(new ArrayBuffer(36)),null);
});

test('RTT window rejects isolated scheduler stalls and adapts to sustained path degradation',()=>{
  const window=new RttWindow();[12,14,13,15,9000,11].forEach(value=>window.add(value));
  assert.equal(window.estimate,12);
  for(let i=0;i<10;i++)window.add(180+i);
  assert.ok((window.estimate??0)>=180,'rolling estimate follows a persistently slower route');
  window.add(0);window.add(Infinity);assert.equal(window.count,10);
  window.clear();assert.equal(window.estimate,undefined);
});

test('peer ICE retries back off and cap at 30 seconds',()=>{
  assert.equal(peerRetryDelayMs(1),750);assert.equal(peerRetryDelayMs(2),1500);assert.equal(peerRetryDelayMs(3),3000);
  assert.equal(peerRetryDelayMs(6),24000);assert.equal(peerRetryDelayMs(7),30000);assert.equal(peerRetryDelayMs(20),30000);
});
