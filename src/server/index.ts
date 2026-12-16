import {numericCode,getCareer,awardCareer} from '../shared/career-api.js';
import {effectiveCar,raceReward,type MyCar} from '../shared/career.js';
import {traffic,hitTraffic,expireTraffic} from '../shared/traffic.js';
import { createServer } from 'node:http';
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import {Readable} from 'node:stream';
import {accountApi,resolveAccountSession,type AccountStore} from '../shared/account-api.js';
import { resolve, extname, sep } from 'node:path';
import { randomUUID } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { WebSocket, WebSocketServer } from 'ws';
import { ballot,finishFrame,resolveContacts,cars, clamp, neutral, simulate, spawn, type Driver, type Input, type RoomState } from '../shared/physics.js';
import { ARM_TIMEOUT_MS, PREPARE_TIMEOUT_MS, RACE_START_LEAD_MS, SYNC_TIMEOUT_MS, scheduleRaceStartAt } from '../shared/race-clock.js';
import { tracks } from '../shared/tracks.js';
import { decodeInput, encodeRaceSnapshot } from '../shared/online-wire.js';

interface Frame { seq:number; input:Input }
interface Member { socket:WebSocket; id:string; room?:Room; alive:boolean; inputTime:number; messageTime:number; budget:number; budgetTime:number; pending:Frame[]; latestSeq:number; input:Input; inputEcho:number;accountSub?:string }
interface Room { model:RoomState; members:Set<Member>; ended:number; lastClockAt:number;raceId?:string;paid?:boolean }
const rooms = new Map<string,Room>();
const port = Number(process.env.PORT ?? 5173);
const production = process.env.NODE_ENV === 'production';
const root = resolve('dist/web');
const media:Record<string,string> = {'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.json':'application/json','.svg':'image/svg+xml','.jpg':'image/jpeg','.png':'image/png','.webp':'image/webp','.woff2':'font/woff2','.glb':'model/gltf-binary','.wasm':'application/wasm'};
const vite = production ? undefined : await (await import('vite')).createServer({server:{middlewareMode:true,hmr:{port:Number(process.env.HMR_PORT??24678)}},appType:'spa'});
let localAccountStore:AccountStore|undefined;
async function getLocalAccountStore(){
  if(!process.env.GOOGLE_CLIENT_ID)return undefined;
  if(!localAccountStore){const {createLocalAccountStore}=await import('./account-store.js');localAccountStore??=createLocalAccountStore();}
  return localAccountStore;
}
async function awardRoom(room:Room){
  if(room.paid||!room.raceId)return;
  const store=await getLocalAccountStore();if(!store){room.paid=true;return;}
  const ordered=[...room.model.players].sort((a,b)=>(!!b.state.finish?1:0)-(!!a.state.finish?1:0)||b.state.s-a.state.s);
  for(const [i,p] of ordered.entries()){const sub=[...room.members].find(m=>m.id===p.id)?.accountSub;if(sub)await awardCareer(store,sub,'online:'+room.raceId,raceReward(i+1,true));}
  room.paid=true;
}
const server = createServer((req,res) => {
  res.setHeader('X-Content-Type-Options','nosniff');
  res.setHeader('Referrer-Policy','same-origin');
  res.setHeader('X-Frame-Options','DENY');
  if(req.url?.startsWith('/auth/')){
    void (async()=>{
      const host=req.headers.host??'localhost';
      // Browsers omit Origin on same-origin GET requests.
      const origin=req.headers.origin??(req.method==='GET'&&req.headers['sec-fetch-site']==='same-origin'?'http://'+host:undefined);
      const store=await getLocalAccountStore()??{first:async()=>null,run:async()=>{throw new Error('Account store unavailable');}};
      const headers=new Headers();
      for(const [key,value] of Object.entries(req.headers))if(value!==undefined)headers.set(key,Array.isArray(value)?value.join(','):value);
      if(origin&&!headers.has('Origin'))headers.set('Origin',origin);
      const method=req.method??'GET';
      const init:RequestInit&{duplex?:'half'}={method,headers};
      if(method!=='GET'&&method!=='HEAD'){init.body=Readable.toWeb(req) as ReadableStream;init.duplex='half';}
      const request=new Request('http://'+host+req.url,init);
      const origins=new Set(origin&&originAllowed(origin,host)?[origin]:[]);
      const result=await accountApi(request,{clientId:process.env.GOOGLE_CLIENT_ID,adminEmail:process.env.ADMIN_EMAIL,origins,store,ip:req.socket.remoteAddress??'unknown',canInvite:async(sub,code)=>{const room=rooms.get(code);return !!room&&['lobby','results'].includes(room.model.phase)&&[...room.members].some(m=>m.accountSub===sub);}});
      res.writeHead(result.status,Object.fromEntries(result.headers));res.end(Buffer.from(await result.arrayBuffer()));
    })().catch(()=>{if(!res.headersSent)res.writeHead(503);res.end();});
    return;
  }
  if (req.url === '/health') {
    res.setHeader('Content-Type','application/json');
    res.end(JSON.stringify({ok:true,rooms:rooms.size}));
    return;
  }
  if (vite) { vite.middlewares(req,res); return; }
  void (async () => {
    if (req.method!=='GET' && req.method!=='HEAD') { res.writeHead(405).end(); return; }
    const url = new URL(req.url ?? '/', 'http://localhost');
    const path = resolve(root, '.'+decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname));
    if (!path.startsWith(root+sep)) { res.writeHead(403).end(); return; }
    const info=await stat(path);
    if (!info.isFile()) { res.writeHead(404).end(); return; }
    res.writeHead(200,{'Content-Length':info.size,'Content-Type':media[extname(path)] ?? 'application/octet-stream',
      'Cache-Control':url.pathname.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache'});
    if (req.method==='HEAD') { res.end(); return; }
    createReadStream(path).on('error',()=>res.destroy()).pipe(res);
  })().catch(()=>{ if (!res.headersSent) res.writeHead(404).end(); else res.destroy(); });
});
const wss = new WebSocketServer({noServer:true,maxPayload:2048,perMessageDeflate:false});
server.on('upgrade',(req,socket,head)=>{
  if (req.url?.split('?')[0]!=='/race') {
    if (production) socket.destroy();
    return;
  }
  const origin=req.headers.origin;
  if (wss.clients.size>=500 || (production&&!origin) || (origin&&!originAllowed(origin,req.headers.host))) { socket.destroy(); return; }
  wss.handleUpgrade(req,socket,head,ws=>wss.emit('connection',ws));
});
function originAllowed(origin:string,host:string|undefined) {
  const configured=(process.env.PUBLIC_ORIGINS??process.env.PUBLIC_ORIGIN??'').split(',').map(value=>value.trim()).filter(Boolean);
  if (configured.length) return configured.includes(origin);
  try { return new URL(origin).host===host; } catch { return false; }
}
function send(socket:WebSocket,data:unknown) {
  if (socket.readyState===WebSocket.OPEN && socket.bufferedAmount < 128*1024) socket.send(JSON.stringify(data));
}
function broadcast(room:Room,data:unknown) {
  for (const m of room.members) send(m.socket,data);
}
function broadcastRoom(room:Room,type='room'){
  broadcast(room,{type,room:room.model,serverNow:Date.now()});
}
function broadcastRaceSnapshot(room:Room){
  const packet=encodeRaceSnapshot(room.model,new Map([...room.members].map(member=>[member.id,member.inputEcho])));
  for(const member of room.members)if(member.socket.readyState===WebSocket.OPEN&&member.socket.bufferedAmount<64*1024)member.socket.send(packet);
}
function leave(member:Member) {
  const room=member.room;
  if (!room) return;
  member.room=undefined;
  member.pending.length=0;
  room.members.delete(member);
  room.model.players=room.model.players.filter(p=>p.id!==member.id);
  if (room.members.size===0) { rooms.delete(room.model.code); return; }
  if (room.model.host===member.id) room.model.host=room.model.players[0].id;
  if(['preparing','syncing','arming','countdown'].includes(room.model.phase)){
    room.model.phase='lobby';room.model.prepareDeadlineAt=undefined;room.model.startAt=undefined;
    for(const player of room.model.players){player.ready=false;player.synced=false;player.displayReady=false;}
  }
  broadcastRoom(room);
}
function clean(value:unknown,max:number) {
  return typeof value==='string' ? Array.from(value.replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g,'').trim()).slice(0,max).join('') : '';
}
function inputFrom(p:Record<string,unknown>):Input {
  const number=(key:string,min:number,max:number) => typeof p[key]==='number' && Number.isFinite(p[key]) ? clamp(p[key],min,max) : 0;
  return {gas:number('gas',0,1),brake:number('brake',0,1),steer:number('steer',-1,1),lights:p.lights!==false,
    manual:p.manual===true,gearUp:p.gearUp===true,gearDown:p.gearDown===true};
}
const emotes=['👍','⚡','🌙','🏁'];
wss.on('connection',(socket:WebSocket)=>{
  const member:Member={socket,id:randomUUID(),alive:true,inputTime:0,messageTime:-Infinity,budget:130,budgetTime:performance.now(),pending:[],latestSeq:0,input:neutral,inputEcho:0};
  send(socket,{type:'hello',id:member.id});
  const fail=(message:string)=>send(socket,{type:'error',message});
  socket.on('pong',()=>{ member.alive=true; });
  socket.on('error',()=>leave(member));
  socket.on('close',()=>leave(member));
  socket.on('message',async(raw,isBinary)=>{
    const now=performance.now();
    member.budget=Math.min(130,member.budget+(now-member.budgetTime)*0.095);
    member.budgetTime=now;
    if (member.budget<1) return;
    member.budget--;
    if (isBinary) {
      const binary=Array.isArray(raw)?Buffer.concat(raw):raw;
      const input=decodeInput(binary as Uint8Array);
      if(!input)return;
      const room=member.room;
      if(!room)return;
      const startReached=room.model.phase==='countdown'&&!!room.model.startAt&&Date.now()>=room.model.startAt;
      if((room.model.phase!=='race'&&!startReached)||input.seq<=member.latestSeq||now-member.inputTime<22)return;
      member.latestSeq=input.seq;member.inputTime=now;member.inputEcho=input.echoAt;member.pending.length=0;member.pending.push({seq:input.seq,input:input.input});
      return;
    }
    let msg:Record<string,unknown>;
    try {
      const value=JSON.parse(raw.toString());
      if (!value || typeof value!=='object' || Array.isArray(value)) return;
      msg=value;
    } catch { return; }
    const {type}=msg;
    if (type==='create' || type==='join') {
      if (member.room) return fail('ルームを退出してから操作してください。');
      const c=typeof msg.car==='number' && Number.isInteger(msg.car) && cars[msg.car] ? msg.car : 0;
      let session:{sub:string;name:string}|null=null,build:MyCar|undefined;
      try{
        if(msg.token){const store=await getLocalAccountStore();session=store?await resolveAccountSession(store,msg.token):null;if(!session)return fail('ログインの有効期限が切れています。再ログインしてください。');
          if(msg.buildId){build=(await getCareer(store!,session.sub)).career.cars.find(b=>b.id===msg.buildId);if(!build||build.base!==cars[c].id)return fail('マイカーを確認できません。');}}
        else if(msg.buildId)return fail('マイカーにはログインが必要です。');
      }catch{return fail('アカウントを確認できません。');}
      if(cars[c].id==='ramjet-omega'&&!build)return fail('OMEGA はガレージで購入してください。');
      if(socket.readyState!==WebSocket.OPEN||member.room)return;
      let room:Room|undefined;
      if (type==='create') {
        if (rooms.size>=100) return fail('サーバーのルーム数が上限に達しました。');
        const track=typeof msg.track==='string' ? msg.track : 'c1';
        if (!tracks.has(track)) return fail('コースを選択してください。');
        let code:string;
        do { code=numericCode(); } while (rooms.has(code));
        room={model:{code,track,host:member.id,phase:'lobby',tick:0,start:0,players:[]},members:new Set(),ended:0,lastClockAt:0};
        rooms.set(code,room);
      } else {
        if (typeof msg.code!=='string'||!/^\d{6}$/.test(msg.code.trim())) return fail('数字6桁のルームコードを入力してください。');
        room=rooms.get(msg.code.trim().toUpperCase());
        if (!room) return fail('ルームが見つかりません。');
        if (!['lobby','results'].includes(room.model.phase)) return fail('レースが始まっています。');
        if (room.members.size>=5) return fail('ルームは満員です。');
      }
      const used=new Set(room.model.players.map(p=>p.slot));
      const slot=[0,1,2,3,4].find(i=>!used.has(i))!;
      room.model.players.push({id:member.id,vote:typeof msg.track==="string" && tracks.has(msg.track)?msg.track:room.model.track,day:msg.day===true,name:clean(msg.name,18)||'Driver',car:c,build,slot,ack:0,state:spawn(slot)});
      room.members.add(member);
      member.room=room;member.accountSub=session?.sub;
      broadcastRoom(room);
      return;
    }
    const room=member.room;
    if (!room) return;
    const player=room.model.players.find(p=>p.id===member.id)!;
    switch (type) {
      case 'pulse':
        send(socket,{type:'room',room:room.model,serverNow:Date.now(),echo:typeof msg.echo==='number'&&Number.isFinite(msg.echo)?msg.echo:undefined});
        break;
      case 'leave':
        leave(member);
        send(socket,{type:'left'});
        break;
      case 'vote':
        if(!['lobby','results'].includes(room.model.phase)) return;
        if(typeof msg.track!=='string'||!tracks.has(msg.track)) return;
        player.vote=msg.track;
        player.day=msg.day===true;
        broadcastRoom(room);
        break;
      case 'ready':
      case 'sync-ack': {
        const now=Date.now();
        if(type==='ready'&&room.model.phase==='preparing')player.ready=true;
        else if(type==='sync-ack'&&room.model.phase==='syncing')player.synced=true;
        else return;
        if(type==='ready'&&room.model.phase==='preparing'&&room.model.players.length>=2&&room.model.players.every(p=>p.ready)){
          room.model.phase='syncing';room.model.prepareDeadlineAt=now+SYNC_TIMEOUT_MS;
          for(const p of room.model.players)p.synced=false;
        }
        if(room.model.phase==='syncing'&&room.model.players.length>=2&&room.model.players.every(p=>p.synced)){
          room.model.phase='arming';room.model.prepareDeadlineAt=now+ARM_TIMEOUT_MS;room.model.startAt=scheduleRaceStartAt(now,RACE_START_LEAD_MS);
          for(const p of room.model.players)p.displayReady=false;
        }
        broadcastRoom(room);break;
      }
      case 'display-ready': {
        const requestedStart=msg.startAt;
        if(room.model.phase!=='arming'||typeof requestedStart!=='number'||room.model.startAt!==requestedStart)return;
        if(player.displayReady)return;
        player.displayReady=true;
        if(room.model.players.length>=2&&room.model.players.every(p=>p.displayReady)){
          const now=Date.now();
          if(!room.model.startAt||room.model.startAt-now<4000){
            room.model.startAt=scheduleRaceStartAt(now,RACE_START_LEAD_MS);
            for(const p of room.model.players)p.displayReady=false;
          }else{
            room.model.phase='countdown';room.model.prepareDeadlineAt=undefined;room.model.start=room.model.tick;
          }
        }
        broadcastRoom(room);break;
      }
      case 'ready-fail':
        if(!['preparing','syncing','arming'].includes(room.model.phase))return;
        room.model.phase='lobby';room.model.prepareDeadlineAt=undefined;room.model.startAt=undefined;
        for(const p of room.model.players){p.ready=false;p.synced=false;p.displayReady=false;}
        broadcastRoom(room);
        broadcast(room,{type:'error',message:'参加者の端末でゲームを準備できませんでした。画質を下げるか、もう一度お試しください。'});
        break;
      case 'rtc-signal': {
        if(typeof msg.to!=='string'||msg.to===member.id||msg.payload===undefined)return;
        let payload:string;
        try{payload=JSON.stringify(msg.payload);}catch{return;}
        if(payload.length>32_768)return;
        const target=[...room.members].find(candidate=>candidate.id===msg.to);
        if(target)send(target.socket,{type:'rtc-signal',from:member.id,payload:msg.payload});
        break;
      }
      case 'start':
        if (room.model.host!==member.id || !['lobby','results'].includes(room.model.phase)) return;
        room.model.track=ballot(room.model.players.map(p=>p.vote!),[...tracks.keys()]);
        room.model.day=ballot(room.model.players.map(p=>!!p.day),[false,true]);
        room.raceId=randomUUID();room.model.raceId=room.raceId;room.paid=false;
        room.model.reactions={};
        room.model.seed=1+Math.floor(Math.random()*1e8);
        room.model.wet=Math.random()<.35;
        room.model.start=room.model.tick;
        room.model.startAt=undefined;
        room.model.phase='preparing';
        room.model.prepareDeadlineAt=Date.now()+PREPARE_TIMEOUT_MS;
        for (const p of room.model.players) Object.assign(p,{state:spawn(p.slot),ack:0,ready:false,synced:false,displayReady:false});
        for (const m of room.members) { m.pending.length=0; m.input=neutral; m.inputTime=0; }
        broadcastRoom(room);
        break;
      case 'input': {
        const seq=msg.seq;
        const startReached=room.model.phase==='countdown'&&!!room.model.startAt&&Date.now()>=room.model.startAt;
        if ((room.model.phase!=='race'&&!startReached) || !Number.isSafeInteger(seq) || typeof seq!=='number'
          || seq<=member.latestSeq) return;
        member.latestSeq=seq;
        // Inputs are state, not actions. Replace stale queued states so a delayed
        // packet burst can never replay old steering or throttle after a newer release.
        member.pending.length=0;
        member.pending.push({seq,input:inputFrom(msg)});
        break;
      }
      case 'chat':
      case 'emote': {
        if (now-member.messageTime<700) return;
        const body=clean(msg.text,140);
        if (!body || (type==='emote'&&!emotes.includes(body))) return;
        member.messageTime=now;
        broadcast(room,{type:'chat',name:player.name,text:body,emote:type==='emote'});
        break;
      }
    }
  });
});
function tickRooms() {
  for (const {model,members} of rooms.values()) {
    if(model.phase==='results'){const room=rooms.get(model.code)!;if(!room.paid)void awardRoom(room).catch(error=>console.error('race payout failed',error));continue;}
    const room=rooms.get(model.code)!;
    const now=Date.now();
    if(model.phase==='preparing'||model.phase==='syncing'||model.phase==='arming'){
      if(model.prepareDeadlineAt&&now>=model.prepareDeadlineAt){
        model.phase='lobby';model.prepareDeadlineAt=undefined;model.startAt=undefined;
        for(const p of model.players){p.ready=false;p.synced=false;p.displayReady=false;}
        broadcastRoom(room);
      }
      continue;
    }
    if(model.phase==='countdown'){
      if(model.startAt&&now>=model.startAt){model.phase='race';model.start=model.tick;room.lastClockAt=0;broadcastRoom(room);}
      else if(now-room.lastClockAt>=100){room.lastClockAt=now;broadcastRoom(room);}
      continue;
    }
    if(model.phase==='lobby')continue;
    model.tick++;
    if (model.phase==='race') {
      const track=tracks.get(model.track)!;
      expireTraffic(model.reactions!,model.tick-model.start);
      const previous=model.players.map(p=>p.state.s);
      const now=performance.now();
      for (const p of model.players) {
        const member=[...members].find(m=>m.id===p.id)!;
        const next=member.pending.shift();
        if (next) { member.input=next.input; member.inputTime=now; p.ack=next.seq; }
        const command=now-member.inputTime<220?member.input:{...neutral,manual:member.input.manual,lights:member.input.lights};
        simulate(p.state,command,track,effectiveCar(p.car,p.build),model.tick-model.start+1,model.wet);
        hitTraffic(p.state,traffic(track,model.seed!,model.tick-model.start,p.state.s,8,model.reactions),track,model.reactions,model.tick-model.start,cars[p.car]?.id==='ramjet-omega');
      }
      if (!model.players.some(p=>p.state.finish)) resolveContacts(model.players,track);
      if (finishFrame(model.players,previous,track,model.tick-model.start+1) || model.tick-model.start>60*60*15) model.phase='results';
    }
    if(model.phase==='race')broadcastRaceSnapshot(room);
    else if (model.tick%3===0 && model.phase!=='results') broadcastRoom(room,'snapshot');
    if (model.phase==='results') {
      const room=rooms.get(model.code)!;
      if (room.ended!==model.start) { room.ended=model.start; broadcastRoom(room); }
    }
  }
}
let nextTick=performance.now();
setInterval(()=>{
  const now=performance.now();
  if (now-nextTick>150) nextTick=now;
  while (nextTick<=now) { tickRooms(); nextTick+=1000/60; }
},5).unref();
setInterval(()=>{
  for (const room of rooms.values()) for (const member of room.members) {
    if (!member.alive) member.socket.terminate();
    else { member.alive=false; member.socket.ping(); }
  }
  for (const ws of wss.clients) {
    if (![...rooms.values()].some(room=>[...room.members].some(m=>m.socket===ws))) {
      const missed=(ws as WebSocket & {idle?:number});
      missed.idle=(missed.idle??0)+1;
      if (missed.idle>20) ws.close(1000,'Idle');
    }
  }
},15000).unref();
server.listen(port,process.env.HOST ?? '0.0.0.0',()=>console.log('Midnight Viaduct on port '+port));
