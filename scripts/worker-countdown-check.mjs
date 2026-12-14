import assert from 'node:assert/strict';
import {WebSocket} from 'ws';
import {acknowledgeRace} from './race-handshake.mjs';

const endpoint=new URL(process.env.RACE_SERVER_URL??'wss://midnight-viaduct-online.satinydock256.chatgpt.site/race');
const origin=process.env.RACE_ORIGIN??'https://ztmx7kbmg6-crypto.github.io';
const clients=[];
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function until(predicate,timeout,label){const end=Date.now()+timeout;while(Date.now()<end){if(predicate())return;await wait(30);}throw new Error('Timed out waiting for '+label+': '+JSON.stringify(clients.map(c=>({name:c.name,phase:c.room?.phase,deadline:c.room?.prepareDeadlineAt,startAt:c.room?.startAt,ready:c.room?.players.map(p=>[p.name,p.ready,p.synced,p.displayReady]),error:c.error}))));}
async function connect(name){
  const socket=new WebSocket(endpoint,{origin});
  const client={socket,name,id:'',room:undefined,error:'',phases:new Set(),serverNow:0,initialArmDeadline:0,maxArmDeadline:0};clients.push(client);
  socket.on('message',raw=>{const packet=JSON.parse(raw.toString());if(packet.type==='hello')client.id=packet.id;if(packet.room){client.room=packet.room;client.phases.add(packet.room.phase);client.serverNow=packet.serverNow??Date.now();if(packet.room.phase==='arming'){if(!client.initialArmDeadline)client.initialArmDeadline=packet.room.prepareDeadlineAt??0;client.maxArmDeadline=Math.max(client.maxArmDeadline,packet.room.prepareDeadlineAt??0);}acknowledgeRace(socket,client,packet.room,{displayReadyDelayMs:name==='Countdown guest'?1800:0});}if(packet.type==='error')client.error=packet.message;});
  await new Promise((resolve,reject)=>{socket.once('open',resolve);socket.once('error',reject);});
  await until(()=>Boolean(client.id),5000,name+' connection');
  client.pulse=setInterval(()=>{if(socket.readyState===WebSocket.OPEN)socket.send(JSON.stringify({type:'pulse'}));},50);
  return client;
}
try{
  const host=await connect('Countdown host'),guest=await connect('Countdown guest');
  host.socket.send(JSON.stringify({type:'create',track:'c1-2',car:1,name:host.name}));
  await until(()=>Boolean(host.room?.code),5000,'room creation');
  guest.socket.send(JSON.stringify({type:'join',code:host.room.code,track:'c1-2',car:2,name:guest.name}));
  await until(()=>clients.every(c=>c.room?.players.length===2),5000,'both clients join');
  host.socket.send(JSON.stringify({type:'start'}));
  await until(()=>clients.every(c=>c.room?.phase==='race'),35000,'wall-clock start');
  for(const client of clients){
    assert.ok(client.phases.has('preparing'),'server must wait for client preparation');
    assert.ok(client.phases.has('syncing'),'server must wait for network synchronization');
    assert.ok(client.phases.has('arming'),'server must wait for the compositor countdown to arm');
    assert.ok(client.phases.has('countdown'),'clients must receive the shared countdown phase');
    assert.ok(client.initialArmDeadline>0&&client.maxArmDeadline>client.initialArmDeadline,'one delayed display acknowledgement must receive a fresh bounded arming window');
    assert.ok(client.room.startAt%1000===0,'start epoch must align to a real second');
    assert.ok(client.serverNow>=client.room.startAt-1000,'race starts only at the scheduled wall-clock time');
    assert.equal(client.room.startAt,host.room.startAt,'every client receives the same start epoch');
    assert.ok(client.room.players.every(player=>player.displayReady===true),'all clients confirmed the display schedule');
    assert.equal(client.error,'');
  }
  console.log(JSON.stringify({ok:true,code:host.room.code,startAt:host.room.startAt,serverNow:host.serverNow,phases:[...host.phases],players:host.room.players.length,displayReady:host.room.players.map(player=>player.displayReady)}));
}finally{for(const client of clients){clearInterval(client.pulse);client.socket.close();}}
