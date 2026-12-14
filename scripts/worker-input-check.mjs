import assert from 'node:assert/strict';
import {WebSocket} from 'ws';
import {acknowledgeRace} from './race-handshake.mjs';

const endpoint=new URL(process.env.RACE_SERVER_URL??'wss://midnight-viaduct-online.satinydock256.chatgpt.site/race');
const origin=process.env.RACE_ORIGIN??'https://ztmx7kbmg6-crypto.github.io';
const clients=[];const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
let timers=[],sendHeld,sendRelease,clientError='';
async function until(predicate,timeout,label){const end=Date.now()+timeout;while(Date.now()<end){if(clientError)throw new Error('Worker rejected input: '+clientError);if(predicate())return;await pause(20);}throw new Error('Timed out: '+label+' '+JSON.stringify(clients.map(c=>({name:c.name,phase:c.room?.phase,tick:c.room?.tick,elapsed:c.room?.tick-(c.room?.start??0),ack:c.room?.players.find(p=>p.id===c.id)?.ack,seq:c.seq,pulseRttMs:c.pulseRttMs,state:c.room?.players.find(p=>p.id===c.id)?.state,code:c.room?.code}))));}
async function connect(name){
  const socket=new WebSocket(endpoint,{origin}),client={socket,name,id:'',room:null,seq:0};clients.push(client);
  socket.on('message',raw=>{const msg=JSON.parse(raw.toString());if(msg.type==='hello')client.id=msg.id;if(msg.room){client.room=msg.room;acknowledgeRace(socket,client,msg.room);if(typeof msg.echo==='number')client.pulseRttMs=Date.now()-msg.echo;}if(msg.type==='error')clientError=msg.message;});
  await new Promise((resolve,reject)=>{socket.once('open',resolve);socket.once('error',reject);});
  await until(()=>Boolean(client.id),5000,name+' hello');return client;
}
function input(client,gas,steer){
  client.seq+=3;
  client.socket.send(JSON.stringify({type:'input',seq:client.seq,gas,brake:0,steer,lights:true,manual:false,gearUp:false,gearDown:false}));
}
try{
  const host=await connect('Input release host'),guest=await connect('Input release guest');
  host.socket.send(JSON.stringify({type:'create',track:'c1-2',car:3,name:host.name}));
  await until(()=>Boolean(host.room?.code),5000,'room creation');
  guest.socket.send(JSON.stringify({type:'join',code:host.room.code,track:'c1-2',car:3,name:guest.name}));
  timers=clients.map(c=>setInterval(()=>c.socket.readyState===WebSocket.OPEN&&c.socket.send(JSON.stringify({type:'pulse',echo:Date.now()})),100));
  await until(()=>host.room?.players.length===2&&guest.room?.players.length===2,5000,'two-player lobby');
  host.socket.send(JSON.stringify({type:'start'}));
  await until(()=>clients.every(c=>c.room?.phase==='race'),18000,'race start');
  for(const client of clients)client.seq=Math.max(0,client.room.tick-client.room.start);
  sendHeld=setInterval(()=>input(host,.85,.8),50);
  await until(()=>{
    const state=host.room?.players.find(p=>p.id===host.id)?.state;
    return !clientError&&state&&state.steer>.35&&state.throttle>.35;
  },3000,'held throttle and steering reach the authoritative state');
  clearInterval(sendHeld);
  let neutralSeq=0;
  sendRelease=setInterval(()=>{input(host,0,0);neutralSeq=host.seq;},100);
  await pause(450);
  clearInterval(sendRelease);
  await pause(60);
  input(host,0,0);neutralSeq=host.seq;
  await until(()=>{
    const driver=host.room?.players.find(p=>p.id===host.id),state=driver?.state;
    return !clientError&&driver&&state&&driver.ack>=neutralSeq&&state.steer<.06&&state.throttle<.08;
  },3000,'released controls return to neutral');
  clearInterval(sendRelease);
  const state=host.room.players.find(p=>p.id===host.id).state;
  assert.equal(clientError,'');
  assert.ok(state.steer<.06&&state.throttle<.08);
  console.log(JSON.stringify({ok:true,track:'c1-2',releaseSeq:neutralSeq,steer:state.steer,throttle:state.throttle,players:2}));
}finally{
  timers.forEach(clearInterval);clearInterval(sendHeld);clearInterval(sendRelease);for(const client of clients)client.socket.close();
}
