import {test} from 'node:test';
import assert from 'node:assert/strict';
import {decodePeerPose,encodePeerPose,PeerPoseBuffer} from '../src/client/netcode.js';
import {spawn} from '../src/shared/physics.js';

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

test('peer pose buffer reorders snapshots, absorbs jitter and extrapolates packet loss briefly',()=>{
  const buffer=new PeerPoseBuffer(),base=spawn();
  const push=(tick:number,at:number,s:number)=>{const state={...base,s,speed:30,offset:0,slip:0};buffer.push({tick,state,receivedAt:at});};
  push(0,1000,0);push(6,1104,3);push(3,1051,1.5);push(12,1200,6); // deliberately out of order
  assert.ok(buffer.bufferTicks>=2&&buffer.bufferTicks<=8);
  const sampled=buffer.sample(15);
  assert.ok(sampled);assert.ok(sampled.s>=3&&sampled.s<=6+30*.075+1e-6,'interpolates or briefly extrapolates in tick order');
  const extrapolated=buffer.sample(40);
  assert.ok(extrapolated);assert.ok(extrapolated.s<=6+30*.075+1e-6,'loss extrapolation is capped at 75ms');
  assert.ok(buffer.freshestAt>=1200);
});
