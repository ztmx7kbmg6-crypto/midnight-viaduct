import assert from 'node:assert/strict';
import {WebSocket} from 'ws';
import {angleDifference,tracks} from '../src/shared/tracks.ts';
import {acknowledgeRace} from './race-handshake.mjs';

const endpoint=new URL(process.env.RACE_SERVER_URL??'wss://midnight-viaduct-online.satinydock256.chatgpt.site/race');
const origin=process.env.RACE_ORIGIN??'https://ztmx7kbmg6-crypto.github.io';
const clients=[];const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));let clientError='';
async function until(predicate,timeout,label){const end=Date.now()+timeout;while(Date.now()<end){if(clientError)throw new Error('Worker rejected contact probe: '+clientError);if(predicate())return;await pause(20);}throw new Error('Timed out: '+label);}
async function connect(name){
  const socket=new WebSocket(endpoint,{origin}),client={socket,name,id:'',room:null,seq:0};clients.push(client);
  socket.on('message',raw=>{const message=JSON.parse(raw.toString());if(message.type==='hello')client.id=message.id;if(message.room){client.room=message.room;acknowledgeRace(socket,client,message.room);if(typeof message.echo==='number')client.pulseRttMs=Date.now()-message.echo;}if(message.type==='error')clientError=message.message;});
  await new Promise((resolve,reject)=>{socket.once('open',resolve);socket.once('error',reject);});
  await until(()=>Boolean(client.id),5000,name+' hello');return client;
}
function sendInput(client,steer){client.seq+=3;client.socket.send(JSON.stringify({type:'input',seq:client.seq,gas:1,brake:0,steer,lights:true,manual:false,gearUp:false,gearDown:false}));}
let pulse;
try{
  const host=await connect('Collision probe host'),guest=await connect('Collision probe guest');
  pulse=setInterval(()=>{for(const client of clients)if(client.socket.readyState===WebSocket.OPEN)client.socket.send(JSON.stringify({type:'pulse',echo:Date.now()}));},100);
  host.socket.send(JSON.stringify({type:'create',track:'b',car:3,name:host.name}));
  await until(()=>Boolean(host.room?.code),5000,'room creation');
  guest.socket.send(JSON.stringify({type:'join',code:host.room.code,track:'b',car:3,name:guest.name}));
  await until(()=>host.room?.players.length===2&&guest.room?.players.length===2,5000,'two-player lobby');
  try{
    host.socket.send(JSON.stringify({type:'start'}));
    await until(()=>host.room?.phase==='race'&&guest.room?.phase==='race',18000,'race start');
    const track=tracks.get(host.room.track);
    for(const client of clients)client.seq=Math.max(0,client.room.tick-client.room.start);
    const baseline=new Map(host.room.players.map(player=>[player.id,[...player.state.dents]]));
    let contactedAt=0,lastOffsets=new Map(),lastYaw=new Map(),lastYawTick=new Map(),maxGuestOffsetPerTick=0,maxGuestYawPerTick=0,final=[],contactSnapshot=[];
    const started=Date.now();
    while(Date.now()-started<9000){
      const elapsed=Date.now()-started;
      sendInput(host,contactedAt?0:elapsed>=2500&&elapsed<4000?.18:0);
      sendInput(guest,0);
      const players=host.room?.players??[];
      for(const player of players){
        const previous=lastOffsets.get(player.id);
        const previousTick=lastYawTick.get(player.id)??host.room.tick;
        if(player.id===guest.id&&previous!==undefined){
          const tickDelta=Math.max(1,host.room.tick-previousTick);
          maxGuestOffsetPerTick=Math.max(maxGuestOffsetPerTick,Math.abs(player.state.offset-previous)/tickDelta);
        }
        const worldYaw=track.at(player.state.s).heading+player.state.direction;
        const previousYaw=lastYaw.get(player.id);
        if(player.id===guest.id&&previousYaw!==undefined){
          const tickDelta=Math.max(1,host.room.tick-previousTick);
          maxGuestYawPerTick=Math.max(maxGuestYawPerTick,Math.abs(angleDifference(previousYaw,worldYaw))/tickDelta);
        }
        lastOffsets.set(player.id,player.state.offset);
        lastYaw.set(player.id,worldYaw);
        lastYawTick.set(player.id,host.room.tick);
      }
      const a=players.find(player=>player.id===host.id),b=players.find(player=>player.id===guest.id);
      if(a&&b){
        const baseA=baseline.get(a.id),baseB=baseline.get(b.id);
        const sideA=a.state.dents[0]+a.state.dents[1]-(baseA[0]+baseA[1]);
        const sideB=b.state.dents[0]+b.state.dents[1]-(baseB[0]+baseB[1]);
        if(!contactedAt&&sideA>.001&&sideB>.001&&Math.abs(a.state.s-b.state.s)<4.42){contactedAt=elapsed;contactSnapshot=[structuredClone(a),structuredClone(b)];}
        final=[a,b];
        if(contactedAt&&elapsed-contactedAt>500)break;
      }
      await pause(50);
    }
    assert.ok(contactedAt>0,'both players must receive side-panel damage from their isolated contact: '+JSON.stringify(final.map(p=>({s:p.state.s,offset:p.state.offset,speed:p.state.speed,direction:p.state.direction,steer:p.state.steer,dents:p.state.dents,ack:p.ack,seq:p.id===host.id?host.seq:guest.seq}))));
    const [a,b]=contactSnapshot.length?contactSnapshot:final;
    assert.ok(Math.abs(a.state.s-b.state.s)<4.42,'the pair must remain longitudinally in the contact zone: '+JSON.stringify({contactedAt,host:{s:a.state.s,offset:a.state.offset,dents:a.state.dents},guest:{s:b.state.s,offset:b.state.offset,dents:b.state.dents},latest:final.map(p=>({s:p.state.s,offset:p.state.offset,dents:p.state.dents}))}));
    assert.ok(Math.abs(a.state.offset-b.state.offset)>=2.0,'the server must separate the car bodies');
    assert.ok(Math.abs(b.state.steer)<.01,'the unsteered guest must remain at neutral input');
    assert.ok(maxGuestYawPerTick<.055,`contact must not create an unsteered yaw impulse beyond the per-tick cap (${maxGuestYawPerTick.toFixed(3)} rad/tick)`);
    assert.ok(maxGuestOffsetPerTick<.35,`contact must not create a lateral snap beyond normal road-frame movement (${maxGuestOffsetPerTick.toFixed(3)} m/tick)`);
    assert.equal(clientError,'');
    console.log(JSON.stringify({ok:true,track:'b',contactedAtMs:contactedAt,host:{s:+a.state.s.toFixed(2),offset:+a.state.offset.toFixed(2),direction:+a.state.direction.toFixed(3),steer:a.state.steer,dents:a.state.dents},guest:{s:+b.state.s.toFixed(2),offset:+b.state.offset.toFixed(2),direction:+b.state.direction.toFixed(3),steer:b.state.steer,dents:b.state.dents},maxGuestOffsetPerTick:+maxGuestOffsetPerTick.toFixed(3),maxGuestYawPerTick:+maxGuestYawPerTick.toFixed(3)}));
  }finally{clearInterval(pulse);}
}finally{clearInterval(pulse);for(const client of clients)client.socket.close();}
