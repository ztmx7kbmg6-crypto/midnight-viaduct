import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {createServer} from 'node:net';
import {once} from 'node:events';
import {WebSocket} from 'ws';

const reservation=createServer();
reservation.listen(0,'127.0.0.1');
await once(reservation,'listening');
const address=reservation.address();
assert.ok(address&&typeof address==='object');
await new Promise((resolve,reject)=>reservation.close(error=>error?reject(error):resolve()));

const port=address.port;
const origin=`http://127.0.0.1:${port}`;
const child=spawn(process.execPath,['dist/server/server/index.js'],{
  cwd:process.cwd(),
  env:{...process.env,NODE_ENV:'production',HOST:'127.0.0.1',PORT:String(port),PUBLIC_ORIGIN:''},
  stdio:['ignore','ignore','pipe'],
});
let stderr='';
child.stderr.setEncoding('utf8');
child.stderr.on('data',chunk=>stderr+=chunk);
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function waitForHealth(){
  for(let attempt=0;attempt<100;attempt++){
    if(child.exitCode!==null)throw new Error(`Production server exited: ${stderr}`);
    const response=await fetch(origin+'/health').catch(()=>null);
    if(response?.ok)return response;
    await delay(50);
  }
  throw new Error(`Production server failed to become healthy: ${stderr}`);
}
function waitForPacket(packets,predicate,timeout=3000){
  const end=Date.now()+timeout;
  return new Promise((resolve,reject)=>{
    const check=()=>{
      const index=packets.findIndex(predicate);
      if(index>=0){clearInterval(timer);resolve(packets.splice(index,1)[0]);}
      else if(Date.now()>=end){clearInterval(timer);reject(new Error('WebSocket packet timeout: '+JSON.stringify(packets)));}
    };
    const timer=setInterval(check,10);
    check();
  });
}

let socket;
try{
  const health=await waitForHealth();
  assert.deepEqual(await health.json(),{ok:true,rooms:0});

  const page=await fetch(origin+'/');
  assert.equal(page.status,200);
  assert.match(page.headers.get('content-type')??'',/text\/html/);
  const html=await page.text();
  const entry=html.match(/src="([^"]+\.js)"/);
  assert.ok(entry,'Production HTML should reference a bundled JavaScript entry');
  assert.equal((await fetch(new URL(entry[1],origin))).status,200);

  const manifestResponse=await fetch(origin+'/city/c1/manifest.json');
  assert.equal(manifestResponse.status,200);
  const manifest=await manifestResponse.json();
  assert.ok(manifest.tiles.length>0,'C1 PLATEAU manifest should contain tiles');
  assert.equal((await fetch(new URL('/city/c1/'+manifest.tiles[0].file,origin))).status,200);
  assert.equal((await fetch(origin+'/vehicles/db11.glb',{method:'HEAD'})).status,200);
  for(const [id,maxBytes] of [['458',1_500_000],['g500',2_500_000],['4runner',1_200_000],['mustang-scan',1_300_000]]){
    const lod=await fetch(origin+`/vehicles/minimum/${id}.glb`,{method:'HEAD'});
    assert.equal(lod.status,200,`Minimum vehicle LOD ${id} should be deployed`);
    assert.ok(Number(lod.headers.get('content-length'))<maxBytes,`Minimum vehicle LOD ${id} should stay compact`);
  }
  assert.equal((await fetch(origin+'/materials/asphalt_02-Diffuse.jpg',{method:'HEAD'})).status,200);

  const rejected=new WebSocket(origin.replace(/^http/,'ws')+'/race',{origin:'https://attacker.invalid'});
  const rejection=new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>reject(new Error('Foreign WebSocket Origin was not rejected')),2500);
    rejected.once('error',()=>{clearTimeout(timer);resolve();});
    rejected.once('open',()=>{clearTimeout(timer);reject(new Error('Foreign WebSocket Origin was accepted'));});
  });
  await rejection;
  rejected.terminate();

  socket=new WebSocket(origin.replace(/^http/,'ws')+'/race',{origin});
  const packets=[];
  socket.on('message',raw=>packets.push(JSON.parse(raw.toString())));
  await once(socket,'open');
  const hello=await waitForPacket(packets,p=>p.type==='hello');
  assert.ok(hello.id);
  socket.send(JSON.stringify({type:'create',name:'Production check',track:'c1',car:0}));
  const room=await waitForPacket(packets,p=>p.type==='room');
  assert.equal(room.room.players.length,1);
  assert.equal(room.room.players[0].name,'Production check');
  assert.match(room.room.code,/^[A-F0-9]{6}$/);

  socket.close();
  await delay(80);
  const after=await fetch(origin+'/health');
  assert.deepEqual(await after.json(),{ok:true,rooms:0});
  console.log('Production smoke passed: health, bundled entry, PLATEAU GLB, vehicle/material assets, Origin rejection, WebSocket room lifecycle.');
}finally{
  socket?.terminate();
  if(child.exitCode===null){
    child.kill('SIGTERM');
    await Promise.race([once(child,'exit'),delay(2000)]);
    if(child.exitCode===null)child.kill('SIGKILL');
  }
}
