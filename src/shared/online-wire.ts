import {clamp,type Input,type State,type RoomState} from './physics.js';

const MAGIC=0x4d,VERSION=1;
export const INPUT_WIRE_BYTES=18;
const SNAPSHOT_HEADER_BYTES=8,DRIVER_BYTES=56;

export interface WireInput {seq:number;input:Input;echoAt:number}
export interface WireDriver {slot:number;ack:number;echoAt:number;state:State}
export interface WireSnapshot {tick:number;drivers:WireDriver[]}

function dataView(data:ArrayBuffer|ArrayBufferView):DataView{
  return data instanceof ArrayBuffer?new DataView(data):new DataView(data.buffer,data.byteOffset,data.byteLength);
}

export function encodeInput(input:WireInput):ArrayBuffer{
  const out=new ArrayBuffer(INPUT_WIRE_BYTES),v=new DataView(out);
  v.setUint8(0,MAGIC);v.setUint8(1,VERSION);v.setUint32(2,input.seq>>>0,true);
  v.setUint8(6,Math.round(clamp(input.input.gas,0,1)*255));
  v.setUint8(7,Math.round(clamp(input.input.brake,0,1)*255));
  v.setInt8(8,Math.round(clamp(input.input.steer,-1,1)*127));
  v.setUint8(9,(input.input.lights?1:0)|(input.input.manual?2:0)|(input.input.gearUp?4:0)|(input.input.gearDown?8:0));
  v.setFloat64(10,Number.isFinite(input.echoAt)?input.echoAt:0,true);
  return out;
}

export function decodeInput(data:ArrayBuffer|ArrayBufferView):WireInput|undefined{
  if(data.byteLength!==INPUT_WIRE_BYTES)return;
  const v=dataView(data);if(v.getUint8(0)!==MAGIC||v.getUint8(1)!==VERSION)return;
  const flags=v.getUint8(9);
  return {seq:v.getUint32(2,true),input:{gas:v.getUint8(6)/255,brake:v.getUint8(7)/255,steer:v.getInt8(8)/127,lights:!!(flags&1),manual:!!(flags&2),gearUp:!!(flags&4),gearDown:!!(flags&8)},echoAt:v.getFloat64(10,true)};
}

export function encodeRaceSnapshot(room:RoomState,echoes:ReadonlyMap<string,number>):ArrayBuffer{
  const players=[...room.players].sort((a,b)=>a.slot-b.slot),out=new ArrayBuffer(SNAPSHOT_HEADER_BYTES+players.length*DRIVER_BYTES),v=new DataView(out);
  v.setUint8(0,MAGIC);v.setUint8(1,VERSION);v.setUint32(2,room.tick>>>0,true);v.setUint8(6,players.length);v.setUint8(7,0);
  let o=SNAPSHOT_HEADER_BYTES;
  for(const player of players){
    const s=player.state;
    v.setUint8(o++,player.slot);v.setInt32(o,Math.round(s.s*100),true);o+=4;
    v.setInt16(o,Math.round(clamp(s.offset,-327.67,327.67)*100),true);o+=2;
    v.setInt16(o,Math.round(clamp(s.direction,-3.27,3.27)*10000),true);o+=2;
    v.setInt16(o,Math.round(clamp(s.yaw,-3.27,3.27)*10000),true);o+=2;
    v.setUint16(o,Math.round(clamp(s.speed,0,655.35)*100),true);o+=2;
    v.setInt16(o,Math.round(clamp(s.slip,-327.67,327.67)*100),true);o+=2;
    v.setInt8(o++,Math.round(clamp(s.steer,-1,1)*127));
    v.setUint16(o,Math.round(clamp(s.rpm,0,6553.5)*10),true);o+=2;
    v.setUint8(o++,Math.round(s.gear));v.setUint8(o++,(s.lights?1:0)|(s.braking?2:0));
    v.setInt16(o,Math.round(clamp(s.pitch,-3.27,3.27)*10000),true);o+=2;
    v.setInt16(o,Math.round(clamp(s.roll,-3.27,3.27)*10000),true);o+=2;
    v.setInt16(o,Math.round(clamp(s.heave,-327.67,327.67)*100),true);o+=2;
    v.setInt16(o,Math.round(clamp(s.bounce,-327.67,327.67)*100),true);o+=2;
    v.setUint8(o++,Math.round(clamp(s.impact,0,1)*255));v.setUint8(o++,Math.round(clamp(s.railCooldown,0,1)*255));
    v.setUint8(o++,clamp(s.panel,0,255));v.setUint8(o++,Math.round(clamp(s.damage,0,1)*255));
    for(const dent of s.dents)v.setUint8(o++,Math.round(clamp(dent,0,1)*255));
    v.setUint8(o++,Math.round(clamp(s.heat,0,1)*255));v.setUint8(o++,Math.round(clamp(s.slide,0,1)*255));
    v.setUint8(o++,Math.round(clamp(s.throttle,0,1)*255));v.setUint8(o++,Math.round(clamp(s.shiftCooldown,0,1)*255));
    v.setFloat32(o,s.finish,true);o+=4;v.setUint32(o,player.ack>>>0,true);o+=4;
    v.setFloat64(o,echoes.get(player.id)??0,true);o+=8;
  }
  return out;
}

export function decodeRaceSnapshot(data:ArrayBuffer|ArrayBufferView):WireSnapshot|undefined{
  if(data.byteLength<SNAPSHOT_HEADER_BYTES)return;
  const v=dataView(data);if(v.getUint8(0)!==MAGIC||v.getUint8(1)!==VERSION)return;
  const count=v.getUint8(6);if(count>5||data.byteLength!==SNAPSHOT_HEADER_BYTES+count*DRIVER_BYTES)return;
  const drivers:WireDriver[]=[];let o=SNAPSHOT_HEADER_BYTES;
  for(let i=0;i<count;i++){
    const slot=v.getUint8(o++),s=v.getInt32(o,true)/100;o+=4;
    const offset=v.getInt16(o,true)/100;o+=2;
    const direction=v.getInt16(o,true)/10000;o+=2;
    const yaw=v.getInt16(o,true)/10000;o+=2;
    const speed=v.getUint16(o,true)/100;o+=2;
    const slip=v.getInt16(o,true)/100;o+=2;
    const steer=v.getInt8(o++)/127;
    const rpm=v.getUint16(o,true)/10;o+=2;
    const gear=v.getUint8(o++),flags=v.getUint8(o++);
    const pitch=v.getInt16(o,true)/10000;o+=2;
    const roll=v.getInt16(o,true)/10000;o+=2;
    const heave=v.getInt16(o,true)/100;o+=2;
    const bounce=v.getInt16(o,true)/100;o+=2;
    const impact=v.getUint8(o++)/255,railCooldown=v.getUint8(o++)/255,panel=v.getUint8(o++),damage=v.getUint8(o++)/255;
    const dents:[number,number,number,number]=[v.getUint8(o++)/255,v.getUint8(o++)/255,v.getUint8(o++)/255,v.getUint8(o++)/255];
    const heat=v.getUint8(o++)/255,slide=v.getUint8(o++)/255,throttle=v.getUint8(o++)/255,shiftCooldown=v.getUint8(o++)/255;
    const finish=v.getFloat32(o,true);o+=4;const ack=v.getUint32(o,true);o+=4;const echoAt=v.getFloat64(o,true);o+=8;
    const state:State={s,offset,direction,yaw,speed,slip,steer,rpm,gear,lights:!!(flags&1),braking:!!(flags&2),pitch,roll,heave,bounce,impact,railCooldown,panel,damage,dents,heat,slide,throttle,shiftCooldown,finish};
    drivers.push({slot,ack,echoAt,state});
  }
  return {tick:v.getUint32(2,true),drivers};
}

export function applyRaceSnapshot(room:RoomState,snapshot:WireSnapshot):RoomState{
  if(snapshot.tick<room.tick)return room;
  const bySlot=new Map(snapshot.drivers.map(driver=>[driver.slot,driver]));
  return {...room,tick:snapshot.tick,players:room.players.map(player=>{
    const driver=bySlot.get(player.slot);return driver?{...player,ack:driver.ack,state:{...player.state,...driver.state}}:player;
  })};
}
