import assert from 'node:assert/strict';
import {WebSocket} from 'ws';
import {acknowledgeRace} from './race-handshake.mjs';
import {applyRaceSnapshot,decodeRaceSnapshot,encodeInput} from '../src/shared/online-wire.js';

const endpoint=new URL(process.env.RACE_SERVER_URL??'wss://midnight-viaduct-room.ztmx7kbmg6.workers.dev/race');
const origin=process.env.RACE_ORIGIN??'https://ztmx7kbmg6-crypto.github.io';
const count=Math.max(2,Math.min(5,Math.trunc(Number(process.env.RACE_CLIENT_COUNT??5))||5));
const soakMs=Math.max(6000,Math.min(300000,Math.trunc(Number(process.env.RACE_SOAK_MS??6000))||6000));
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
 socket.binaryType='arraybuffer';
 const client={socket,name,id:'',room:undefined,error:'',phases:new Set(),startAts:new Set(),sequences:0,pulses:0,pulseRtts:[],inputRtts:[],snapshotAt:0,snapshotGaps:[],serverReads:[],racePositions:new Map()};
 clients.push(client);
 socket.on('message',(raw,isBinary)=>{
  let packet;
  if(isBinary){const bytes=raw instanceof ArrayBuffer?raw:raw.buffer.slice(raw.byteOffset,raw.byteOffset+raw.byteLength);const snapshot=decodeRaceSnapshot(bytes);if(!snapshot||!client.room)return;const own=client.room.players.find(player=>player.id===client.id);const ownState=snapshot.drivers.find(driver=>driver.slot===own?.slot);if(ownState?.echoAt>0){const rtt=performance.now()-ownState.echoAt;if(rtt>=0&&rtt<10000)client.inputRtts.push(rtt);}client.room=applyRaceSnapshot(client.room,snapshot);packet={type:'snapshot',room:client.room};}
  else try{packet=JSON.parse(raw.toString());}catch{client.error='invalid server packet';return;}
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
 },1000);
 client.input=setInterval(()=>{
  const active=client.room?.phase==='race'||client.room?.phase==='countdown'&&typeof client.room.startAt==='number'&&Date.now()>=client.room.startAt;
  if(socket.readyState!==WebSocket.OPEN||!active)return;
  const seq=++client.sequences;
  try{socket.send(encodeInput({seq,echoAt:performance.now(),input:{gas:1,brake:0,steer:0,lights:true,manual:false,gearUp:false,gearDown:false}}));}catch{}
 },25);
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
 await pause(soakMs);
 const result=clients.map(client=>{
  const own=client.room.players.find(player=>player.id===client.id);
  const remote=client.room.players.find(player=>player.id!==client.id);
  const position=remote?client.racePositions.get(remote.id):undefined;
  const travelled=position?position.last-position.first:0;
  const raceReadStages=client.serverReads.filter(stage=>stage.roomSnapshotPhase==='race'&&Number.isFinite(stage.roomSnapshotAgeMs));
  return {name:client.name,phase:client.room.phase,playerCount:client.room.players.length,pulseRateHz:Math.round(client.pulses/(soakMs/1000)*10)/10,pulseRttP50Ms:percentile(client.pulseRtts,.5),pulseRttP90Ms:percentile(client.pulseRtts,.9),inputRttP50Ms:percentile(client.inputRtts,.5),inputRttP90Ms:percentile(client.inputRtts,.9),remoteTravelMeters:Math.round(travelled*10)/10,snapshotGapP90Ms:percentile(client.snapshotGaps,.9),d1Route:client.serverReads.at(-1)?.roomReadRoute??null,d1Region:client.serverReads.at(-1)?.roomReadRegion??null,d1Primary:client.serverReads.at(-1)?.roomReadPrimary??null,d1ReadP50Ms:percentile(client.serverReads.map(stage=>stage.roomRead),.5),d1SnapshotAgeP90Ms:percentile(raceReadStages.map(stage=>stage.roomSnapshotAgeMs),.9),d1RaceAgeSamples:raceReadStages.length,inputAck:own?.ack??null,inputSeq:client.sequences,inputRateHz:Math.round(client.sequences/(soakMs/1000)*10)/10};
 });
 assert.ok(clients.every(client=>client.phases.has('preparing')&&client.phases.has('syncing')&&client.phases.has('arming')&&client.phases.has('countdown')&&client.phases.has('race')),'all players must receive the synchronized countdown phases');
 assert.equal(new Set(clients.map(client=>client.room.startAt)).size,1,'all clients must receive one start epoch');
 assert.ok(clients.every(client=>client.room.players.length===count),'every client must receive the full room');
 assert.ok(clients.every(client=>client.pulses>=Math.max(2,Math.floor(soakMs/1000*.6))),'every client heartbeat must continue during the race');
 assert.ok(clients.every(client=>client.room.players.find(player=>player.id===client.id)?.ack>0),'each player input must reach the room authority');
 assert.ok(result.every(client=>client.snapshotGapP90Ms!==null&&client.snapshotGapP90Ms<65),'binary server snapshots must arrive at high rate during the race');
 assert.ok(result.every(client=>client.inputRateHz>=30),'client input stream must remain above 30 Hz');
 assert.ok(result.every(client=>client.inputRttP90Ms!==null&&client.inputRttP90Ms<150),'server must echo fresh input state without excessive round-trip delay');
 console.log(JSON.stringify({ok:true,transport:'server-only-quantized-binary',clientCount:count,soakMs,track:'c1-2',startAt:host.room.startAt,serverNow:Date.now(),result}));
}finally{
 for(const client of clients){clearInterval(client.pulse);clearInterval(client.input);client.socket.close();}
}
