import {tracks} from '../src/shared/tracks.ts';
import {aiInput} from '../src/shared/physics.ts';
import {traffic} from '../src/shared/traffic.ts';
import {WebSocket} from 'ws';
import assert from 'node:assert/strict';
import {setTimeout as wait} from 'node:timers/promises';
import {acknowledgeRace} from './race-handshake.mjs';
const endpoint=new URL('/race',process.env.TEST_URL??'http://localhost:5173');
endpoint.protocol=endpoint.protocol==='https:'?'wss:':'ws:';
const origin=new URL(endpoint);
origin.protocol=origin.protocol==='wss:'?'https:':'http:';
async function client(index,code){
  const socket=new WebSocket(endpoint,{origin:origin.origin});
  const send=data=>socket.send(JSON.stringify(data));
  const driver={socket,send};
  socket.on('message',bytes=>{
    const packet=JSON.parse(bytes.toString());
    if(packet.type==='hello'){
      driver.id=packet.id;
      send({type:code?'join':'create',code,track:'daikoku-2',car:3,name:'Pilot '+index});
    }
    if(packet.room){driver.room=packet.room;acknowledgeRace(socket,driver,packet.room);}
  });
  await until(()=>driver.room,5000);
  return driver;
}
async function until(condition,timeout){
  const end=Date.now()+timeout;
  while(!condition()){
    if(Date.now()>end)throw Error('Timeout: '+condition);
    await wait(25);
  }
}
const drivers=[];
try{
  const host=await client(0);
  drivers.push(host);
  const code=host.room.code;
  for(let i=1;i<5;i++)drivers.push(await client(i,code));
  host.send({type:'start'});
  await until(()=>host.room.phase==='race',18000);
  let seq=0;
  const throttle=setInterval(()=>{
    const {players,track,wet,tick,start,seed}=host.room;
    const t=tracks.get(track),v=players[0].state;
    const obstacle=traffic(t,seed,tick-start,v.s,Math.max(18,v.speed*1.4)).find(d=>d.state.s>v.s-6);
    const lane=obstacle?-Math.sign(obstacle.state.offset)*2:0;
    host.send({type:'input',...aiInput(v,t,lane,94,wet),seq:++seq});
    if(seq%900===0)console.log('progress',Math.round(v.s),'/',Math.round(t.length));
  },17);
  try{
    await until(()=>drivers.every(d=>d.room.phase==='results'),880000);
  }finally{clearInterval(throttle);}
  const field=host.room.players;
  assert.equal(field.filter(p=>p.state.finish).length,1);
  assert.equal(field[0].id,host.id);
  assert.ok(field[0].state.finish);
  for(const driver of drivers){
    assert.deepEqual(driver.room.players,field);
    driver.send({type:'vote',track:'b',day:true});
  }
  await until(()=>drivers.every(d=>d.room.players.every(p=>p.day&&p.vote==='b')),3000);
  const ids=field.map(p=>p.id);
  for(const d of drivers)assert.deepEqual(d.room.players.map(p=>p.state),field.map(p=>p.state));
  host.send({type:'start'});
  await until(()=>drivers.every(d=>d.room.phase==='race'),18000);
  for(const driver of drivers){
    assert.equal(driver.room.code,code);
    assert.equal(driver.room.track,'b');
    assert.equal(driver.room.day,true);
    assert.deepEqual(driver.room.players.map(p=>p.id),ids);
    assert.ok(driver.room.players.every(p=>!p.state.finish&&!p.state.damage));
  }
  console.log('Same five connections finished and restarted',field.map(p=>Math.round(p.state.s)));
}finally{for(const driver of drivers)driver.socket.close();}
