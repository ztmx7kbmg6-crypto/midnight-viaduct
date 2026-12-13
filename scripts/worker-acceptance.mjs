import assert from 'node:assert/strict';
import {WebSocket} from 'ws';
import {tracks} from '../src/shared/tracks.ts';
import {aiInput,cars} from '../src/shared/physics.ts';
import {traffic} from '../src/shared/traffic.ts';

const endpoint=new URL(process.env.RACE_SERVER_URL??'wss://midnight-viaduct-online.satinydock256.chatgpt.site/race');
const origin=process.env.RACE_ORIGIN??'https://ztmx7kbmg6-crypto.github.io';
const clients=[];
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
let stopPulses=()=>{},inputTimer;
async function connect(name){
  const socket=new WebSocket(endpoint,{origin});
  const client={socket,name,id:null,room:null,errors:[],packets:[],maxDent:0};clients.push(client);
  socket.on('message',raw=>{
    const packet=JSON.parse(raw.toString());client.packets.push(packet);
    if(packet.type==='hello')client.id=packet.id;
    if(packet.room)client.room=packet.room;
    for(const player of packet.room?.players??[])client.maxDent=Math.max(client.maxDent,...player.state.dents);
    if(packet.type==='error')client.errors.push(packet.message);
  });
  await new Promise((resolve,reject)=>{socket.once('open',resolve);socket.once('error',reject);});
  await until(()=>client.packets.some(p=>p.type==='hello'),5000,name+' hello');
  return client;
}
async function until(predicate,timeout,label){
  const end=Date.now()+timeout;
  while(Date.now()<end){if(predicate())return;await pause(50);}
  throw new Error('Timed out: '+label);
}
function startPulses(host){
  const timers=clients.map(c=>setInterval(()=>{if(c.socket.readyState===WebSocket.OPEN)c.socket.send(JSON.stringify({type:'pulse'}));},c===host?500:350));
  return()=>timers.forEach(clearInterval);
}
try{
  const host=await connect('Acceptance host'),guest=await connect('Acceptance guest');
  host.socket.send(JSON.stringify({type:'create',track:'daikoku-2',car:2,name:host.name}));
  await until(()=>Boolean(host.room?.code),5000,'room creation');
  guest.socket.send(JSON.stringify({type:'join',code:host.room.code,track:'daikoku-2',car:0,name:guest.name}));
  await until(()=>host.room?.players.length===2&&guest.room?.players.length===2,5000,'two-player lobby');
  host.socket.send(JSON.stringify({type:'start'}));
  assert.ok(host.errors.some(message=>message.includes('待っています'))===false,'two players should be allowed to start');
  stopPulses=startPulses(host);
  await until(()=>clients.every(c=>c.room?.phase==='race'),10000,'race start');
  const track=tracks.get('daikoku-2');
  let sequence=0;
  inputTimer=setInterval(()=>{
    const room=host.room;
    if(!room||room.phase!=='race')return;
    const elapsed=room.tick-room.start;
    for(const client of clients){
      const player=room.players.find(p=>p.id===client.id);
      if(!player)continue;
      const nearby=traffic(track,room.seed,elapsed,player.state.s,Math.max(20,player.state.speed*1.4),room.reactions);
      const obstacle=nearby.find(car=>car.state.s>player.state.s-6&&car.state.speed<player.state.speed+3);
      const lane=obstacle?-Math.sign(obstacle.state.offset)*2:0;
      const command=aiInput(player.state,track,lane,95,room.wet);
      client.socket.send(JSON.stringify({type:'input',seq:++sequence,...command}));
    }
  },350);
  await until(()=>clients.every(c=>c.room?.phase==='results'),260000,'online finish and results');
  clearInterval(inputTimer);inputTimer=undefined;
  const result=host.room;
  const finishers=result.players.filter(p=>p.state.finish);
  assert.equal(finishers.length,1,'the first crossing should select exactly one winner');
  assert.deepEqual(guest.room.players,result.players,'all peers should agree on final states and order');
  assert.ok(clients.every(c=>c.maxDent>0),'the opposing cars should have made contact during the shared-lane run');
  host.socket.send(JSON.stringify({type:'vote',track:'c1-2',day:true}));
  guest.socket.send(JSON.stringify({type:'vote',track:'c1-2',day:true}));
  await until(()=>clients.every(c=>c.room?.players.every(p=>p.vote==='c1-2'&&p.day)),5000,'rematch lobby votes');
  host.socket.send(JSON.stringify({type:'start'}));
  await until(()=>clients.every(c=>c.room?.phase==='race'),10000,'rematch race start');
  assert.ok(clients.every(c=>c.room.players.every(p=>!p.state.finish&&p.state.damage===0)),'rematch should reset finish and damage state');
  assert.equal(host.room.track,'c1-2');
  assert.equal(host.room.day,true);
  assert.deepEqual(host.errors,[]);
  assert.deepEqual(guest.errors,[]);
  console.log(JSON.stringify({ok:true,code:result.code,track:'daikoku-2',winner:finishers[0].name,finishTick:finishers[0].state.finish,positions:result.players.map(p=>Math.round(p.state.s)),maxDent:clients.map(c=>c.maxDent),rematchTrack:host.room.track,players:host.room.players.length,errors:clients.flatMap(c=>c.errors)}));
}finally{
  clearInterval(inputTimer);stopPulses();
  for(const c of clients)c.socket.close();
}
