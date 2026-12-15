import {openCourse,launchSetup} from './wizard-test-helpers.mjs';
import {chromium} from 'playwright';
import {WebSocket} from 'ws';
import {setTimeout as delay} from 'node:timers/promises';
import assert from 'node:assert/strict';
import {tracks} from '../src/shared/tracks.ts';
import {aiInput} from '../src/shared/physics.ts';
import {traffic} from '../src/shared/traffic.ts';
import {acknowledgeRace} from './race-handshake.mjs';
const url=process.env.TEST_URL??'http://localhost:5173';
const endpoint=new URL('/race',url);
endpoint.protocol=endpoint.protocol==='https:'?'wss:':'ws:';
const browser=await chromium.launch({executablePath:process.env.CHROME_PATH,args:['--enable-unsafe-swiftshader']});
const robot=new WebSocket(endpoint,{origin:url});
const send=msg=>robot.send(JSON.stringify(msg));
const track=tracks.get('b');
const errors=[];
let room,timer;const robotClient={};
async function until(fn,ms=15000){
  for(const end=Date.now()+ms;Date.now()<end;){
    if(fn())return;
    await delay(25);
  }
  throw Error('Timeout '+fn+' '+JSON.stringify(errors));
}
robot.on('message',raw=>{
  const msg=JSON.parse(raw.toString());
  if(msg.type==='hello')send({type:'create',name:'Pilot',track:'b',car:3,day:true});
  if(msg.room){room=msg.room;acknowledgeRace(robot,robotClient,msg.room);}
});
try{
  await until(()=>room);
  const captures=[new Map(),new Map()];
  for(const [index,frames] of captures.entries()){
    const p=await browser.newPage({viewport:{width:900,height:600}});
    p.on('pageerror',e=>errors.push(e.message));
    p.on('console',m=>{if(m.type()==='error')errors.push(m.text())});
    p.on('websocket',ws=>ws.on('framereceived',({payload})=>{
      const {room:r}=JSON.parse(String(payload));
      if(r?.reactions&&r.players[0].state.dents[3]>0&&Object.keys(r.reactions).length)frames.set(r.tick,r);
    }));
    await p.goto(url+'/?quality=low',{waitUntil:'networkidle'});
    await openCourse(p,true);await p.click('.route[data-id="b"]');
    await launchSetup(p,true);
    await p.fill('#driver','Witness'+index);
    await p.fill('#code',room.code);
    await p.click('#join');
    await until(()=>room.players.length===index+2);
  }
  send({type:'start'});
  await until(()=>room.phase==='race');
  assert.equal(room.track,'b');
  let seq=0;
  timer=setInterval(()=>{
    const v=room.players[0].state;
    send({type:'input',...aiInput(v,track,-track.route.width*.195,91,room.wet),seq:++seq});
  },17);
  await until(()=>captures.every(c=>c.size>6),40000);
  const tick=[...captures[0].keys()].find(k=>captures[1].has(k));
  assert(tick!==undefined);
  const [a,b]=captures.map(c=>c.get(tick));
  assert.deepEqual(a.reactions,b.reactions);
  const id=Object.keys(a.reactions)[0];
  const hit=a.reactions[id];
  const civil=r=>traffic(track,r.seed,tick-r.start,r.players[0].state.s,50,r.reactions).find(c=>c.id===id).state;
  assert.deepEqual(civil(a),civil(b));
  assert(civil(a).dents[2]>0&&a.players[0].state.dents[3]>0);
  assert.deepEqual(errors,[]);
  console.log('Both observers received the same impact',id,tick,'rear dent',hit.dents[2],'nose dent',a.players[0].state.dents[3]);
}finally{
  clearInterval(timer);robot.close();await browser.close();
}
