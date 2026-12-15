import assert from 'node:assert/strict';
import {test} from 'node:test';
import {spawn,type RoomState} from '../src/shared/physics.js';
import {applyRaceSnapshot,decodeInput,decodeRaceSnapshot,encodeInput,encodeRaceSnapshot} from '../src/shared/online-wire.js';

test('binary input quantizes the analog controls and round-trips a bounded sequence and echo',()=>{
  const packet=encodeInput({seq:0xfedcba98,echoAt:1234.5,input:{gas:.731,brake:.119,steer:-.642,lights:true,manual:true,gearUp:false,gearDown:true}});
  assert.equal(packet.byteLength,18);
  const decoded=decodeInput(packet)!;
  assert.equal(decoded.seq,0xfedcba98);
  assert.equal(decoded.echoAt,1234.5);
  assert.ok(Math.abs(decoded.input.gas-.731)<=1/255);
  assert.ok(Math.abs(decoded.input.brake-.119)<=1/255);
  assert.ok(Math.abs(decoded.input.steer+.642)<=1/127);
  assert.equal(decoded.input.manual,true);
  assert.equal(decoded.input.gearDown,true);
  assert.equal(decoded.input.gearUp,false);
});

test('race snapshots quantize full driver state, preserve roster metadata and reject truncation',()=>{
  const state=spawn(2);Object.assign(state,{s:1298.427,offset:-1.237,direction:.82341,yaw:.83122,speed:71.239,slip:-8.334,steer:.419,rpm:8273,gear:5,braking:true,pitch:.1341,roll:-.2417,heave:.182,bounce:-.087,impact:.43,railCooldown:.28,panel:1,damage:.37,dents:[.1,.2,.3,.4],heat:.57,slide:.66,throttle:.81,shiftCooldown:.18,finish:0});
  const room:RoomState={code:'WIRE01',track:'c1-2',host:'driver-2',phase:'race',tick:840,start:0,players:[{id:'driver-2',name:'Ada',car:1,slot:2,ack:719,state,vote:'c1-2',day:false}]};
  const bytes=encodeRaceSnapshot(room,new Map([['driver-2',7123.25]]));
  assert.equal(bytes.byteLength,64);
  const decoded=decodeRaceSnapshot(bytes)!;
  assert.equal(decoded.tick,840);assert.equal(decoded.drivers[0].slot,2);assert.equal(decoded.drivers[0].ack,719);assert.equal(decoded.drivers[0].echoAt,7123.25);
  assert.ok(Math.abs(decoded.drivers[0].state.s-state.s)<=.01);
  assert.ok(Math.abs(decoded.drivers[0].state.offset-state.offset)<=.01);
  assert.ok(Math.abs(decoded.drivers[0].state.direction-state.direction)<=.0001);
  assert.ok(Math.abs(decoded.drivers[0].state.speed-state.speed)<=.01);
  assert.ok(Math.abs(decoded.drivers[0].state.steer-state.steer)<=1/127);
  assert.ok(Math.abs(decoded.drivers[0].state.dents[3]-.4)<=1/255);
  const updated=applyRaceSnapshot(room,decoded);
  assert.equal(updated.players[0].name,'Ada');assert.equal(updated.players[0].ack,719);
  assert.equal(decodeRaceSnapshot(bytes.slice(0,-1)),undefined);
});
