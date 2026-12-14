import assert from 'node:assert/strict';
import {WebSocket} from 'ws';
import {acknowledgeRace} from './race-handshake.mjs';

const endpoint=new URL(process.env.RACE_SERVER_URL??'wss://midnight-viaduct-online.satinydock256.chatgpt.site/race');
const origin=process.env.RACE_ORIGIN??'https://ztmx7kbmg6-crypto.github.io';
const count=Math.max(2,Math.min(5,Math.trunc(Number(process.env.RACE_CLIENT_COUNT??5))||5));
const clients=[];
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const percentile=(values,p)=>{const ordered=values.filter(Number.isFinite).sort((a,b)=>a-b);return ordered.length?Math.round(ordered[Math.floor((ordered.length-1)*p)]*10)/10:null;};
async function until(predicate,timeout,label){
 const deadline=Date.now()+timeout;
 while(Date.now()<deadline){const failure=clients.find(client=>client.error);if(failure)throw new Error(`${failure.name}: ${failure.error}`);if(predicate())return;await pause(20);}
 throw new Error(`Timed out waiting for ${label}: ${JSON.stringify(clients.map(client=>({name:client.name,phase:client.room?.phase,players:client.room?.players.length,code:client.room?.code,errors:client.error})))}`);
}
async function connect(name){
 const socket=new WebSocket(endpoint,{origin});
 const client={socket,name,id:'',room:undefined,error:'',phases:new Set(),startAts:new Set(),sequences:0,pulses:0,pulseRtts:[],snapshotAt:0,snapshotGaps:[],serverReads:[],racePositions:new Map()};
 clients.push(client);
 socket.on('message',raw=>{
  let packet;try{packet=JSON.parse(raw.toString());}catch{client.error='invalid server packet';return;}
  if(packet.type==='hello')client.id=packet.id;
  if(packet.type==='error')client.error=packet.message;
  if(packet.room){
   client.room=packet.room;client.phases.add(packet.room.phase);
   if(typeof packet.room.startAt==='number')client.startAts.add(packet.room.startAt);
   acknowledgeRace(socket,client,packet.room);
   if(typeof packet.echo==='number'){
    const sentAt=client.echoes?.get(packet.echo);
    if(sentAt!==undefined){client.pulseRtts.push(Date.now()-sentAt);client.echoes.delete(packet.echo);}
   }
   if(packet.room.phase==='race'){
    const now=performance.now();if(client.snapshotAt)client.snapshotGaps.push(now-client.snapshotAt);client.snapshotAt=now;
    for(const player of packet.room.players){const position=client.racePositions.get(player.id);if(position){position.last=player.state.s;position.samples++;}else client.racePositions.set(player.id,{first:player.state.s,last:player.state.s,samples:1});}
   }
   if(packet.serverStagesMs?.roomReadRoute)client.serverReads.push(packet.serverStagesMs);
  }
 });
 await new Promise((resolve,reject)=>{socket.once('open',resolve);socket.once('error',reject);});
 await until(()=>Boolean(client.id),6000,`${name} connect`);
 client.echoes=new Map();
 client.pulse=setInterval(()=>{
  if(socket.readyState!==WebSocket.OPEN)return;
  const echo=Date.now();client.echoes.set(echo,echo);if(client.echoes.size>24)client.echoes.delete(client.echoes.keys().next().value);
  try{socket.send(JSON.stringify({type:'pulse',echo}));client.pulses++;}catch{}
 },50);
 client.input=setInterval(()=>{
  if(socket.readyState!==WebSocket.OPEN||client.room?.phase!=='race')return;
  const seq=client.sequences+=3;
  try{socket.send(JSON.stringify({type:'input',seq,gas:1,brake:0,steer:0,lights:true,manual:false,gearUp:false,gearDown:false}));}catch{}
 },50);
 return client;
}
try{
 const host=await connect('Room host');
 host.socket.send(JSON.stringify({type:'create',track:'c1-2',car:2,name:host.name}));
 await until(()=>Boolean(host.room?.code),6000,'room creation');
 const code=host.room.code;
 for(let index=1;index<count;index++){
  const guest=await connect(`Room guest ${index}`);
  guest.socket.send(JSON.stringify({type:'join',code,track:'c1-2',car:index%8,name:guest.name}));
 }
 await until(()=>clients.every(client=>client.room?.players.length===count),12000,`${count}-player lobby`);
 host.socket.send(JSON.stringify({type:'start'}));
 await until(()=>clients.every(client=>client.room?.phase==='race'),35000,'shared countdown and race start');
 await pause(6000);
 const result=clients.map(client=>{
  const own=client.room.players.find(player=>player.id===client.id);
  const remote=client.room.players.find(player=>player.id!==client.id);
  const position=remote?client.racePositions.get(remote.id):undefined;
  const travelled=position?position.last-position.first:0;
  const raceReadStages=client.serverReads.filter(stage=>stage.roomSnapshotPhase==='race'&&Number.isFinite(stage.roomSnapshotAgeMs));
  return {name:client.name,phase:client.room.phase,playerCount:client.room.players.length,pulseRateHz:Math.round(client.pulses/6*10)/10,pulseRttP50Ms:percentile(client.pulseRtts,.5),pulseRttP90Ms:percentile(client.pulseRtts,.9),remoteTravelMeters:Math.round(travelled*10)/10,snapshotGapP90Ms:percentile(client.snapshotGaps,.9),d1Route:client.serverReads.at(-1)?.roomReadRoute??null,d1Region:client.serverReads.at(-1)?.roomReadRegion??null,d1Primary:client.serverReads.at(-1)?.roomReadPrimary??null,d1ReadP50Ms:percentile(client.serverReads.map(stage=>stage.roomRead),.5),d1SnapshotAgeP90Ms:percentile(raceReadStages.map(stage=>stage.roomSnapshotAgeMs),.9),d1RaceAgeSamples:raceReadStages.length,inputAck:own?.ack??null,inputSeq:client.sequences};
 });
 assert.ok(clients.every(client=>client.phases.has('preparing')&&client.phases.has('syncing')&&client.phases.has('arming')&&client.phases.has('countdown')&&client.phases.has('race')),'all players must receive the synchronized countdown phases');
 assert.equal(new Set(clients.map(client=>client.room.startAt)).size,1,'all clients must receive one start epoch');
 assert.ok(clients.every(client=>client.room.players.length===count),'every client must receive the full room');
 assert.ok(clients.every(client=>client.pulses>=60),'every client heartbeat must continue during the race');
 assert.ok(clients.every(client=>client.room.players.find(player=>player.id===client.id)?.ack>0),'each player input must reach the room authority');
 console.log(JSON.stringify({ok:true,clientCount:count,track:'c1-2',startAt:host.room.startAt,serverNow:Date.now(),result}));
}finally{
 for(const client of clients){clearInterval(client.pulse);clearInterval(client.input);client.socket.close();}
}
