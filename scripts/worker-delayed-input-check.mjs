import assert from 'node:assert/strict';
import {WebSocket} from 'ws';
import {traffic,hitTraffic,expireTraffic} from '../src/shared/traffic.ts';
import {aiInput,cars,neutral,simulate} from '../src/shared/physics.ts';
import {inputAtSequence,inputIsFresh} from '../src/shared/input-timeline.ts';
import {angleDifference,tracks} from '../src/shared/tracks.ts';

const endpoint=new URL(process.env.RACE_SERVER_URL??'wss://midnight-viaduct-online.satinydock256.chatgpt.site/race');
const origin=process.env.RACE_ORIGIN??'https://ztmx7kbmg6-crypto.github.io';
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const clients=[];
let timers=[];
let clientError='';
async function until(predicate,timeout,label){
  const end=Date.now()+timeout;
  while(Date.now()<end){if(clientError)throw new Error('Worker rejected delayed-input check: '+clientError);if(predicate())return;await pause(20);}
  throw new Error('Timed out: '+label);
}
async function connect(name){
  const socket=new WebSocket(endpoint,{origin}),client={socket,name,id:'',room:null,seq:0};clients.push(client);
  socket.on('message',raw=>{const message=JSON.parse(raw.toString());if(message.type==='hello')client.id=message.id;if(message.room){client.room=message.room;if(typeof message.echo==='number')client.pulseRttMs=Date.now()-message.echo;}if(message.type==='error')clientError=message.message;});
  await new Promise((resolve,reject)=>{socket.once('open',resolve);socket.once('error',reject);});
  await until(()=>Boolean(client.id),5000,name+' hello');return client;
}
function sendInput(client,seq,input){
  client.seq=seq;
  client.socket.send(JSON.stringify({type:'input',seq,...input,brake:0,lights:true,manual:false,gearUp:false,gearDown:false}));
}
try{
  const host=await connect('Delayed-input host'),guest=await connect('Delayed-input guest');
  host.socket.send(JSON.stringify({type:'create',track:'c1-2',car:3,name:host.name}));
  await until(()=>Boolean(host.room?.code),5000,'room creation');
  guest.socket.send(JSON.stringify({type:'join',code:host.room.code,track:'c1-2',car:3,name:guest.name}));
  timers=clients.map(client=>setInterval(()=>client.socket.readyState===WebSocket.OPEN&&client.socket.send(JSON.stringify({type:'pulse'})),100));
  await until(()=>host.room?.players.length===2&&guest.room?.players.length===2,7000,'two-player room sync');
  host.socket.send(JSON.stringify({type:'start'}));
  await until(()=>host.room?.phase==='race'&&guest.room?.phase==='race',12000,'race start');
  const track=tracks.get(host.room.track);
  let warmSeq=host.room.tick-host.room.start,lastWarmInput={...neutral};
  const warmFrames=[];
  const warmTimer=setInterval(()=>{
    const player=host.room?.players.find(value=>value.id===host.id);
    if(!player)return;
    lastWarmInput=aiInput(player.state,track,0,80,!!host.room?.wet);
    warmSeq+=6;warmFrames.push({seq:warmSeq,input:lastWarmInput,at:Date.now()});sendInput(host,warmSeq,lastWarmInput);
  },100);
  await pause(6500);
  clearInterval(timers[0]);clearInterval(warmTimer);
  const baseline=host.room;
  const baseElapsed=baseline.tick-baseline.start;
  const initial=structuredClone(baseline.players.find(player=>player.id===host.id).state);
  const wet=!!baseline.wet,seed=baseline.seed??0;
  const frames=[];
  const started=Date.now();
  let nextSeq=Math.max(warmSeq+6,baseElapsed+6);
  while(Date.now()-started<700){
    const elapsed=Date.now()-started;
    const bend=angleDifference(track.at(initial.s+4).heading,track.at(initial.s+20).heading);
    const steer=elapsed<500?0:Math.sign(bend||1)*.76;
    const input={gas:1,steer};
    if(!frames.length||elapsed-frames.at(-1).wall>=96){
      frames.push({seq:nextSeq,input:{...neutral,...input},at:Date.now(),wall:elapsed});
      sendInput(host,nextSeq,input);nextSeq+=6;
    }
    await pause(4);
  }
  const before=host.room.tick;
  const recoveryPulse=setInterval(()=>host.socket.readyState===WebSocket.OPEN&&host.socket.send(JSON.stringify({type:'pulse',echo:Date.now()})),100);
  try{await until(()=>host.room?.tick>before,15000,'delayed room catch-up');}finally{clearInterval(recoveryPulse);}
  const elapsed=host.room.tick-host.room.start-baseElapsed;
  const expected=initial;
  let active=inputAtSequence(warmFrames,baseElapsed+1,{seq:0,input:neutral,at:0});
  const reactions=structuredClone(baseline.reactions??{});
  for(let step=1;step<=elapsed;step++){
    const tick=baseElapsed+step;
    expireTraffic(reactions,tick);
    active=inputAtSequence(frames,tick+1,active);
    const command=inputIsFresh(active,tick+1)?active.input:{...neutral,manual:active.input.manual,lights:active.input.lights};
    simulate(expected,command,track,cars[3],tick+1,wet);
    hitTraffic(expected,traffic(track,seed,tick,expected.s,8,reactions),track,reactions,tick);
  }
  const actual=host.room.players.find(player=>player.id===host.id);
  const result={ok:false,track:host.room.track,wet,steps:elapsed,baseElapsed,warmSeq,queuedFrames:frames.length,firstFrame:frames[0]&&{seq:frames[0].seq,wall:frames[0].wall,input:frames[0].input},lastFrame:frames.at(-1)&&{seq:frames.at(-1).seq,wall:frames.at(-1).wall,input:frames.at(-1).input},ack:actual.ack,
    error:{s:+(actual.state.s-expected.s).toFixed(3),offset:+(actual.state.offset-expected.offset).toFixed(3),speed:+(actual.state.speed-expected.speed).toFixed(3),direction:+(actual.state.direction-expected.direction).toFixed(3)},
    actual:{s:+actual.state.s.toFixed(2),offset:+actual.state.offset.toFixed(2),speed:+actual.state.speed.toFixed(2),direction:+actual.state.direction.toFixed(3)},
    expected:{s:+expected.s.toFixed(2),offset:+expected.offset.toFixed(2),speed:+expected.speed.toFixed(2),direction:+expected.direction.toFixed(3)},
    pulseRttMs:host.pulseRttMs};
  assert.ok(Math.abs(result.error.s)<4&&Math.abs(result.error.offset)<.8&&Math.abs(result.error.speed)<2.5&&Math.abs(result.error.direction)<.12,'batched authority must replay tick-aligned inputs: '+JSON.stringify(result));
  result.ok=true;console.log(JSON.stringify(result));
}finally{
  timers.forEach(clearInterval);for(const client of clients)client.socket.close();
}
