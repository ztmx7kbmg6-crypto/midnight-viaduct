import {test} from 'node:test';
import assert from 'node:assert/strict';
import {REMOTE_GAP_MAX_SECONDS,REMOTE_PREDICTION_LIMIT_SECONDS,RemoteSnapshotBuffer} from '../src/client/netcode.js';
import {stepRemoteMotion} from '../src/client/remote-motion.js';
import {cars,simulate,spawn,STEP,type State} from '../src/shared/physics.js';
import {tracks} from '../src/shared/tracks.js';

test('remote prediction follows the same fixed vehicle physics on a bend without mutating the snapshot',()=>{
  const track=tracks.get('c1')!,base:State={...spawn(),s:250,speed:35,offset:0,direction:.02,yaw:.02,steer:.04,throttle:.7};
  const original=structuredClone(base),expected=structuredClone(base);
  let predicted=base;
  for(let i=0;i<Math.round(REMOTE_GAP_MAX_SECONDS/STEP);i++){
    simulate(expected,{gas:.7,brake:0,steer:.04,lights:true,manual:false,gearUp:false,gearDown:false},track,cars[0],i+1,false);
    predicted=stepRemoteMotion(predicted,track,cars[0],false);
  }
  assert.deepEqual(base,original);
  for(const key of ['s','offset','direction','yaw','speed','steer'] as const)
    assert.ok(Math.abs(predicted[key]-expected[key])<1e-8,`${key} differs from the fixed vehicle simulation`);
  assert.ok(predicted.s>base.s+20,'the predicted car continues moving');
});

test('older predictions gradually use NPC look-ahead to follow a bend',()=>{
  const track=tracks.get('c1')!,anchor:State={...spawn(),s:190,offset:0,speed:25,direction:0,yaw:0,steer:0,throttle:.5};
  let guided=anchor,straight=anchor;
  for(let i=0;i<48;i++){
    guided=stepRemoteMotion(guided,track,cars[0],false,i*STEP,anchor);
    straight=stepRemoteMotion(straight,track,cars[0],false,0,anchor);
  }
  assert.ok(Math.abs(guided.offset)<Math.abs(straight.offset),'look-ahead should reduce drift away from the observed lane');
  assert.ok(guided.s>anchor.s+15&&Math.abs(guided.offset)<track.route.width/2-1);
});

test('server gap prediction advances for 0.8 seconds and then remains bounded',()=>{
  const buffer=new RemoteSnapshotBuffer(),base={...spawn(),s:0,offset:0,direction:0,speed:30};
  const step=(state:State)=>({...state,s:state.s+state.speed*STEP});
  buffer.push({tick:0,receivedAt:1000,state:base});
  const start=buffer.sampleLive(1100,.8,10,1000,step)!;
  let previous=start.s;
  for(let now=1117;now<=1850;now+=17){
    const state=buffer.sampleLive(now,.8,10,1000,step)!;
    assert.ok(state.s>previous+.35,`car stopped during a brief server gap at ${now}ms`);
    previous=state.s;
  }
  const capped=buffer.sampleLive(3000,.8,10,1000,step)!;
  const later=buffer.sampleLive(4000,.8,10,1000,step)!;
  assert.ok(capped.s<=30*REMOTE_GAP_MAX_SECONDS+1e-6);
  assert.equal(later.s,capped.s,'a long outage cannot extrapolate indefinitely');
});

test('a recovered server stream blends prediction error without stopping or teleporting',()=>{
  const buffer=new RemoteSnapshotBuffer(),base={...spawn(),s:0,offset:0,direction:0,speed:30};
  const step=(state:State)=>({...state,s:state.s+state.speed*STEP});
  let previous:State|undefined,maxStep=0,zeroRun=0,maxZeroRun=0;
  for(let now=1000;now<=4400;now+=1000/60){
    if(now===1000)buffer.push({tick:0,receivedAt:now,state:base});
    // The server reports less progress and a lateral change after a lost burst.
    if(Math.abs(now-1800)<.1)buffer.push({tick:48,receivedAt:now,state:{...base,s:18,offset:1.2}});
    if(now>1800&&Math.abs((now-1800)/ (1000/60)-Math.round((now-1800)/(1000/60)))<1e-6&&Math.round((now-1800)/(1000/60))%2===0){
      const elapsed=(now-1800)/1000;
      buffer.push({tick:48+Math.round(elapsed*60),receivedAt:now,state:{...base,s:18+elapsed*30,offset:1.2}});
    }
    const state=buffer.sampleLive(now,.8,10,1000,step);
    if(!state)continue;
    if(previous&&now>1150){const delta=state.s-previous.s;maxStep=Math.max(maxStep,Math.hypot(delta,state.offset-previous.offset));
      assert.ok(delta>=-1e-6,'recovery must not move the car backwards');
      if(delta<.1){zeroRun++;maxZeroRun=Math.max(maxZeroRun,zeroRun);}else zeroRun=0;
    }
    previous=state;
  }
  assert.ok(maxStep<1.3,`recovery jumped ${maxStep.toFixed(2)}m in one frame`);
  assert.ok(maxZeroRun<=2,`recovery froze for ${maxZeroRun} frames`);
  assert.ok(previous&&Math.abs(previous.offset-1.2)<.05,'lateral correction converges to the server');
  const expected=18+(4400-1800-buffer.bufferTicks*1000/60)/1000*30;
  assert.ok(previous&&Math.abs(previous.s-expected)<1.5,`longitudinal correction did not converge: ${previous?.s} vs ${expected}`);
});

test('vehicle rendering survives jitter, dropped packets and an 800 ms blackout',()=>{
  const track=tracks.get('b')!,server:State={...spawn(),s:100,offset:0,speed:30,direction:0,yaw:0,steer:0,throttle:.75};
  const packets:Array<{tick:number;state:State;receivedAt:number}>=[],delays=[12,53,20,78,14,37,61];
  let lastArrival=0;
  for(let tick=0;tick<=360;tick++){
    if(tick%2===0&&!(tick>=90&&tick<138)&&tick%22!==8&&tick%34!==12){
      const at=1000+tick*1000/60;
      lastArrival=Math.max(lastArrival+.01,at+delays[(tick/2)%delays.length]);
      packets.push({tick,receivedAt:lastArrival,state:structuredClone(server)});
    }
    const changed=tick>=105;
    simulate(server,{gas:changed?.4:.75,brake:0,steer:changed?-.015:0,lights:true,manual:false,gearUp:false,gearDown:false},track,cars[0],tick+1,false);
  }
  const buffer=new RemoteSnapshotBuffer(),step=(state:State,age:number,anchor:State)=>stepRemoteMotion(state,track,cars[0],false,age,anchor);
  let cursor=0,previous:State|undefined,slowRun=0,maxSlow=0,maxStep=0,samples=0;
  for(let now=1000;now<=6900;now+=1000/60){
    while(cursor<packets.length&&packets[cursor].receivedAt<=now)buffer.push(packets[cursor++]);
    const state=buffer.sampleLive(now,REMOTE_PREDICTION_LIMIT_SECONDS,track.route.width/2-1,Infinity,step);if(!state)continue;
    if(previous&&now>1200&&now<6800){
      const delta=state.s-previous.s;assert.ok(delta>=-1e-6,'remote position cannot jump backwards');
      maxStep=Math.max(maxStep,Math.hypot(delta,state.offset-previous.offset));samples++;
      if(delta<.05&&state.speed>15){slowRun++;maxSlow=Math.max(maxSlow,slowRun);}else slowRun=0;
    }
    previous=state;
  }
  assert.ok(samples>300);
  assert.ok(maxSlow<=2,`remote car froze for ${maxSlow} frames`);
  assert.ok(maxStep<2,`remote car jumped ${maxStep.toFixed(2)}m in one frame`);
});

test('a car that stopped during the gap smoothly returns to its actual position',()=>{
  const buffer=new RemoteSnapshotBuffer(),base={...spawn(),s:0,offset:0,direction:0,speed:30};
  const step=(state:State)=>({...state,s:state.s+state.speed*STEP});
  buffer.push({tick:0,receivedAt:1000,state:base});
  let previous:State|undefined,maxStep=0;
  for(let frame=0;frame<=600;frame++){
    const now=1000+frame*1000/60;
    if(frame>=48&&frame%2===0)buffer.push({tick:frame,receivedAt:now,state:{...base,s:5,speed:0}});
    const state=buffer.sampleLive(now,.8,10,1000,step)!;
    if(previous)maxStep=Math.max(maxStep,Math.abs(state.s-previous.s));
    previous=state;
  }
  assert.ok(maxStep<1,'reconciliation must not snap to a stop');
  assert.ok(Math.abs(previous!.s-5)<.1,`stopped vehicle remained at ${previous!.s}`);
});
