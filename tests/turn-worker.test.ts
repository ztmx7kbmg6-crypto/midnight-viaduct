import assert from 'node:assert/strict';
import {test} from 'node:test';
import worker from '../src/worker/index.js';

const origin='https://ztmx7kbmg6-crypto.github.io';
function database(){
  const counts=new Map<string,number>();
  return{prepare(sql:string){let values:unknown[]=[];return{bind(...args:unknown[]){values=args;return this;},async run(){if(sql.startsWith('INSERT INTO mv_turn_rate')){const key=`${values[0]}:${values[1]}`;counts.set(key,(counts.get(key)??0)+1);}return{success:true,meta:{changes:1}};},async first<T>(){if(sql.startsWith('SELECT count FROM mv_turn_rate')){const key=`${values[0]}:${values[1]}`;return({count:counts.get(key)??0} as T);}return null;},async all<T>(){return{results:[] as T[]};}};}};
}

test('TURN credentials are unavailable unless server secrets exist',async()=>{
  const response=await worker.fetch(new Request('https://game.example/rtc/ice-servers',{headers:{Origin:origin}}),{DB:database()});
  assert.equal(response.status,503);
  assert.equal(response.headers.get('Access-Control-Allow-Origin'),origin);
  assert.ok((response.headers.get('Cache-Control')??'').includes('no-store'));
  assert.deepEqual(await response.json(),{error:'turn_unavailable'});
});

test('TURN endpoint rejects other origins and methods before issuing credentials',async()=>{
  const env={DB:database(),TURN_KEY_ID:'test-key',TURN_KEY_API_TOKEN:'test-secret'};
  const rejected=await worker.fetch(new Request('https://game.example/rtc/ice-servers',{headers:{Origin:'https://attacker.example'}}),env);
  assert.equal(rejected.status,403);
  const method=await worker.fetch(new Request('https://game.example/rtc/ice-servers',{method:'POST',headers:{Origin:origin}}),env);
  assert.equal(method.status,405);
});

test('TURN endpoint returns only short-lived TURN entries and rate limits callers',async()=>{
  const originalFetch=globalThis.fetch;
  let upstreamCalls=0;
  globalThis.fetch=async(input,init)=>{
    upstreamCalls++;
    assert.match(String(input),/rtc\.live\.cloudflare\.com\/v1\/turn\/keys\/test-key\/credentials\/generate-ice-servers/);
    assert.equal(new Headers(init?.headers).get('Authorization'),'Bearer test-secret');
    assert.deepEqual(JSON.parse(String(init?.body)),{ttl:3600});
    return Response.json({iceServers:[
      {urls:['stun:stun.example:3478'],username:'ignored',credential:'ignored'},
      {urls:['turn:turn.example:3478?transport=udp','turns:turn.example:5349'],username:'short-user',credential:'short-password'}
    ]});
  };
  try{
    const env={DB:database(),TURN_KEY_ID:'test-key',TURN_KEY_API_TOKEN:'test-secret'};
    const makeRequest=()=>new Request('https://game.example/rtc/ice-servers',{headers:{Origin:origin,'CF-Connecting-IP':'198.51.100.10'}});
    const response=await worker.fetch(makeRequest(),env);
    assert.equal(response.status,200);
    assert.equal(response.headers.get('Access-Control-Allow-Origin'),origin);
    const body=await response.json() as {iceServers:Array<{urls:string[];username:string;credential:string}>;expiresIn:number};
    assert.equal(body.expiresIn,3600);
    assert.deepEqual(body.iceServers,[{urls:['turn:turn.example:3478?transport=udp','turns:turn.example:5349'],username:'short-user',credential:'short-password'}]);
    for(let i=0;i<5;i++)assert.equal((await worker.fetch(makeRequest(),env)).status,200);
    assert.equal((await worker.fetch(makeRequest(),env)).status,429);
    assert.equal(upstreamCalls,6);
  }finally{globalThis.fetch=originalFetch;}
});
