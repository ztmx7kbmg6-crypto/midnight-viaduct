import { test, after, before } from 'node:test';
import assert from 'node:assert/strict';
import { spawn as launch, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { setTimeout as delay } from 'node:timers/promises';
import { WebSocket } from 'ws';
import { finishDistance,finishFrame, ballot, resolveContacts, cars, neutral, simulate, spawn, aiInput, wheelAngle, steeringInput, stepButtonSteering, type RoomState } from '../src/shared/physics.js';
import { countdownLabel, scheduleRaceStartAt, RACE_START_LEAD_MS } from '../src/shared/race-clock.js';
import { makeTrack, tracks, angleDifference } from '../src/shared/tracks.js';
import * as T from 'three';
import {normalizeVehicle,scanWheelCenters} from '../src/client/vehicle-transform.js';
import {setVehicleDetail} from '../src/client/vehicle-detail.js';
import {applyRaceSnapshot,decodeRaceSnapshot} from '../src/shared/online-wire.js';

test('G500 scan is oriented down-track and normalized to road-car dimensions',()=>{
  const root=new T.Group();
  const body=new T.Mesh(new T.BoxGeometry(5.26,2.17,2.4));
  root.add(body);
  normalizeVehicle(root,'g500');
  const bounds=new T.Box3().setFromObject(root,true);
  const size=bounds.getSize(new T.Vector3());
  const center=bounds.getCenter(new T.Vector3());
  const forward=new T.Vector3(1,0,0).applyQuaternion(root.quaternion);
  assert.ok(Math.abs(size.z-4.6)<1e-6,`length along road ${size.z}`);
  assert.ok(Math.abs(size.x-4.6*2.4/5.26)<1e-6,`vehicle width ${size.x}`);
  assert.ok(Math.abs(bounds.min.y)<1e-6,`ground clearance origin ${bounds.min.y}`);
  assert.ok(Math.abs(center.x)<1e-6&&Math.abs(center.z)<1e-6);
  assert.ok(forward.z>.999&&Math.abs(forward.x)<1e-6,'scan nose points down-track');
});
test('fused scan wheels have four positive-radius axle centers only for unrigged scans',()=>{
  for(const id of ['g500','4runner','mustang-scan']){
    const wheels=scanWheelCenters(id);
    assert.equal(wheels.length,16);
    for(let i=0;i<4;i++)assert.ok(wheels[i*4+3]>.3,id+' wheel '+i+' radius');
    assert.ok(wheels[2]>0&&wheels[6]>0,'front axles point down-track');
    assert.ok(wheels[10]<0&&wheels[14]<0,'rear axles trail');
  }
  assert.ok(scanWheelCenters('458').every(n=>n===0),'mesh-rigged cars must not get the scan-wheel shader');
});
test('minimum vehicle detail removes imported material maps and restores them when quality rises',()=>{
  const root=new T.Group(),maps=[new T.Texture(),new T.Texture(),new T.Texture(),new T.Texture()];
  const material=new T.MeshPhysicalMaterial({normalMap:maps[0],roughnessMap:maps[1],metalnessMap:maps[2],clearcoatNormalMap:maps[3]});
  root.add(new T.Mesh(new T.BoxGeometry(),material));
  setVehicleDetail(root,true);
  assert.equal(material.normalMap,null);
  assert.equal(material.roughnessMap,null);
  assert.equal(material.metalnessMap,null);
  assert.equal(material.clearcoatNormalMap,null);
  setVehicleDetail(root,false);
  assert.equal(material.normalMap,maps[0]);
  assert.equal(material.roughnessMap,maps[1]);
  assert.equal(material.metalnessMap,maps[2]);
  assert.equal(material.clearcoatNormalMap,maps[3]);
});

test('all twenty tracks have finite samples and an AI driver can finish',()=>{
  assert.equal(tracks.size,20);
  for(const track of tracks.values()){
    let v=spawn();
    for(let tick=1;tick<=54000&&!v.finish;tick++) simulate(v,aiInput(v,track,0,54),track,cars[0],tick);
    assert.ok(v.finish,track.route.id+' should be finishable');
    assert.ok(track.points.every(p=>Number.isFinite(p.x+p.y+p.z+p.heading+p.grade)));
    assert.ok(Math.abs(v.offset)<=track.route.width/2-1);
  }
});
test('competitive AI uses arcade cornering speed and finishes every layout dry and wet',()=>{
  for(const wet of [false,true])for(const track of tracks.values()){
    const v=spawn();let contacts=0;
    for(let tick=1;tick<=54000&&!v.finish;tick++){
      simulate(v,aiInput(v,track,0,80,wet),track,cars[0],tick,wet);
      if(v.impact>0)contacts++;
    }
    assert.ok(v.finish,`${track.route.id} ${wet?'wet':'dry'} should finish at competitive pace`);
    assert.equal(contacts,0,`${track.route.id} ${wet?'wet':'dry'} AI should stay on road`);
  }
});
test('high-speed acceleration exceeds 300 km/h and collisions keep the vehicle inside barriers',()=>{
  const track=makeTrack({...tracks.get('b')!.route,anchors:[[139.76,35.58,10],[139.76,35.67,10]]});
  const v=spawn();
  for(let i=1;i<=2200;i++) simulate(v,{...neutral,gas:1},track,cars[2],i);
  for(let i=2201;i<=2500;i++) simulate(v,{...neutral,gas:1},track,cars[2],i);
  assert.ok(v.speed*3.6>300,String(v.speed*3.6));
  assert.equal(v.gear,7);
  let impact=0;
  for(let i=0;i<240;i++){
    simulate(v,{...neutral,gas:1,steer:1},track,cars[2],2501+i);
    impact=Math.max(impact,v.impact);
  }
  assert.ok(impact>0);
  assert.ok(Math.abs(v.offset)<=track.route.width/2-1);
  assert.ok(v.damage>.05,'a high-speed barrier hit should leave more than a faint panel mark');
  assert.ok(Math.max(...v.dents)>.15,'the struck panel should accumulate visible deformation');
});
test('manual transmission holds a gear until a shift command and cuts torque at redline',()=>{
  const track=makeTrack({...tracks.get('b')!.route,anchors:[[139.76,35.58,10],[139.76,35.67,10]],features:[]});
  const manual=spawn();
  for(let tick=1;tick<=2400;tick++)simulate(manual,{...neutral,gas:1,manual:true},track,cars[0],tick);
  assert.equal(manual.gear,1,'MT must not upshift on its own');
  assert.ok(manual.speed*3.6<62,'the car should reach first gear redline without accelerating through it');
  const redline=manual.rpm;
  simulate(manual,{...neutral,gas:1,manual:true,gearUp:true},track,cars[0],2401);
  assert.equal(manual.gear,2,'one shift input should change exactly one gear');
  for(let tick=2402;tick<=2410;tick++)simulate(manual,{...neutral,gas:1,manual:true},track,cars[0],tick);
  assert.ok(manual.rpm<redline-1000,'upshifting should drop engine RPM');
  simulate(manual,{...neutral,gas:1,manual:true,gearDown:true},track,cars[0],2411);
  assert.equal(manual.gear,2,'a downshift that would over-rev the engine should be rejected');
  const automatic=spawn();
  for(let tick=1;tick<=2400;tick++)simulate(automatic,{...neutral,gas:1},track,cars[0],tick);
  assert.ok(automatic.gear>1,'AT should continue shifting automatically');
});
test('automatic drift follows steering lift and wet roads break rear grip sooner',()=>{
  const base=tracks.get('b')!.route;
  const track=makeTrack({...base,id:'drift-test',width:40,anchors:Array.from({length:65},(_,i)=>
    [base.origin[0]+i*.0001,base.origin[1],0] as [number,number,number]),features:[]});
  const drive=(wet:boolean,steer:number)=>{
    const v={...spawn(),speed:45,throttle:1,s:100,offset:0};
    for(let tick=1;tick<=40;tick++)
      simulate(v,{...neutral,gas:tick<15?1:.12,steer},track,cars[0],tick,wet);
    return {slide:v.slide,angle:Math.abs(v.yaw-v.direction)};
  };
  const dryStraight=drive(false,0),dryTurn=drive(false,.55),wetTurn=drive(true,.55);
  assert.ok(dryStraight.slide<.01,'straight driving should stay planted');
  assert.ok(dryTurn.slide>.4,'lift-off and steering should induce a controllable slide automatically');
  assert.ok(dryTurn.angle>.04,'rear slip should rotate the body relative to its path');
  assert.ok(wetTurn.slide>dryTurn.slide,'wet pavement should induce more rear slip under the same inputs');
});
test('race countdown uses exact wall-clock seconds and schedules enough preparation time',()=>{
  const now=Date.UTC(2026,11,14,13,0,8,125);
  const startAt=scheduleRaceStartAt(now);
  assert.equal(startAt%1000,0,'the shared start must fall on a whole-second boundary');
  assert.ok(startAt-now>=RACE_START_LEAD_MS&&startAt-now<RACE_START_LEAD_MS+1000);
  assert.equal(countdownLabel(startAt-3000,startAt),'3');
  assert.equal(countdownLabel(startAt-2000,startAt),'2');
  assert.equal(countdownLabel(startAt-1000,startAt),'1');
  assert.equal(countdownLabel(startAt,startAt),'GO');
  assert.equal(countdownLabel(startAt+901,startAt),'');
});
interface Packet {type:string; id?:string; from?:string; to?:string; payload?:unknown; room?:RoomState; message?:string; text?:string; emote?:boolean; serverNow?:number; echo?:number}
let server:ChildProcess, endpoint:string;
const sockets:WebSocket[]=[];
before(async()=>{
  const probe=createServer().listen(0,'127.0.0.1');
  await once(probe,'listening');
  const addr=probe.address();
  assert.ok(addr&&typeof addr==='object');
  await new Promise<void>(resolve=>probe.close(()=>resolve()));
  endpoint='ws://127.0.0.1:'+addr.port+'/race';
  server=launch(process.execPath,['--import','tsx','src/server/index.ts'],{
    env:{...process.env,NODE_ENV:'production',PORT:String(addr.port),HOST:'127.0.0.1'},
    stdio:['ignore','pipe','pipe']
  });
  for(let i=0;i<100;i++){
    if(server.exitCode!==null)throw new Error('Test server exited early');
    const response=await fetch('http://127.0.0.1:'+addr.port+'/health').catch(()=>null);
    if(response?.ok)return;
    await delay(25);
  }
  throw new Error('Test server did not start');
});
after(()=>{
  for(const ws of sockets)ws.terminate();
  server?.kill();
});
async function driver(){
  const ws=new WebSocket(endpoint,{origin:new URL(endpoint).origin.replace(/^ws:/,'http:').replace(/^wss:/,'https:')});
  sockets.push(ws);
  const events:Packet[]=[];
  let latestRoom:RoomState|undefined;
  ws.on('message',(raw,isBinary)=>{
    if(isBinary){const bytes=Array.isArray(raw)?Buffer.concat(raw):raw;const snapshot=decodeRaceSnapshot(bytes as Uint8Array);if(snapshot&&latestRoom)events.push({type:'snapshot',room:applyRaceSnapshot(latestRoom,snapshot)});return;}
    const packet=JSON.parse(raw.toString()) as Packet;if(packet.room)latestRoom=packet.room;events.push(packet);
  });
  await once(ws,'open');
  function send(body:object){ws.send(JSON.stringify(body));}
  async function wait(predicate:(p:Packet)=>boolean,timeout=2700){
    const until=performance.now()+timeout;
    for(;;){
      const i=events.findIndex(predicate);
      if(i>=0)return events.splice(i,1)[0];
      if(performance.now()>until)throw new Error('Packet timeout. '+JSON.stringify(events.slice(-1)));
      await delay(12);
    }
  }
  const hello=await wait(p=>p.type==='hello');
  return {ws,id:hello.id!,send,wait,get room(){return [...events].reverse().find(packet=>packet.room)?.room;}};
}
test('production websocket rejects a missing or foreign origin',async()=>{
  for(const origin of [undefined,'https://attacker.invalid']){
    const ws=new WebSocket(endpoint,origin?{origin}:{});
    sockets.push(ws);
    await new Promise<void>((resolve,reject)=>{
      const timer=setTimeout(()=>{ws.terminate();reject(new Error('Rejected WebSocket handshake timed out'));},1800);
      ws.once('open',()=>{clearTimeout(timer);ws.terminate();reject(new Error('Unexpectedly accepted WebSocket handshake'));});
      ws.once('error',()=>{clearTimeout(timer);resolve();});
      ws.once('close',()=>{clearTimeout(timer);resolve();});
    });
  }
});
test('five drivers can race with authoritative snapshots, chat, emotes, WebRTC signaling and host transfer',async()=>{
  const clients=await Promise.all(Array.from({length:6},()=>driver()));
  const [owner, guest, third, fourth, fifth, extra]=clients;
  owner.send({type:'create',track:'b',name:'Test leader',car:0});
  const created=(await owner.wait(p=>p.type==='room')).room!;
  assert.equal(created.host,owner.id);
  for(const [i,p] of [guest,third,fourth,fifth].entries()){
    p.send({type:'join',code:created.code,name:'Test '+i,car:i%3});
    await p.wait(event=>event.type==='room'&&event.room!.players.length===i+2);
  }
  extra.send({type:'join',code:created.code,name:'Sixth'});
  assert.match((await extra.wait(p=>p.type==='error')).message!,/満員/);
  const offer={description:{type:'offer',sdp:'v=0\r\na=mid:0\r\n'}};
  guest.send({type:'rtc-signal',to:owner.id,payload:offer});
  const relayed=await owner.wait(p=>p.type==='rtc-signal');
  assert.equal(relayed.from,guest.id);
  assert.deepEqual(relayed.payload,offer);
  guest.send({type:'chat',text:'おつかれさま'});
  assert.equal((await fourth.wait(p=>p.type==='chat')).text,'おつかれさま');
  fifth.send({type:'emote',text:'🏁'});
  assert.equal((await owner.wait(p=>p.type==='chat'&&p.emote===true)).text,'🏁');
  for(const c of [guest,third,fourth]) c.send({type:'vote',day:true,track:'hakone'});
  await owner.wait(p=>p.room?.players.filter(d=>d.vote==='hakone'&&d.day).length===3);
  owner.send({type:'pulse',echo:12345});
  const clockProbe=await owner.wait(p=>p.echo===12345);
  assert.ok(Math.abs(Date.now()-clockProbe.serverNow!)<500,'pulse response should include a fresh server epoch for clock synchronization');
  owner.send({type:'start'});
  const preparing=await owner.wait(p=>p.room?.phase==='preparing');
  assert.ok(preparing.room!.prepareDeadlineAt!>Date.now());
  owner.send({type:'ready'});
  await delay(100);
  assert.equal(owner.room?.phase,'preparing','one prepared device must not start a multiplayer countdown');
  for(const client of clients.slice(1,5))client.send({type:'ready'});
  await owner.wait(p=>p.room?.phase==='syncing');
  owner.send({type:'sync-ack'});
  await delay(100);
  assert.equal(owner.room?.phase,'syncing','the server waits for every device sync acknowledgement');
  for(const client of clients.slice(1,5))client.send({type:'sync-ack'});
  const arming=await owner.wait(p=>p.room?.phase==='arming');
  const candidate=arming.room!.startAt!;
  owner.send({type:'display-ready',startAt:candidate});
  await delay(100);
  assert.equal(owner.room?.phase,'arming','the server waits for every display-ready acknowledgement');
  for(const client of clients.slice(1,5))client.send({type:'display-ready',startAt:candidate});
  const decision=await owner.wait(p=>p.room?.phase==='countdown');
  assert.equal(decision.room!.track,'hakone');
  assert.equal(decision.room!.day,true);
  assert.equal(typeof decision.room!.wet,'boolean');
  assert.ok(decision.room!.seed!>0);
  assert.ok(decision.room!.startAt!%1000===0,'the server publishes one shared whole-second epoch');
  assert.ok(decision.room!.startAt!-decision.serverNow!>=RACE_START_LEAD_MS-1000,'the countdown gives all ready devices preparation margin');
  const shared=(await guest.wait(p=>p.room?.phase==='countdown')).room!;
  assert.equal(shared.seed,decision.room!.seed);
  assert.equal(shared.wet,decision.room!.wet);
  assert.equal(shared.startAt,decision.room!.startAt);
  await Promise.all(clients.slice(0,5).map(client=>client.wait(p=>p.room?.phase==='race',RACE_START_LEAD_MS+3000)));
  for(let seq=1;seq<=35;seq++){
    for(const client of clients.slice(0,5))client.send({type:'input',seq,gas:1,lights:seq>15,manual:client===owner,gearUp:client===owner&&seq===1,position:999999});
    await delay(16);
  }
  const snapshot=(await guest.wait(p=>p.type==='snapshot'&&p.room!.players.every(p=>p.ack>=25))).room!;
  for(const p of snapshot.players){
    assert.ok(p.state.speed>2&&p.state.s<80);
    assert.equal(p.state.lights,true);
  }
  assert.equal(snapshot.players.find(p=>p.id===owner.id)!.state.gear,2,'server must preserve the online player\'s manual upshift');
  owner.send({type:'input',seq:36,gas:1,lights:true,manual:true,gearDown:true});
  const shiftedBack=(await guest.wait(p=>p.type==='snapshot'&&p.room!.players.find(d=>d.id===owner.id)!.ack>=36)).room!;
  assert.equal(shiftedBack.players.find(p=>p.id===owner.id)!.state.gear,1,'server must apply the online player\'s manual downshift');
  owner.send({type:'leave'});
  await guest.wait(p=>p.type==='room'&&p.room?.host===guest.id&&p.room.players.length===4);
});

test('contact dents facing panels only and heat dissipates off the brake',()=>{
  const track=tracks.get('b')!;
  const drivers=[0,1].map(slot=>({slot,id:String(slot),car:0,name:'Test',ack:0,state:spawn(slot)}));
  const [a,b]=drivers.map(p=>p.state);
  a.offset=b.offset=0;
  b.s=a.s+4;
  a.speed=85;
  b.speed=55;
  const baseline={...a};
  resolveContacts(drivers,track);
  assert.ok(a.dents[3]>0&&b.dents[2]>0);
  assert.deepEqual(baseline.dents,[0,0,0,0]);
  assert.ok(a.speed<85&&b.speed>55);
  for(let i=1;i<=180;i++)simulate(a,{...neutral,brake:1},track,cars[0],i);
  const heat=a.heat;
  assert.ok(heat>.45);
  for(let i=181;i<=600;i++)simulate(a,neutral,track,cars[0],i);
  assert.ok(a.heat<heat);
});

test('overlapping cars at matching speed resolve separation and record a light scrape',()=>{
  const track=tracks.get('b')!;
  const drivers=[0,1].map(slot=>({slot,id:String(slot),car:0,name:'Test',ack:0,state:spawn(slot)}));
  const [a,b]=drivers.map(p=>p.state);
  a.s=b.s=120;
  a.offset=0;
  b.offset=1.3;
  a.speed=b.speed=35;
  let maxLateralStep=0;
  for(let frame=0;frame<12;frame++){
    const before=Math.abs(b.offset-a.offset);
    resolveContacts(drivers,track);
    maxLateralStep=Math.max(maxLateralStep,Math.abs(Math.abs(b.offset-a.offset)-before));
  }
  assert.ok(Math.abs(b.offset-a.offset)>=2.04-1e-9,'cars are separated to their collision width');
  assert.ok(maxLateralStep<=.32+1e-9,'body separation must spread lateral correction over several simulation ticks');
  assert.ok(a.dents[1]>0&&b.dents[0]>0,'overlap leaves a light mark even with near-zero closing speed');
  assert.ok(a.impact>0&&b.impact>0);
});

test('hard online side impacts cap lateral separation and uncommanded yaw per tick',()=>{
  const track=tracks.get('b')!;
  const drivers=[0,1].map(slot=>({slot,id:String(slot),car:0,name:'Test',ack:0,state:spawn(slot)}));
  const [a,b]=drivers.map(p=>p.state);
  a.s=b.s=180;a.offset=0;b.offset=.15;a.speed=b.speed=52;a.slip=30;b.slip=-30;
  let maxPositionStep=0,maxYawStep=0;
  for(let frame=0;frame<16;frame++){
    const offsetA=a.offset,offsetB=b.offset,yawA=a.direction,yawB=b.direction;
    resolveContacts(drivers,track);
    maxPositionStep=Math.max(maxPositionStep,Math.abs(a.offset-offsetA),Math.abs(b.offset-offsetB));
    maxYawStep=Math.max(maxYawStep,Math.abs(a.direction-yawA),Math.abs(b.direction-yawB));
  }
  assert.ok(maxPositionStep<=.16+1e-9,'each car moves at most 16 cm per collision tick');
  assert.ok(maxYawStep<=.045+1e-9,'the contact cannot snap steering direction');
  assert.ok(Math.abs(b.offset-a.offset)>=2.04-1e-9,'overlap still resolves without tunneling');
});

test('repeated parallel side contact cannot create an uncommanded steering snap',()=>{
  const track=tracks.get('b')!;
  const drivers=[0,1].map(slot=>({slot,id:String(slot),car:0,name:'Test',ack:0,state:spawn(slot)}));
  const [a,b]=drivers.map(p=>p.state);
  a.s=b.s=120;a.offset=0;b.offset=1.2;a.speed=b.speed=52;
  for(let frame=0;frame<120;frame++)resolveContacts(drivers,track);
  assert.ok(Math.abs(b.offset-a.offset)>=2.04-1e-9,'collision bodies must no longer interpenetrate');
  assert.ok(Math.abs(a.direction)<1e-10&&Math.abs(b.direction)<1e-10,'parallel same-speed impact must not turn either car');
  assert.ok(Math.abs(a.slip)<1e-10&&Math.abs(b.slip)<1e-10,'neutral steering must preserve zero lateral velocity');
});

test('no agreement randomizes the full grid, tied majorities select a leader',()=>{
  const grid=['a','b','c','d'];
  assert.equal(ballot(['a','b'],grid,()=>.99),'d');
  assert.equal(ballot(['a','b','a','b'],grid,()=>.99),'b');
  assert.equal(ballot([false,true],[false,true],()=>0),false);
});

test('a faster late crossing cannot steal a win or change the order behind it',()=>{
  const track=tracks.get('b')!;
  const line=finishDistance(track);
  const previous=[line-.1,line-.9,line-12,line-12.5];
  const drivers=previous.map((s,slot)=>({
    id:String(slot),slot,ack:0,name:'Racer',car:0,
    state:{...spawn(slot),s:s+[.2,1.5,.1,.9][slot]}
  }));
  assert.ok(finishFrame(drivers,previous,track,120));
  const [a,b,c,d]=drivers.map(p=>p.state);
  assert.ok(Math.abs(a.finish-119.5)<1e-8);
  assert.equal(b.finish,0);
  assert.ok(c.s>d.s);
});

test('throttle lift preserves momentum and initiates automatic drift in a bend',()=>{
  const track=tracks.get('b')!;
  const car=cars[0];
  const v={...spawn(),speed:car.top+11,throttle:1,steer:.18};
  simulate(v,{...neutral,steer:1},track,car,1);
  assert.ok(v.speed>car.top+10);
  assert.ok(v.slide>0);
  for(let i=2;i<80;i++)simulate(v,neutral,track,car,i);
  assert.ok(v.slide<.04);
});

test('high-speed steering retains authority and automatic drift develops a visible chassis angle',()=>{
  const base=tracks.get('b')!.route;
  const track=makeTrack({...base,id:'steering-test',width:40,anchors:Array.from({length:65},(_,i)=>
    [base.origin[0]+i*.0001,base.origin[1],0] as [number,number,number]),features:[]});
  assert.ok(wheelAngle(1,40)>.2,'highway steering angle must not collapse with speed squared');
  const v={...spawn(),speed:45,throttle:1,s:100,offset:0};
  for(let tick=1;tick<=40;tick++)
    simulate(v,{...neutral,steer:.55,gas:tick<15?1:.12},track,cars[0],tick);
  assert.ok(v.slide>.4,'lift-off and steering should build a stable drift state');
  assert.ok(Math.abs(v.yaw-v.direction)>.08,'the chassis should visibly rotate relative to its travel direction');
  assert.ok(v.speed>20,'the drift should preserve momentum instead of stopping the car');
});

test('countersteering catches a fast slide without a speed-killing snap',()=>{
  const base=tracks.get('b')!.route;
  const track=makeTrack({...base,id:'countersteer-test',width:40,anchors:Array.from({length:65},(_,i)=>
    [base.origin[0]+i*.0001,base.origin[1],0] as [number,number,number]),features:[]});
  const v={...spawn(),speed:45,throttle:1,s:100,offset:0};
  for(let tick=1;tick<=20;tick++)
    simulate(v,{...neutral,steer:.45,gas:tick<10?1:.12},track,cars[0],tick);
  const speedBeforeCatch=v.speed;
  for(let tick=21;tick<=80;tick++)simulate(v,{...neutral,steer:-.3,gas:.45},track,cars[0],tick);
  assert.ok(v.yaw-v.direction<-.05,'countersteering should catch and rotate the chassis through the slide');
  assert.ok(v.speed>speedBeforeCatch-2,'catching a slide should retain momentum');
  assert.ok(Math.abs(v.offset)<track.route.width/2-1,'countersteering should keep the car on the road');
});
import {traffic,hitTraffic} from '../src/shared/traffic.js';
import {pose} from '../src/shared/physics.js';

test('neutral steering preserves world heading and crosses the curved road edge',()=>{
  const t=tracks.get('c1')!;
  const v={...spawn(),speed:38,offset:0,s:700};
  const initial=pose(v,t).heading;
  for(let i=1;i<600;i++){
    simulate(v,neutral,t,cars[0],i);
    if(v.impact>0)return;
    assert.ok(Math.abs(angleDifference(initial,pose(v,t).heading))<1e-7);
  }
  assert.fail('unsteered car should reach a barrier');
});

test('analog wheel angle is continuous and progressively tighter steering lock is available at low speed',()=>{
  assert.ok(wheelAngle(.25,20)>0&&wheelAngle(.25,20)<wheelAngle(.5,20));
  assert.ok(wheelAngle(1,8)>wheelAngle(1,65),'slow corners should have more available steering lock');
  assert.equal(wheelAngle(0,30),0,'centered steering must remain exactly straight');
});

test('progressive steering gives precise center control and keeps right-side direction consistent',()=>{
  const quarter=Math.abs(steeringInput(.25,false,false,0));
  const half=Math.abs(steeringInput(.5,false,false,0));
  const threeQuarter=Math.abs(steeringInput(.75,false,false,0));
  const fastHalf=Math.abs(steeringInput(.5,false,false,0,4));
  assert.ok(quarter<.11,'a small slider movement should produce a small steering response');
  assert.ok(half>.25&&half<.30,'the center half of the slider should allow fine correction');
  assert.ok(quarter<half&&half<threeQuarter,'steering should increase progressively with slider travel');
  assert.ok(fastHalf>half&&fastHalf<=half*1.12,'faster handle movement should raise sensitivity smoothly, with a bounded maximum');
  assert.ok(Math.abs(steeringInput(.8,false,false,0))<.8,'the sensitivity is lower through the working range');
  assert.ok(steeringInput(0,false,true,0)<0,'keyboard right should steer toward screen right');
  assert.ok(steeringInput(0,true,false,0)>0,'keyboard left should steer toward screen left');
  assert.ok(steeringInput(0,false,false,-.6)<0,'gamepad right should steer toward screen right');
  assert.ok(Math.abs(steeringInput(0,false,true,0))<=.92,'digital steering is slightly calmer at full input');
  assert.ok(Math.abs(steeringInput(.5,false,false,0,0,1.2))>half,'the steering sensitivity setting scales slider response');
});

test('button steering ramps gently, recenters smoothly, and retains movement-rate sensitivity',()=>{
  let value=0;
  const first=stepButtonSteering(value,.58,1/60);value=first.value;
  assert.ok(value>0&&value<.04,'a button tap should not snap to full lock');
  assert.ok(first.rate>0&&first.rate<=1.9,'the measured digital-wheel travel speed is bounded');
  for(let i=0;i<12;i++)value=stepButtonSteering(value,.58,1/60).value;
  assert.ok(value<.42,'button hold ramps more gently than the former .76 target');
  const release=stepButtonSteering(value,0,1/60);
  assert.ok(release.value>0&&release.value<value,'release eases back toward center');
  assert.ok(Math.abs(steeringInput(0,false,false,value,first.rate))>Math.abs(steeringInput(0,false,false,value,0)),
    'quick handle movement modestly increases sensitivity');
  const gentle=stepButtonSteering(0,.58,1/60,.6),sharp=stepButtonSteering(0,.58,1/60,1.4);
  assert.ok(gentle.value<first.value&&sharp.value>first.value,'the steering sensitivity setting controls button ramp speed too');
});

test('guardrail contact sheds only one modest speed step and nudges the car away without straightening it',()=>{
  const track=tracks.get('b')!;
  const v={...spawn(),speed:40,offset:track.route.width/2-.7,direction:.36,yaw:.30};
  const initialSpeed=v.speed,initialDirection=v.direction;
  simulate(v,neutral,track,cars[0],1);
  const loss=initialSpeed-v.speed;
  assert.ok(loss>3.7&&loss<4.4,`a rail touch should lose roughly 14 km/h once, got ${loss*3.6} km/h`);
  assert.ok(v.direction<initialDirection-.04,'the rebound should point gently back toward the road');
  assert.ok(v.direction>.15,'contact must not force the car to face straight down the road');
  const afterFirst=v.speed;
  for(let tick=2;tick<20;tick++)simulate(v,neutral,track,cars[0],tick);
  assert.ok(afterFirst-v.speed<.6,'continuous rail contact must not drain speed every simulation frame');
  assert.ok(Math.abs(v.offset)<=track.route.width/2-1);
});

test('arcade grip carries overspeed hairpins at 144 km/h and flowing bends at 173 km/h on dry and wet roads',()=>{
  const r=40;
  const t=makeTrack({...tracks.get('b')!.route,origin:[0,0],anchors:Array.from({length:65},(_,i)=>{
    const a=i*Math.PI/64;return [r*(1-Math.cos(a))/111320,-r*Math.sin(a)/110950,10] as [number,number,number];
  })});
  function trial(speed:number,radius:number,wet=false){
    const course=makeTrack({...t.route,anchors:Array.from({length:65},(_,i)=>{
      const a=i*Math.PI/64;return [radius*(1-Math.cos(a))/111320,-radius*Math.sin(a)/110950,10] as [number,number,number];
    })});
    const v={...spawn(),offset:0,speed};
    let minSpeed=speed;
    for(let i=1;i<750&&!v.finish;i++){
      const cmd=aiInput(v,course,0,speed,wet);
      simulate(v,{...cmd,gas:.12,brake:0},course,cars[0],i,wet);
      minSpeed=Math.min(minSpeed,v.speed);
      if(v.impact)return 0;
    }
    return v.finish?minSpeed:0;
  }
  assert.ok(trial(15,40)>14);
  assert.ok(trial(40,32)>39.5,'144 km/h should carry a tight 32 m-radius hairpin without lifting');
  assert.ok(trial(40,32,true)>39.5,'wet grip should preserve the same tight-corner confidence');
  assert.ok(trial(48,40)>47,'173 km/h should carry a 40 m-radius bend without lifting');
  assert.ok(trial(48,40,true)>47,'wet grip should preserve high-speed cornering confidence');
  assert.ok(trial(64,45)>61,'230 km/h should carry a broad 45 m-radius bend without an abrupt lift');
  assert.ok(trial(64,45,true)>61,'wet grip should preserve confidence through a broad high-speed bend');
});

test('a traffic timetable is shared across render distances and responds to rear and side impacts',()=>{
  const t=tracks.get('b')!;
  const convoy=traffic(t,2345,146,100,400);
  assert.ok(convoy.length>1);
  const car=convoy[0], s=car.state.s;
  const local=traffic(t,2345,146,s,8);
  assert.deepEqual(local.find(d=>d.id===car.id),car);
  const v={...spawn(),s:s-3.7,offset:car.state.offset,speed:75};
  hitTraffic(v,local,t);
  assert.ok(v.speed<75&&v.speed>=8&&v.impact>0&&v.dents[3]>0,'rear impact should reduce speed without draining all momentum');
  const side={...spawn(),s,offset:car.state.offset+.9,slip:-4,speed:30};
  let maxLateralStep=0;
  for(let frame=0;frame<8;frame++){
    const before=side.offset;
    hitTraffic(side,local,t);
    maxLateralStep=Math.max(maxLateralStep,Math.abs(side.offset-before));
  }
  assert.ok(Math.abs(side.offset-car.state.offset)>=2.03&&side.dents[0]>0);
  assert.ok(maxLateralStep<=.20+1e-9,'traffic impacts must separate gradually, not teleport the racer sideways');
});

test('traffic is displaced on both axes, brakes, recovers its lane and retains panel damage',()=>{
  const t=tracks.get('b')!,seed=2309,tick=215;
  for(const lateral of [false,true]){
    const [target]=traffic(t,seed,tick,180,440);
    const b=target.state;
    const hits:import('../src/shared/physics.js').Reactions={};
    const v={...spawn(),offset:b.offset+(lateral?1.96:0),s:b.s-(lateral?0:4.35),speed:60,slip:-6};
    hitTraffic(v,[target],t,hits,tick);
    const sample=(ticks:number,apply:boolean)=>traffic(t,seed,tick+ticks,b.s+ticks*.33,300,apply?hits:undefined).find(d=>d.id===target.id)!.state;
    const early=sample(8,true),normal=sample(8,false);
    assert.ok(early.braking&&early.impact>0);
    assert.ok(early.dents[lateral?1:2]>0);
    assert.equal(v.panel,lateral?0:3);
    if(lateral)assert.ok(early.offset<normal.offset&&early.yaw<0);
    else assert.ok(early.s>normal.s&&early.speed>normal.speed);
    assert.ok(sample(75,true).speed<sample(75,false).speed);
    const later=sample(900,true);
    assert.ok(Math.abs(later.offset-sample(900,false).offset)<.03);
    assert.ok(Math.abs(later.s-sample(900,false).s)<.02);
    assert.deepEqual(later.dents,early.dents);
    assert.ok(!later.braking);
  }
});

test('traffic alternates lanes and stays separated across all twenty routes',()=>{
  for(const [id,t] of tracks)for(const seed of [81,2309])for(const tick of [900,12690,18000]){
    const cars=traffic(t,seed,tick,t.length*.5,t.length/2);
    cars.sort((a,b)=>a.state.s-b.state.s);
    for(let i=1;i<cars.length;i++)assert.ok(cars[i].state.s-cars[i-1].state.s>=35.99,id+' traffic pack at '+tick);
    for(const car of cars){
      const lane=Number(car.id.slice('traffic-'.length))%2;
      const center=(lane===0?1:-1)*t.route.width*.195;
      assert.ok(Math.abs(car.state.offset-center)<=Math.min(.42,t.route.width*.045)+.03,id+' wander leaves lane');
    }
  }
  for(const id of ['iroha','iroha-0','iroha-1','iroha-2','hakone']){
    const t=tracks.get(id)!;
    const at=t.length*.48,near=traffic(t,81,1200,at,500),vehicle=near[0];
    assert.ok(vehicle);
    const advanced=traffic(t,81,1260,t.length*.5,t.length/2).find(car=>car.id===vehicle.id);
    assert.ok(advanced&&advanced.state.s>vehicle.state.s+5,id+' traffic should progress down the course');
    const offsets=[];
    for(let step=1;step<=10;step++){
      const later=traffic(t,81,1200+step*60,t.length*.5,t.length/2).find(car=>car.id===vehicle.id);
      if(later)offsets.push(later.state.offset);
    }
    assert.ok(offsets.length>=8&&Math.max(...offsets)-Math.min(...offsets)>.06,id+' traffic should move laterally over time');
  }
});

test('rear-ending a slow traffic car keeps some speed without allowing pass-through',()=>{
  const t=tracks.get('iroha')!,seed=812,tick=1200;
  const target=traffic(t,seed,tick,200,500)[0];
  assert.ok(target);
  const b=target.state,hits:import('../src/shared/physics.js').Reactions={};
  const player={...spawn(),s:b.s-2,offset:b.offset,speed:38};
  hitTraffic(player,[target],t,hits,tick);
  assert.ok(player.speed>=8&&player.speed<38,'impact retains forward momentum');
  assert.ok(player.s<b.s,'the player remains behind the blocking vehicle');
  let blocker=b;
  for(let frame=1;frame<=20;frame++){
    player.s+=player.speed/60;
    const current=traffic(t,seed,tick+frame,player.s,18,hits).find(car=>car.id===target.id);
    assert.ok(current,'the blocking vehicle stays in collision range');
    blocker=current.state;
    hitTraffic(player,[current],t,hits,tick+frame);
    assert.ok(player.s<blocker.s+1,'repeated contact cannot move the player through the vehicle');
  }
});

test('a same-speed traffic scrape synchronizes light damage without inventing a collision impulse',()=>{
  const t=tracks.get('b')!,seed=881,tick=240;
  const [target]=traffic(t,seed,tick,180,440);
  const b=target.state,hits:import('../src/shared/physics.js').Reactions={};
  const v={...spawn(),offset:b.offset+.9,s:b.s,speed:b.speed,slip:b.slip};
  hitTraffic(v,[target],t,hits,tick);
  assert.ok(v.dents[0]>0&&hits[target.id].dents[1]>0);
  assert.ok(Math.abs(v.offset-(b.offset+.9))<=.32+1e-9,'traffic contact must not teleport the racer sideways');
  assert.ok(v.impact>0&&hits[target.id].force<.11,'scrape must stay below the braking-impact threshold');
  const resolved=traffic(t,seed,tick+1,b.s,440,hits).find(d=>d.id===target.id)!;
  assert.ok(resolved.state.dents[1]>0);
  assert.ok(Math.abs(resolved.state.offset-b.offset)>0,'the general car is displaced by the scrape');
});

test('traffic cannot enter from behind the starting grid while players wait',()=>{
  for(const track of tracks.values())for(const seed of [1,23,713]){
    for(let tick=0;tick<3600;tick+=12){
      assert.equal(traffic(track,seed,tick,20,12,{}).length,0,track.route.id);
    }
  }
});
