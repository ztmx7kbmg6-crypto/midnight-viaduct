import {numericCode,getCareer,awardCareer} from '../shared/career-api.js';
import {effectiveCar,raceReward,type MyCar} from '../shared/career.js';
import { traffic, hitTraffic, expireTraffic } from '../shared/traffic.js';
import { ballot, finishFrame, resolveContacts, cars, clamp, neutral, simulate, spawn, STEP, type Driver, type Input, type RoomState } from '../shared/physics.js';
import { catchUpTicks, inputAtTime, inputIsFreshAt, mergeInputFrames, type InputFrame } from '../shared/input-timeline.js';
import { ARM_TIMEOUT_MS, PREPARE_TIMEOUT_MS, RACE_START_LEAD_MS, SYNC_TIMEOUT_MS, scheduleRaceStartAt } from '../shared/race-clock.js';
import { tracks } from '../shared/tracks.js';
import {decodeInput,encodeRaceSnapshot,type WireInput} from '../shared/online-wire.js';
import {accountApi,resolveAccountSession,type AccountStore} from '../shared/account-api.js';

type Socket=WebSocket&{accept():void};
type StoredInput={seq:number;input:Input;at:number};
type Stored={model:RoomState;lastTickAt:number;ended:number;inputs:Record<string,StoredInput>;armingGraceUsed?:boolean;revision:number;accounts?:Record<string,string>;raceId?:string};
type Room={model:RoomState;members:Set<Member>;data:Stored;lastPersistAt:number;lastMetadataAt:number;lastFrameReadAt:number;frameReadPromise?:Promise<void>;inputFrames:Record<string,InputFrame[]>};
type Member={socket:Socket;id:string;room?:Room;messageAt:number;lastSeq:number;lastSyncAt:number;lastInputAt:number;lastInputPersistAt:number;lastInputEcho:number;lastRoomReadAt:number;lastEventId:number;lastEventPollAt:number;signalCursor:number;lastSignalPollAt:number;lastPulseEcho?:number;queuedPulse?:Record<string,unknown>;pulsePending:boolean;closed:boolean;snapshotSessionDisabled?:boolean;disconnect?:()=>void};
interface D1ReadMeta {served_by_region?:string;served_by_primary?:boolean}
interface D1Result {success:boolean;meta:{changes:number};results?:unknown[]}
interface D1Statement {bind(...values:unknown[]):D1Statement;first<T=Record<string,unknown>>():Promise<T|null>;all<T=Record<string,unknown>>():Promise<{results:T[];meta?:D1ReadMeta}>;run():Promise<D1Result>}
interface D1Database {prepare(sql:string):D1Statement;withSession?(constraint?:string):D1Database}
interface ExecutionContext {waitUntil(promise:Promise<unknown>):void}
interface DurableObjectId {}
interface DurableObjectStub {fetch(request:Request):Promise<Response>}
interface DurableObjectNamespace {idFromName(name:string):DurableObjectId;get(id:DurableObjectId):DurableObjectStub}
interface DurableObjectState extends ExecutionContext {acceptWebSocket?(socket:WebSocket):void;getWebSockets?():WebSocket[]}
type Env={DB:D1Database;ROOM_HUB?:DurableObjectNamespace;TURN_KEY_ID?:string;TURN_KEY_API_TOKEN?:string;GOOGLE_CLIENT_ID?:string;ADMIN_EMAIL?:string;ACCOUNT_ORIGINS?:string};
const accountStores=new WeakMap<D1Database,AccountStore>();
function accountStore(db:D1Database):AccountStore{
  let store=accountStores.get(db);
  if(!store){
    store={first:async<T>(sql:string,...values:(string|number)[])=>db.prepare(sql).bind(...values).first<T>(),
      run:async(sql,...values)=>{await db.prepare(sql).bind(...values).run();}};
    accountStores.set(db,store);
  }
  return store;
}
const localRooms=new Map<string,Room>();
// Cross-isolate rooms use D1 as their shared transport. Keep this cadence
// close to the pulse throttle so WebSocket fallback does not render only a
// few new poses per second. Local rooms avoid these operations entirely.
const DISTRIBUTED_ROOM_POLL_MS=80;
const DISTRIBUTED_ROOM_CHECKPOINT_MS=80;
const emotes=new Set(['👍','⚡','🌙','🏁']);
const stepMs=STEP*1000;
let schemaReady:Promise<void>|undefined;
const roomQueues=new Map<string,Promise<void>>();
const liveInputFrames=new Map<string,Record<string,InputFrame[]>>();
let lastRoomCleanup=0;
const allowedOrigins=new Set(['https://ztmx7kbmg6-crypto.github.io']);

export default {async fetch(request:Request,env:Env,ctx?:ExecutionContext):Promise<Response>{
  const url=new URL(request.url);
  if(url.pathname.startsWith('/auth/')){
    const origins=new Set([...allowedOrigins,...(env.ACCOUNT_ORIGINS??'').split(',').map(s=>s.trim()).filter(Boolean)]);
    return accountApi(request,{clientId:env.GOOGLE_CLIENT_ID,adminEmail:env.ADMIN_EMAIL,origins,store:accountStore(env.DB),ip:request.headers.get('CF-Connecting-IP')??'unknown',canInvite:async(sub,code)=>{const room=await readStored(env.DB,code);return !!room&&['lobby','results'].includes(room.model.phase)&&Object.entries(room.accounts??{}).some(([id,account])=>account===sub&&room.model.players.some(p=>p.id===id));},findActiveRace:async(friendCode)=>{
      const friend=await env.DB.prepare('SELECT sub FROM mv_careers WHERE code=?').bind(friendCode).first<{sub:string}>();if(!friend)return null;
      const rows=await env.DB.prepare("SELECT code,data FROM mv_rooms WHERE updated_at>? ORDER BY updated_at DESC LIMIT 100").bind(Date.now()-15000).all<{code:string;data:string}>();
      for(const row of rows.results){try{const stored=JSON.parse(row.data) as Stored;if(stored.model.phase==='race'&&stored.model.players.length<5&&Object.values(stored.accounts??{}).includes(friend.sub))return row.code;}catch{/* Ignore corrupt or expired snapshots. */}}
      return null;
    }});
  }
  if(url.pathname==='/race'){
    if(!env.ROOM_HUB)return new Response('Room hub is not configured',{status:503});
    const id=env.ROOM_HUB.idFromName('midnight-viaduct-global-room-hub');
    return env.ROOM_HUB.get(id).fetch(request);
  }
  if(url.pathname==='/rtc/ice-servers')return turnIceServers(request,env);
  if(url.pathname==='/')return Response.redirect('https://ztmx7kbmg6-crypto.github.io/midnight-viaduct/',302);
  if(url.pathname==='/health'){
    await ensureSchema(env.DB);
    await reapRooms(env.DB);
    const readStartedAt=performance.now();
    const readRoute=env.DB.withSession?'first-unconstrained':'primary';
    const reader=env.DB.withSession?.('first-unconstrained')??env.DB;
    const result=await reader.prepare('SELECT COUNT(*) AS count FROM mv_rooms').all<{count:number}>();
    return Response.json({ok:true,rooms:result.results[0]?.count??0,transport:'websocket',state:'d1',d1Read:{route:readRoute,region:result.meta?.served_by_region??null,primary:result.meta?.served_by_primary??null,durationMs:Math.round((performance.now()-readStartedAt)*10)/10}});
  }
  return new Response('Midnight Viaduct online room server',{status:200,headers:{'Content-Type':'text/plain; charset=utf-8','Cache-Control':'no-store'}});
}};

/** A single small room hub keeps every player's live WebSocket in one isolate.
 * This removes per-snapshot D1 polling and makes signaling/state delivery immediate. */
export class RoomCoordinator {
  constructor(private readonly state:DurableObjectState,private readonly env:Env){}
  async fetch(request:Request):Promise<Response>{
  const env=this.env,ctx=this.state;
  const url=new URL(request.url);
  if(url.pathname!=='/race')return new Response('Room hub',{status:404});
  await ensureSchema(env.DB);
  await reapRooms(env.DB);
  if(request.method!=='GET'||request.headers.get('Upgrade')?.toLowerCase()!=='websocket')return new Response('WebSocket upgrade required',{status:426});
  const origin=request.headers.get('Origin');
  if(!origin||!(origin===url.origin||origin==='https://ztmx7kbmg6-crypto.github.io'))return new Response('Origin rejected',{status:403});
  const Pair=(globalThis as unknown as {WebSocketPair:new()=>Record<number,WebSocket>}).WebSocketPair;
  const pair=new Pair(),client=pair[0],server=pair[1] as Socket;server.accept();
    server.binaryType='arraybuffer';
    const member:Member={socket:server,id:crypto.randomUUID(),messageAt:0,lastSeq:0,lastSyncAt:0,lastInputAt:0,lastInputPersistAt:0,lastInputEcho:0,lastRoomReadAt:0,lastEventId:0,lastEventPollAt:0,signalCursor:0,lastSignalPollAt:0,pulsePending:false,closed:false};
  const disconnect=()=>{
    member.closed=true;
    const cleanup=leave(member,env.DB).catch(error=>console.error('room leave failed',error instanceof Error?error.message:String(error)));
    if(ctx)ctx.waitUntil(cleanup);else void cleanup;
  };
  member.disconnect=disconnect;
  send(member,{type:'hello',id:member.id});
  server.addEventListener('message',event=>{
    if(member.closed)return;
    if(event.data instanceof ArrayBuffer){
      const input=decodeInput(event.data);if(!input)return;
      void processInput(member,input,env.DB).catch(error=>{console.error('binary input failed',error instanceof Error?error.message:String(error));fail(member,'入力同期に失敗しました。');});return;
    }
    const raw=typeof event.data==='string'?event.data:'';if(raw.length>16000)return;
    let message:Record<string,unknown>;try{const value=JSON.parse(raw);if(!value||typeof value!=='object'||Array.isArray(value))return;message=value;}catch{return;}
    const run=()=>handle(member,message,env.DB,ctx).catch(error=>{console.error('room message failed',error instanceof Error?error.message:String(error));fail(member,'ルーム同期に失敗しました。再接続してください。');});
    const code=member.room?.model.code;
    if(code&&!['input','pulse'].includes(String(message.type)))void serializeRoom(code,run);else void run();
  });
  server.addEventListener('close',disconnect);server.addEventListener('error',disconnect);
  return new Response(null,{status:101,webSocket:client} as ResponseInit&{webSocket:WebSocket});
  }
}

async function ensureSchema(db:D1Database){
  schemaReady??=Promise.all([
    db.prepare('CREATE TABLE IF NOT EXISTS mv_rooms (code TEXT PRIMARY KEY, revision INTEGER NOT NULL, data TEXT NOT NULL, updated_at INTEGER NOT NULL)').run(),
    db.prepare('CREATE TABLE IF NOT EXISTS mv_room_inputs (code TEXT NOT NULL, player_id TEXT NOT NULL, seq INTEGER NOT NULL, data TEXT NOT NULL, updated_at INTEGER NOT NULL, PRIMARY KEY(code,player_id))').run(),
    db.prepare('CREATE TABLE IF NOT EXISTS mv_room_input_frames (code TEXT NOT NULL, player_id TEXT NOT NULL, seq INTEGER NOT NULL, data TEXT NOT NULL, updated_at INTEGER NOT NULL, PRIMARY KEY(code,player_id,seq))').run(),
    db.prepare('CREATE INDEX IF NOT EXISTS mv_room_input_frames_room ON mv_room_input_frames(code,player_id,seq)').run(),
    db.prepare('CREATE INDEX IF NOT EXISTS mv_room_input_frames_recent ON mv_room_input_frames(code,updated_at)').run(),
    db.prepare('CREATE TABLE IF NOT EXISTS mv_room_events (id INTEGER PRIMARY KEY AUTOINCREMENT, code TEXT NOT NULL, name TEXT NOT NULL, text TEXT NOT NULL, emote INTEGER NOT NULL, created_at INTEGER NOT NULL)').run(),
    db.prepare('CREATE TABLE IF NOT EXISTS mv_room_signals (id INTEGER PRIMARY KEY AUTOINCREMENT, code TEXT NOT NULL, sender TEXT NOT NULL, target TEXT NOT NULL, payload TEXT NOT NULL, created_at INTEGER NOT NULL)').run(),
    db.prepare('CREATE TABLE IF NOT EXISTS mv_turn_rate (client_hash TEXT NOT NULL, window INTEGER NOT NULL, count INTEGER NOT NULL, PRIMARY KEY(client_hash,window))').run(),
    db.prepare('CREATE INDEX IF NOT EXISTS mv_turn_rate_window ON mv_turn_rate(window)').run(),
    db.prepare('CREATE INDEX IF NOT EXISTS mv_room_signals_target ON mv_room_signals(code,target,id)').run()
  ]).then(()=>undefined).catch(e=>{schemaReady=undefined;throw e;});
  await schemaReady;
}
function turnResponse(body:unknown,status:number,origin:string|null){
  const headers=new Headers({'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store, private','Pragma':'no-cache','Vary':'Origin'});
  if(origin&&allowedOrigins.has(origin))headers.set('Access-Control-Allow-Origin',origin);
  return new Response(JSON.stringify(body),{status,headers});
}
async function turnIceServers(request:Request,env:Env):Promise<Response>{
  const origin=request.headers.get('Origin');
  if(!origin||!allowedOrigins.has(origin))return turnResponse({error:'origin_rejected'},403,null);
  if(request.method!=='GET')return turnResponse({error:'method_not_allowed'},405,origin);
  await ensureSchema(env.DB);
  if(!env.TURN_KEY_ID||!env.TURN_KEY_API_TOKEN)return turnResponse({error:'turn_unavailable'},503,origin);
  const address=request.headers.get('CF-Connecting-IP')??'unknown';
  const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(address));
  const clientHash=Array.from(new Uint8Array(digest),byte=>byte.toString(16).padStart(2,'0')).join('');
  const window=Math.floor(Date.now()/60_000);
  await env.DB.prepare('INSERT INTO mv_turn_rate(client_hash,window,count) VALUES(?,?,1) ON CONFLICT(client_hash,window) DO UPDATE SET count=count+1').bind(clientHash,window).run();
  const rate=await env.DB.prepare('SELECT count FROM mv_turn_rate WHERE client_hash=? AND window=?').bind(clientHash,window).first<{count:number}>();
  if((rate?.count??0)>6)return turnResponse({error:'rate_limited'},429,origin);
  if(rate?.count===1)await env.DB.prepare('DELETE FROM mv_turn_rate WHERE window<?').bind(window-2).run();
  const endpoint=`https://rtc.live.cloudflare.com/v1/turn/keys/${encodeURIComponent(env.TURN_KEY_ID)}/credentials/generate-ice-servers`;
  let upstream:Response;
  try{
    upstream=await fetch(endpoint,{method:'POST',headers:{Authorization:`Bearer ${env.TURN_KEY_API_TOKEN}`,'Content-Type':'application/json'},body:JSON.stringify({ttl:3600}),signal:AbortSignal.timeout(5000)});
  }catch{return turnResponse({error:'turn_credentials_unavailable'},502,origin);}
  if(!upstream.ok)return turnResponse({error:'turn_credentials_unavailable'},502,origin);
  let value:unknown;try{value=await upstream.json();}catch{return turnResponse({error:'invalid_turn_response'},502,origin);}
  if(!value||typeof value!=='object'||!Array.isArray((value as {iceServers?:unknown}).iceServers))return turnResponse({error:'invalid_turn_response'},502,origin);
  const iceServers=(value as {iceServers:unknown[]}).iceServers.flatMap(item=>{
    if(!item||typeof item!=='object')return[];
    const row=item as {urls?:unknown;username?:unknown;credential?:unknown};
    const urls=Array.isArray(row.urls)?row.urls.filter((entry):entry is string=>typeof entry==='string'&&/^turns?:/i.test(entry)):typeof row.urls==='string'&&/^turns?:/i.test(row.urls)?[row.urls]:[];
    if(!urls.length||typeof row.username!=='string'||typeof row.credential!=='string')return[];
    return[{urls,username:row.username,credential:row.credential}];
  });
  if(!iceServers.length)return turnResponse({error:'invalid_turn_response'},502,origin);
  return turnResponse({iceServers,expiresIn:3600},200,origin);
}
async function reapRooms(db:D1Database){
  const now=Date.now();if(now-lastRoomCleanup<600_000)return;lastRoomCleanup=now;
  try{const cutoff=now-7_200_000;await db.prepare('DELETE FROM mv_room_inputs WHERE code IN (SELECT code FROM mv_rooms WHERE updated_at < ?)').bind(cutoff).run();await db.prepare('DELETE FROM mv_room_input_frames WHERE code IN (SELECT code FROM mv_rooms WHERE updated_at < ?)').bind(cutoff).run();await db.prepare('DELETE FROM mv_room_events WHERE code IN (SELECT code FROM mv_rooms WHERE updated_at < ?)').bind(cutoff).run();await db.prepare('DELETE FROM mv_room_signals WHERE created_at < ?').bind(now-120_000).run();await db.prepare('DELETE FROM mv_rooms WHERE updated_at < ?').bind(cutoff).run();}
  catch(error){lastRoomCleanup=0;throw error;}
}
async function serializeRoom<T>(code:string,work:()=>Promise<T>):Promise<T>{
  const previous=roomQueues.get(code)??Promise.resolve();let release!:()=>void;
  const turn=new Promise<void>(resolve=>{release=resolve;});const queued=previous.then(()=>turn);roomQueues.set(code,queued);
  await previous;
  try{return await work();}finally{release();if(roomQueues.get(code)===queued)roomQueues.delete(code);}
}
function send(member:Member,message:unknown){try{member.socket.send(JSON.stringify(message));}catch{/* close event removes the member */}}
function sendRoom(room:Room,type='room'){const serverNow=Date.now();for(const member of room.members)send(member,{type,room:room.model,serverNow});}
function sendBinarySnapshot(room:Room){
 const echoes=new Map([...room.members].map(member=>[member.id,member.lastInputEcho]));
 const packet=encodeRaceSnapshot(room.model,echoes);
 for(const member of room.members)if(!member.closed)try{member.socket.send(packet);}catch{/* a closing client is removed by its close event */}
}
function clean(value:unknown,max:number){return typeof value==='string'?Array.from(value.replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g,'').trim()).slice(0,max).join(''):'';}
function randomCode(){return numericCode();}
function inputFrom(p:Record<string,unknown>):Input{const n=(k:string,min:number,max:number)=>typeof p[k]==='number'&&Number.isFinite(p[k])?clamp(p[k] as number,min,max):0;return{gas:n('gas',0,1),brake:n('brake',0,1),steer:n('steer',-1,1),lights:p.lights!==false,manual:p.manual===true,gearUp:p.gearUp===true,gearDown:p.gearDown===true};}
async function readStored(db:D1Database,code:string):Promise<Stored|null>{const row=await db.prepare('SELECT revision,data FROM mv_rooms WHERE code=?').bind(code).first<{revision:number;data:string}>();if(!row)return null;try{return {...JSON.parse(row.data) as Stored,revision:row.revision};}catch{return null;}}
async function readSnapshotStored(member:Member,db:D1Database,code:string,now:number,stage:{roomReadRoute?:string;roomReadRegion?:string;roomReadPrimary?:boolean;roomSnapshotAgeMs?:number;roomSnapshotPhase?:string}):Promise<Stored|null>{
 if(!db.withSession||member.snapshotSessionDisabled){stage.roomReadRoute='primary';return readStored(db,code);}
 try{
  const session=db.withSession('first-unconstrained');
  const result=await session.prepare('SELECT revision,data,updated_at FROM mv_rooms WHERE code=?').bind(code).all<{revision:number;data:string;updated_at:number}>();
  stage.roomReadRoute='first-unconstrained';stage.roomReadRegion=result.meta?.served_by_region;stage.roomReadPrimary=result.meta?.served_by_primary;
  const row=result.results[0];if(!row)return null;
  stage.roomSnapshotAgeMs=Math.max(0,now-row.updated_at);
  try{const data={...JSON.parse(row.data) as Stored,revision:row.revision};stage.roomSnapshotPhase=data.model.phase;return data;}catch{return null;}
 }catch(error){
  member.snapshotSessionDisabled=true;stage.roomReadRoute='primary-session-fallback';
  console.error('D1 snapshot session unavailable',error instanceof Error?error.message:String(error));
  return readStored(db,code);
 }
}
async function writeInputFrame(db:D1Database,code:string,id:string,seq:number,input:Input,at:number){
  await db.prepare('INSERT INTO mv_room_input_frames(code,player_id,seq,data,updated_at) VALUES(?,?,?,?,?) ON CONFLICT(code,player_id,seq) DO NOTHING').bind(code,id,seq,JSON.stringify(input),at).run();
  if(seq%120<4)await db.prepare('DELETE FROM mv_room_input_frames WHERE code=? AND player_id=? AND seq<?').bind(code,id,Math.max(0,seq-360)).run();
}
async function readInputFrames(db:D1Database,code:string,fromTime:number):Promise<Record<string,InputFrame[]>>{
  const rows=await db.prepare('SELECT player_id,seq,data,updated_at FROM mv_room_input_frames WHERE code=? AND updated_at>=? ORDER BY updated_at,player_id,seq').bind(code,fromTime).all<{player_id:string;seq:number;data:string;updated_at:number}>();
  const frames:Record<string,InputFrame[]>={};
  for(const row of rows.results){try{(frames[row.player_id]??=[]).push({seq:row.seq,input:JSON.parse(row.data) as Input,at:row.updated_at});}catch{/* Ignore malformed input samples without poisoning room simulation. */}}
  return frames;
}
function rememberInputFrame(code:string,id:string,frame:InputFrame){
  const room=liveInputFrames.get(code)??{};
  const frames=room[id]??=[];
  frames.push(frame);
  if(frames.length>512)frames.splice(0,frames.length-384);
  liveInputFrames.set(code,room);
}
function recentInputFrames(code:string,now:number,fromTime:number):Record<string,InputFrame[]>{
  const room=liveInputFrames.get(code)??{};
  const cutoff=Math.min(now-15_000,fromTime-1000);
  for(const [id,frames] of Object.entries(room)){
    const recent=frames.filter(frame=>frame.at>=cutoff);
    if(recent.length)room[id]=recent;else delete room[id];
  }
  return room;
}
async function deliverEvents(member:Member,db:D1Database,code:string){const rows=await db.prepare('SELECT id,name,text,emote FROM mv_room_events WHERE code=? AND id>? ORDER BY id LIMIT 25').bind(code,member.lastEventId).all<{id:number;name:string;text:string;emote:number}>();for(const row of rows.results){send(member,{type:'chat',name:row.name,text:row.text,emote:row.emote===1});member.lastEventId=row.id;}}
async function deliverSignals(member:Member,db:D1Database,code:string){const rows=await db.prepare('SELECT id,sender,payload FROM mv_room_signals WHERE code=? AND target=? AND id>? ORDER BY id LIMIT 16').bind(code,member.id,member.signalCursor).all<{id:number;sender:string;payload:string}>();for(const row of rows.results){member.signalCursor=Math.max(member.signalCursor,row.id);try{send(member,{type:'rtc-signal',from:row.sender,payload:JSON.parse(row.payload)});}catch{/* Ignore an expired or malformed signaling record. */}}}
async function createStored(db:D1Database,data:Stored):Promise<boolean>{const result=await db.prepare('INSERT OR IGNORE INTO mv_rooms(code,revision,data,updated_at) VALUES(?,?,?,?)').bind(data.model.code,1,JSON.stringify({...data,revision:undefined}),Date.now()).run();return result.meta.changes===1;}
async function commitStored(db:D1Database,previous:Stored,next:Stored):Promise<boolean>{const result=await db.prepare('UPDATE mv_rooms SET revision=revision+1,data=?,updated_at=? WHERE code=? AND revision=?').bind(JSON.stringify({...next,revision:undefined}),Date.now(),previous.model.code,previous.revision).run();return result.meta.changes===1;}
async function mutate(db:D1Database,code:string,fn:(data:Stored)=>boolean|void):Promise<Stored|null>{
  for(let attempt=0;attempt<8;attempt++){const current=await readStored(db,code);if(!current)return null;const next=structuredClone(current);if(fn(next)===false)return current;if(await commitStored(db,current,next)){next.revision=current.revision+1;return next;}await new Promise(resolve=>setTimeout(resolve,12+Math.random()*Math.min(220,attempt*32)));}
  throw new Error('D1 room revision contention');
}
function bindRoom(member:Member,data:Stored,db:D1Database){let room=localRooms.get(data.model.code);if(!room){room={model:data.model,members:new Set(),data,lastPersistAt:Date.now(),lastMetadataAt:Date.now(),lastFrameReadAt:0,inputFrames:{}};localRooms.set(data.model.code,room);}else{room.model=data.model;room.data=data;}room.members.add(member);member.room=room;return room;}
function hasAllLocalPlayers(room:Room){const live=[...room.members].filter(peer=>!peer.closed);return live.length===room.model.players.length&&room.model.players.every(player=>live.some(peer=>peer.id===player.id));}
async function processInput(member:Member,frame:WireInput,db:D1Database){
 const room=member.room;if(!room)return;
 const now=Date.now(),clockReached=room.model.phase==='countdown'&&!!room.model.startAt&&now>=room.model.startAt;
 if((room.model.phase!=='race'&&!clockReached)||!Number.isSafeInteger(frame.seq)||frame.seq<=member.lastSeq||now-member.lastInputAt<22)return;
 member.lastSeq=frame.seq;member.lastInputAt=now;member.lastInputEcho=Number.isFinite(frame.echoAt)?frame.echoAt:0;
 const inputFrame={seq:frame.seq,input:frame.input,at:now};rememberInputFrame(room.model.code,member.id,inputFrame);
 if(!hasAllLocalPlayers(room)&&now-member.lastInputPersistAt>=50){member.lastInputPersistAt=now;await writeInputFrame(db,room.model.code,member.id,frame.seq,frame.input,now);}
 if(room.model.host!==member.id)return;
 const previous=room.data,next=structuredClone(previous),previousPhase=previous.model.phase;
 advance(next,now,recentInputFrames(room.model.code,now,previous.lastTickAt),true);
 if(next.model.tick===previous.model.tick&&next.model.phase===previous.model.phase)return;
 room.data=next;room.model=next.model;
 if(room.model.phase!==previousPhase){sendRoom(room);room.lastMetadataAt=now;}
 sendBinarySnapshot(room);
 if(room.model.phase==='results'){
   if(previous.model.phase!=='results'&&await commitStored(db,previous,next)){next.revision=previous.revision+1;room.data=next;room.model=next.model;room.lastPersistAt=now;}
   try{await awardOnlineRace(db,room.data);}catch(error){console.error('race payout failed',error);}
   sendRoom(room);room.lastMetadataAt=now;
 }else if(now-room.lastMetadataAt>=1000){sendRoom(room);room.lastMetadataAt=now;}
}
async function leave(member:Member,db:D1Database){const room=member.room;if(!room)return;member.room=undefined;room.members.delete(member);const live=liveInputFrames.get(room.model.code);if(live)delete live[member.id];const data=await mutate(db,room.model.code,stored=>{stored.model.players=stored.model.players.filter(p=>p.id!==member.id);delete stored.inputs[member.id];if(stored.accounts)delete stored.accounts[member.id];if(stored.model.host===member.id&&stored.model.players.length)stored.model.host=stored.model.players[0].id;if(['preparing','syncing','arming','countdown'].includes(stored.model.phase)){stored.model.phase='lobby';stored.model.prepareDeadlineAt=undefined;stored.model.startAt=undefined;for(const p of stored.model.players){p.ready=false;p.synced=false;p.displayReady=false;}}});await db.prepare('DELETE FROM mv_room_inputs WHERE code=? AND player_id=?').bind(room.model.code,member.id).run();await db.prepare('DELETE FROM mv_room_input_frames WHERE code=? AND player_id=?').bind(room.model.code,member.id).run();if(!data||!data.model.players.length){await db.prepare('DELETE FROM mv_room_inputs WHERE code=?').bind(room.model.code).run();await db.prepare('DELETE FROM mv_room_input_frames WHERE code=?').bind(room.model.code).run();await db.prepare('DELETE FROM mv_room_events WHERE code=?').bind(room.model.code).run();await db.prepare('DELETE FROM mv_rooms WHERE code=?').bind(room.model.code).run();localRooms.delete(room.model.code);liveInputFrames.delete(room.model.code);return;}room.model=data.model;room.data=data;sendRoom(room);}
const paidRaces=new Set<string>();
async function awardOnlineRace(db:D1Database,data:Stored){
 if(!data.raceId||paidRaces.has(data.raceId))return;
 const ordered=[...data.model.players].sort((a,b)=>(!!b.state.finish?1:0)-(!!a.state.finish?1:0)||b.state.s-a.state.s);
 for(const [i,p] of ordered.entries()){const sub=data.accounts?.[p.id];if(sub)await awardCareer(accountStore(db),sub,'online:'+data.raceId,raceReward(i+1,true));}
 paidRaces.add(data.raceId);if(paidRaces.size>500)paidRaces.delete(paidRaces.values().next().value!);
}
function fail(member:Member,message:string){send(member,{type:'error',message});}
async function handle(member:Member,msg:Record<string,unknown>,db:D1Database,ctx?:ExecutionContext){
 const type=msg.type;
 if(type==='create'||type==='join'){
  if(member.room)return fail(member,'ルームを退出してから操作してください。');
  const car=typeof msg.car==='number'&&Number.isInteger(msg.car)&&cars[msg.car]?msg.car:0;
  const store=accountStore(db);
  const session=msg.token?await resolveAccountSession(store,msg.token):null;
  if(msg.token&&!session)return fail(member,'ログインの有効期限が切れています。再ログインしてください。');
  let build:MyCar|undefined;
  if(msg.buildId){if(!session)return fail(member,'マイカーにはログインが必要です。');build=(await getCareer(store,session.sub)).career.cars.find(c=>c.id===msg.buildId);if(!build||cars[car].id!==build.base)return fail(member,'マイカーを確認できません。');}
  if(cars[car].id==='ramjet-omega'&&!build)return fail(member,'OMEGA はガレージで購入してください。');
  let data:Stored|null=null;let interrupting=false;
  if(type==='create'){
   const track=typeof msg.track==='string'?msg.track:'c1';if(!tracks.has(track))return fail(member,'コースを選択してください。');
   for(let i=0;i<30;i++){const code=randomCode();const model:RoomState={code,track,host:member.id,phase:'lobby',tick:0,start:0,players:[]};const candidate:Stored={model,lastTickAt:Date.now(),ended:-1,inputs:{},revision:0};if(await createStored(db,candidate)){data=candidate;break;}}
  }else{
   if(typeof msg.code!=='string'||!/^\d{6}$/.test(msg.code.trim()))return fail(member,'数字6桁のルームコードを入力してください。');data=await readStored(db,msg.code.trim().toUpperCase());if(!data)return fail(member,'ルームが見つかりません。');
   if(data.model.phase==='race'&&msg.interrupt===true&&session){
    const racers=[...new Set(Object.entries(data.accounts??{}).filter(([id])=>data!.model.players.some(p=>p.id===id)).map(([,sub])=>sub))].filter(sub=>sub!==session.sub);
    for(const friendSub of racers){const a=session.sub<friendSub?session.sub:friendSub,b=session.sub<friendSub?friendSub:session.sub;const friendship=await db.prepare('SELECT 1 FROM mv_friends WHERE a=? AND b=? AND accepted=1').bind(a,b).first();if(friendship){interrupting=true;break;}}
    if(!interrupting)return fail(member,'このレースに割り込めるフレンドがいないか、参加枠がありません。');
   }else if(!['lobby','results'].includes(data.model.phase))return fail(member,'レース中はフレンド画面の「割り込む」から参加してください。');
   if(data.model.players.length>=5)return fail(member,'ルームは満員です。');
  }
  if(!data)return fail(member,'ルームを作成できませんでした。もう一度お試しください。');
  const added=await mutate(db,data.model.code,stored=>{if((!['lobby','results'].includes(stored.model.phase)&&!(interrupting&&stored.model.phase==='race'))||stored.model.players.length>=5)return false;const slot=[0,1,2,3,4].find(i=>!stored.model.players.some(p=>p.slot===i));if(slot===undefined)return false;const vote=typeof msg.track==='string'&&tracks.has(msg.track)?msg.track:stored.model.track;const state=spawn(slot);if(interrupting){state.s=Math.max(25,Math.min(...stored.model.players.map(p=>p.state.s))-9);state.speed=Math.max(12,Math.min(...stored.model.players.map(p=>p.state.speed)));}stored.model.players.push({id:member.id,vote,day:msg.day===true,name:clean(msg.name,18)||'Driver',car,build,slot,ack:0,state});if(session)(stored.accounts??={})[member.id]=session.sub;stored.inputs[member.id]={seq:0,input:neutral,at:Date.now()};});
  if(!added||!added.model.players.some(p=>p.id===member.id))return fail(member,'レース中または満員のため参加できません。');
  member.lastEventId=(await db.prepare('SELECT COALESCE(MAX(id),0) AS id FROM mv_room_events WHERE code=?').bind(added.model.code).first<{id:number}>())?.id??0;
  const room=bindRoom(member,added,db);member.lastSeq=0;if(member.closed){member.disconnect?.();return;}sendRoom(room);if(interrupting)for(const peer of room.members)if(!peer.closed)send(peer,{type:'challenge',name:clean(msg.name,18)||'挑戦者'});return;
 }
 let room=member.room;if(!room)return;
 if(type==='input'){
  const seq=typeof msg.seq==='number'?msg.seq:-1;
  return processInput(member,{seq,input:inputFrom(msg),echoAt:typeof msg.echoAt==='number'?msg.echoAt:0},db);
 }
 if(type==='ready'||type==='sync-ack'){
  const now=Date.now();
  const data=await mutate(db,room.model.code,stored=>{
   const phase=stored.model.phase;
   if(type==='ready'&&phase==='preparing'){
    const p=stored.model.players.find(player=>player.id===member.id);if(!p||p.ready)return false;p.ready=true;
    if(stored.model.players.length>=2&&stored.model.players.every(player=>player.ready)){
     stored.model.phase='syncing';stored.model.prepareDeadlineAt=now+SYNC_TIMEOUT_MS;for(const player of stored.model.players)player.synced=false;
    }
  }else if(type==='sync-ack'&&phase==='syncing'){
    const p=stored.model.players.find(player=>player.id===member.id);if(!p||p.synced)return false;p.synced=true;
    if(stored.model.players.length>=2&&stored.model.players.every(player=>player.synced)){
     stored.model.phase='arming';stored.model.prepareDeadlineAt=now+ARM_TIMEOUT_MS;stored.model.startAt=scheduleRaceStartAt(now,RACE_START_LEAD_MS);stored.armingGraceUsed=false;
     for(const player of stored.model.players)player.displayReady=false;
    }
   }else return false;
  });
  if(data){room.model=data.model;room.data=data;sendRoom(room);}return;
 }
 if(type==='display-ready'){
  const requestedStart=msg.startAt,now=Date.now();
  const data=await mutate(db,room.model.code,stored=>{
   if(stored.model.phase!=='arming'||typeof requestedStart!=='number'||stored.model.startAt!==requestedStart)return false;
   const p=stored.model.players.find(player=>player.id===member.id);if(!p||p.displayReady)return false;p.displayReady=true;
   if(!stored.armingGraceUsed){stored.model.prepareDeadlineAt=now+ARM_TIMEOUT_MS;stored.armingGraceUsed=true;}
   if(stored.model.players.length>=2&&stored.model.players.every(player=>player.displayReady)){
    // Everyone has already confirmed that the compositor can render. If their
    // acknowledgements missed this epoch, move the shared epoch and start the
    // countdown directly; another acknowledgement round can expire on slow GPUs.
    if(!stored.model.startAt||stored.model.startAt-now<4000)stored.model.startAt=scheduleRaceStartAt(now,RACE_START_LEAD_MS);
    stored.model.phase='countdown';stored.model.prepareDeadlineAt=undefined;stored.model.start=stored.model.tick;
   }
  });if(data){room.model=data.model;room.data=data;sendRoom(room);}return;
 }
 if(type==='ready-fail'){
  const data=await mutate(db,room.model.code,stored=>{
   if(stored.model.phase!=='preparing'&&stored.model.phase!=='syncing'&&stored.model.phase!=='arming')return false;
   stored.model.phase='lobby';stored.model.startAt=undefined;stored.model.prepareDeadlineAt=undefined;
   for(const p of stored.model.players){p.ready=false;p.synced=false;p.displayReady=false;}
  });
  if(data){room.model=data.model;room.data=data;sendRoom(room);for(const peer of room.members)send(peer,{type:'error',message:'参加者の端末でゲームを準備できませんでした。画質を下げるか、もう一度お試しください。'});}return;
 }
 if(type==='rtc-signal'){
  if(typeof msg.to!=='string'||msg.to===member.id||!msg.payload||typeof msg.payload!=='object'||Array.isArray(msg.payload))return;
  const payload=msg.payload as Record<string,unknown>,serialized=JSON.stringify(payload);
  if(serialized.length>12000||(!('description'in payload)&&!('candidate'in payload)))return;
  if(!room.model.players.some(p=>p.id===msg.to))return;
  const target=[...room.members].find(peer=>!peer.closed&&peer.id===msg.to);
  if(target)send(target,{type:'rtc-signal',from:member.id,payload});return;
 }
 if(type==='pulse'){
   const now=Date.now();if(member.pulsePending){member.queuedPulse=msg;return;}if(now-member.lastSyncAt<45)return;member.lastSyncAt=now;member.pulsePending=true;
  if(typeof msg.echo==='number'&&Number.isFinite(msg.echo))member.lastPulseEcho=msg.echo;
  try{
   const workStartedAt=performance.now();
   const stageMs:{inputFlush:number;frameRead:number;roomRead:number;roomReadRoute?:string;roomReadRegion?:string;roomReadPrimary?:boolean;roomSnapshotAgeMs?:number;roomSnapshotPhase?:string;roomWrite:number;frameSource:'isolate'|'d1'}={inputFlush:0,frameRead:0,roomRead:0,roomWrite:0,frameSource:'d1'};
   const cached=room.data;
   const phase=cached.model.phase;
   const lifecycle=['preparing','syncing','arming'].includes(phase);
   const startDue=phase==='countdown'&&!!cached.model.startAt&&now>=cached.model.startAt;
   const hostSimulation=cached.model.host===member.id&&startDue;
   const liveMembers=[...room.members].filter(peer=>!peer.closed);
   const allPlayersLocal=liveMembers.length===cached.model.players.length&&cached.model.players.every(player=>liveMembers.some(peer=>peer.id===player.id));
   const shouldAdvance=lifecycle||startDue||hostSimulation;
   let data:Stored|null=cached;
   if(hostSimulation){
     let frames:Record<string,InputFrame[]>;
     let stageStartedAt=performance.now();
     if(allPlayersLocal){
       stageMs.frameSource='isolate';
       frames=recentInputFrames(cached.model.code,now,cached.lastTickAt);
     }else{
       const localFrames=recentInputFrames(cached.model.code,now,cached.lastTickAt);
       if((now-room.lastFrameReadAt>=200||!Object.keys(room.inputFrames).length)&&!room.frameReadPromise){
         room.lastFrameReadAt=now;
         let refresh:Promise<void>;
         refresh=readInputFrames(db,cached.model.code,cached.lastTickAt-2000).then(frames=>{room.inputFrames=frames;}).catch(error=>{room.lastFrameReadAt=0;console.error('distributed input refresh failed',error instanceof Error?error.message:String(error));}).finally(()=>{if(room.frameReadPromise===refresh)room.frameReadPromise=undefined;});
         room.frameReadPromise=refresh;
         if(ctx){try{ctx.waitUntil(refresh);}catch{await refresh;}}else await refresh;
       }
       frames=mergeInputFrames(room.inputFrames,localFrames);
       stageMs.frameRead=performance.now()-stageStartedAt;
     }
     const next=structuredClone(cached);
     advance(next,now,frames,true);
     if(next.model.tick!==cached.model.tick||next.model.phase!==cached.model.phase||next.model.players.some((player,index)=>player.ack!==cached.model.players[index]?.ack)){
       stageStartedAt=performance.now();
       const checkpointDue=next.model.phase!==cached.model.phase||now-room.lastPersistAt>=(allPlayersLocal?1000:DISTRIBUTED_ROOM_CHECKPOINT_MS);
       if(!checkpointDue){data=next;}
       else if(await commitStored(db,cached,next)){next.revision=cached.revision+1;data=next;room.lastPersistAt=now;}
       else{
         if(stageMs.frameSource==='isolate'){
           const fallbackStartedAt=performance.now();
           room.inputFrames=await readInputFrames(db,cached.model.code,cached.lastTickAt-2000);room.lastFrameReadAt=Date.now();
           frames=mergeInputFrames(room.inputFrames,recentInputFrames(cached.model.code,Date.now(),cached.lastTickAt));
           stageMs.frameRead+=performance.now()-fallbackStartedAt;stageMs.frameSource='d1';
         }
         data=await mutate(db,cached.model.code,d=>advance(d,now,frames,d.model.host===member.id));room.lastPersistAt=now;
       }
       stageMs.roomWrite=performance.now()-stageStartedAt;
     }
   }else if(shouldAdvance){
     data=await mutate(db,cached.model.code,d=>advance(d,now,{},d.model.host===member.id));
   }else if(allPlayersLocal&&phase==='race'){
     // Race membership is fixed for joining. The host pulse broadcasts each
     // committed snapshot, so local guest heartbeats need no D1 read.
     stageMs.frameSource='isolate';
     data=cached;
   }else{
     // Guest snapshots may be behind host state in another Worker isolate.
     data=cached;if(now-member.lastRoomReadAt>=DISTRIBUTED_ROOM_POLL_MS){member.lastRoomReadAt=now;const roomReadStartedAt=performance.now();data=await readSnapshotStored(member,db,cached.model.code,now,stageMs);stageMs.roomRead=performance.now()-roomReadStartedAt;}
   }
   if(data){if(data.model.phase==='results'){try{await awardOnlineRace(db,data);}catch(error){console.error('race payout failed',error);}}room.data=data;room.model=data.model;const serverNow=Date.now();if(hostSimulation&&allPlayersLocal){for(const peer of room.members)send(peer,{type:'room',room:data.model,serverNow,serverWorkMs:peer===member&&typeof msg.echo==='number'?performance.now()-workStartedAt:undefined,serverStagesMs:peer===member&&typeof msg.echo==='number'?stageMs:undefined,echo:peer.lastPulseEcho});}else send(member,{type:'room',room:data.model,serverNow,serverWorkMs:typeof msg.echo==='number'?performance.now()-workStartedAt:undefined,serverStagesMs:typeof msg.echo==='number'?stageMs:undefined,echo:typeof msg.echo==='number'&&Number.isFinite(msg.echo)?msg.echo:undefined});}
  }finally{
   member.pulsePending=false;
   const queued=member.queuedPulse;member.queuedPulse=undefined;
   if(queued&&!member.closed)queueMicrotask(()=>void handle(member,queued,db,ctx).catch(error=>{console.error('queued room pulse failed',error instanceof Error?error.message:String(error));fail(member,'ルーム同期に失敗しました。再接続してください。');}));
  }return;
 }
 const latest=await readStored(db,room.model.code);if(!latest)return fail(member,'ルームが終了しました。');
 room.data=latest;room.model=latest.model;
 const player=room.model.players.find(p=>p.id===member.id);if(!player){member.room=undefined;return fail(member,'ルームの参加状態が失われました。再参加してください。');}
 if(type==='leave'){await leave(member,db);send(member,{type:'left'});return;}
 if(type==='vote'){
  if(!['lobby','results'].includes(room.model.phase)||typeof msg.track!=='string'||!tracks.has(msg.track))return;
  const data=await mutate(db,room.model.code,d=>{const p=d.model.players.find(p=>p.id===member.id);if(!p||!['lobby','results'].includes(d.model.phase))return false;p.vote=msg.track as string;p.day=msg.day===true;if(typeof msg.car==='number'&&Number.isInteger(msg.car)&&cars[msg.car])p.car=msg.car;p.ready=false;});if(data){room.model=data.model;room.data=data;sendRoom(room);}return;
 }
 if(type==='race-ready'){
  if(!['lobby','results'].includes(room.model.phase)||typeof msg.track!=='string'||!tracks.has(msg.track))return;
  const session=msg.token?await resolveAccountSession(accountStore(db),msg.token):null;
  if(msg.token&&!session)return fail(member,'ログインの有効期限が切れています。再ログインしてください。');
  const car=typeof msg.car==='number'&&Number.isInteger(msg.car)&&cars[msg.car]?msg.car:player.car;
  let build:MyCar|undefined;
  if(msg.buildId){if(!session)return fail(member,'マイカーにはログインが必要です。');build=(await getCareer(accountStore(db),session.sub)).career.cars.find(c=>c.id===msg.buildId);if(!build||cars[car].id!==build.base)return fail(member,'マイカーを確認できません。');}
  if(cars[car].id==='ramjet-omega'&&!build)return fail(member,'OMEGA はガレージで購入してください。');
  const data=await mutate(db,room.model.code,d=>{
   if(!['lobby','results'].includes(d.model.phase))return false;
   const self=d.model.players.find(p=>p.id===member.id);if(!self)return false;
   self.vote=msg.track as string;self.day=msg.day===true;self.car=car;self.build=build;self.ready=true;
   if(d.model.players.length<2||!d.model.players.every(p=>p.ready))return;
   const now=Date.now();d.model.track=ballot(d.model.players.map(p=>p.vote!),[...tracks.keys()]);d.model.day=ballot(d.model.players.map(p=>!!p.day),[false,true]);d.raceId=crypto.randomUUID();d.model.raceId=d.raceId;d.model.reactions={};d.model.seed=1+Math.floor(Math.random()*1e8);d.model.wet=Math.random()<.35;d.model.start=d.model.tick;d.model.startAt=undefined;d.model.phase='preparing';d.model.prepareDeadlineAt=now+PREPARE_TIMEOUT_MS;d.lastTickAt=now;d.ended=-1;
   for(const p of d.model.players){Object.assign(p,{state:spawn(p.slot),ack:0,ready:false,synced:false,displayReady:false});d.inputs[p.id]={seq:0,input:neutral,at:now};}
  });
  if(data){room.model=data.model;room.data=data;if(data.model.phase==='preparing'){await db.prepare('DELETE FROM mv_room_input_frames WHERE code=?').bind(room.model.code).run();liveInputFrames.delete(room.model.code);}sendRoom(room);}return;
 }
 if(type==='start'){
  if(room.model.host!==member.id||!['lobby','results'].includes(room.model.phase))return;
  if(room.model.players.length<2)return fail(member,'対戦相手を待っています。二人以上でレースを開始できます。');
  const data=await mutate(db,room.model.code,d=>{if(d.model.host!==member.id||d.model.players.length<2||!['lobby','results'].includes(d.model.phase))return false;const now=Date.now();d.model.track=ballot(d.model.players.map(p=>p.vote!),[...tracks.keys()]);d.model.day=ballot(d.model.players.map(p=>!!p.day),[false,true]);d.raceId=crypto.randomUUID();d.model.raceId=d.raceId;d.model.reactions={};d.model.seed=1+Math.floor(Math.random()*1e8);d.model.wet=Math.random()<.35;d.model.start=d.model.tick;d.model.startAt=undefined;d.model.phase='preparing';d.model.prepareDeadlineAt=now+PREPARE_TIMEOUT_MS;d.lastTickAt=now;d.ended=-1;for(const p of d.model.players){Object.assign(p,{state:spawn(p.slot),ack:0,ready:false,synced:false,displayReady:false});d.inputs[p.id]={seq:0,input:neutral,at:now};}});if(data){await db.prepare('DELETE FROM mv_room_input_frames WHERE code=?').bind(room.model.code).run();liveInputFrames.delete(room.model.code);room.model=data.model;room.data=data;sendRoom(room);}return;
 }
 if(type==='chat'||type==='emote'){
  const now=Date.now();if(now-member.messageAt<700)return;const text=clean(msg.text,140);if(!text||(type==='emote'&&!emotes.has(text)))return;member.messageAt=now;for(const peer of room.members)if(!peer.closed)send(peer,{type:'chat',name:player.name,text,emote:type==='emote'});return;
 }
}
function advance(data:Stored,now:number,framesByPlayer:Record<string,InputFrame[]>,isHost:boolean){
 const model=data.model;
 if(model.phase==='preparing'||model.phase==='syncing'||model.phase==='arming'){
  if(!model.prepareDeadlineAt||now<model.prepareDeadlineAt)return false;
  model.phase='lobby';model.prepareDeadlineAt=undefined;model.startAt=undefined;data.lastTickAt=now;
  for(const p of model.players){p.ready=false;p.synced=false;p.displayReady=false;}
  return true;
 }
 if(model.phase==='countdown'){
  if(!model.startAt||now<model.startAt)return false;
  model.phase='race';model.start=model.tick;data.lastTickAt=model.startAt;
  if(!isHost)return true;
 }else if(model.phase!=='race'||!isHost)return false;
 const count=catchUpTicks(data.lastTickAt,now,stepMs);
 if(count<1)return true;
 const firstTickAt=data.lastTickAt+stepMs;
 data.lastTickAt+=count*stepMs;
 const indexes:Record<string,number>={};
 for(let advanced=0;advanced<count;advanced++){
  model.tick++;
  const track=tracks.get(model.track)!;
  const elapsed=model.tick-model.start;
  const tickTime=firstTickAt+advanced*stepMs;
  expireTraffic(model.reactions!,elapsed);
  const previous=model.players.map(p=>p.state.s);
  for(const p of model.players){
   let stored=data.inputs[p.id]??{seq:0,input:neutral,at:0};
   const frames=framesByPlayer[p.id]??[];
   let index=indexes[p.id]??0;
   stored=inputAtTime(frames,tickTime,stored);
   while(index<frames.length&&frames[index].at<=tickTime)index++;
   indexes[p.id]=index;
   data.inputs[p.id]=stored;
   p.ack=stored.seq;
   const fresh=inputIsFreshAt(stored,tickTime);
   const command=fresh?stored.input:{...neutral,manual:stored.input.manual,lights:stored.input.lights};
   simulate(p.state,command,track,effectiveCar(p.car,p.build),elapsed+1,!!model.wet);
   hitTraffic(p.state,traffic(track,model.seed!,elapsed,p.state.s,8,model.reactions),track,model.reactions!,elapsed,cars[p.car]?.id==='ramjet-omega');
  }
  if(!model.players.some(p=>p.state.finish))resolveContacts(model.players,track);
  if(finishFrame(model.players,previous,track,elapsed+1)||elapsed>60*60*15){
   model.phase='results';
   data.ended=model.start;
   return true;
  }
 }
 return true;
}
