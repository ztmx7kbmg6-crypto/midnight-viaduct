import {createRemoteJWKSet,jwtVerify,type JWTVerifyGetKey} from 'jose';
import {validateAccountSettings,type AccountProfile,type AccountUser} from './account.js';
import {careerApi} from './career-api.js';

export interface AccountStore {
  first<T>(sql:string,...values:(string|number)[]):Promise<T|null>;
  run(sql:string,...values:(string|number)[]):Promise<void>;
}
export type AccountApiOptions={
  clientId?:string;
  adminEmail?:string;
  origins:ReadonlySet<string>;
  store:AccountStore;
  ip:string;
  verify?:(token:string,clientId:string,nonce:string)=>Promise<{sub:string;name:string;email?:string}>;
  canInvite?:(sub:string,code:string)=>Promise<boolean>;
  findActiveRace?:(friendCode:string)=>Promise<string|null>;
};

const googleKeys=createRemoteJWKSet(new URL('https://www.googleapis.com/oauth2/v3/certs'));
export async function verifyGoogleToken(token:string,clientId:string,nonce:string,keys:JWTVerifyGetKey=googleKeys){
  const {payload}=await jwtVerify(token,keys,{algorithms:['RS256'],issuer:['https://accounts.google.com','accounts.google.com'],audience:clientId,requiredClaims:['sub','exp','iat','nonce']});
  if(typeof payload.sub!=='string'||!payload.sub||payload.nonce!==nonce||
    (payload.azp!==undefined&&payload.azp!==clientId))throw new Error('Invalid Google identity');
  const name=typeof payload.name==='string'?Array.from(payload.name.replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g,'').trim()).slice(0,80).join(''):'';
  return {sub:payload.sub,name:name||'Google ユーザー',email:payload.email_verified===true&&typeof payload.email==='string'?payload.email.toLowerCase():undefined};
}

const schema=[
  'CREATE TABLE IF NOT EXISTS mv_auth_challenges (hash TEXT PRIMARY KEY, expires INTEGER NOT NULL)',
  'CREATE TABLE IF NOT EXISTS mv_auth_users (sub TEXT PRIMARY KEY, name TEXT NOT NULL, email TEXT)',
  'CREATE TABLE IF NOT EXISTS mv_auth_sessions (hash TEXT PRIMARY KEY, sub TEXT NOT NULL REFERENCES mv_auth_users(sub) ON DELETE CASCADE, expires INTEGER NOT NULL)',
  'CREATE INDEX IF NOT EXISTS mv_auth_sessions_expiry ON mv_auth_sessions(expires)',
  'CREATE TABLE IF NOT EXISTS mv_auth_profiles (sub TEXT PRIMARY KEY REFERENCES mv_auth_users(sub) ON DELETE CASCADE, revision INTEGER NOT NULL, settings TEXT NOT NULL)',
  'CREATE TABLE IF NOT EXISTS mv_auth_rate (bucket TEXT PRIMARY KEY, count INTEGER NOT NULL, expires INTEGER NOT NULL)'
];
const ready=new WeakMap<AccountStore,Promise<void>>();
function ensure(store:AccountStore){
  let promise=ready.get(store);
  if(!promise){promise=Promise.all(schema.map(sql=>store.run(sql))).then(async()=>{
    try{await store.first('SELECT email FROM mv_auth_users LIMIT 1');}
    catch{
      try{await store.run('ALTER TABLE mv_auth_users ADD COLUMN email TEXT');}
      catch(error){try{await store.first('SELECT email FROM mv_auth_users LIMIT 1');}catch{throw error;}}
    }
  }).catch(error=>{ready.delete(store);throw error;});ready.set(store,promise);}
  return promise;
}
function randomToken(){
  return Array.from(crypto.getRandomValues(new Uint8Array(32)),b=>b.toString(16).padStart(2,'0')).join('');
}
async function hash(value:string){
  const bytes=new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(value)));
  return Array.from(bytes,b=>b.toString(16).padStart(2,'0')).join('');
}
const tokenPattern=/^[a-f0-9]{64}$/;
const sessionsMs=30*24*60*60*1000;
export async function resolveAccountSession(store:AccountStore,token:unknown){
  if(typeof token!=='string'||!tokenPattern.test(token))return null;
  try{return await store.first<{sub:string;name:string}>('SELECT s.sub,u.name FROM mv_auth_sessions s JOIN mv_auth_users u ON u.sub=s.sub WHERE s.hash=? AND s.expires>?',await hash(token),Date.now());}catch{return null;}
}
function response(body:unknown,status:number,origin?:string){
  const headers=new Headers({'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','Vary':'Origin','X-Content-Type-Options':'nosniff'});
  if(origin){headers.set('Access-Control-Allow-Origin',origin);headers.set('Access-Control-Allow-Methods','GET, POST, PUT, DELETE, OPTIONS');headers.set('Access-Control-Allow-Headers','Authorization, Content-Type');headers.set('Access-Control-Max-Age','600');}
  return new Response(JSON.stringify(body),{status,headers});
}
async function readBody(request:Request):Promise<Record<string,unknown>|null>{
  if(!request.headers.get('content-type')?.toLowerCase().startsWith('application/json'))return null;
  const reader=request.body?.getReader();if(!reader)return null;
  const chunks:Uint8Array[]=[];let size=0;
  while(true){const {value,done}=await reader.read();if(done)break;size+=value.byteLength;if(size>16384){await reader.cancel();return null;}chunks.push(value);}
  const bytes=new Uint8Array(size);let offset=0;for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.length;}
  try{const body:unknown=JSON.parse(new TextDecoder().decode(bytes));return body&&typeof body==='object'&&!Array.isArray(body)?body as Record<string,unknown>:null;}catch{return null;}
}
async function profile(store:AccountStore,sub:string):Promise<AccountProfile|null>{
  const row=await store.first<{revision:number;settings:string}>('SELECT revision,settings FROM mv_auth_profiles WHERE sub=?',sub);
  if(!row)return null;
  try{const settings=validateAccountSettings(JSON.parse(row.settings));return settings?{settings,revision:row.revision}:null;}catch{return null;}
}

/** Handles account routes for both the Worker and the local Node server. */
export async function accountApi(request:Request,options:AccountApiOptions):Promise<Response>{
  const origin=request.headers.get('Origin')??'',{store,clientId}=options;
  if(!options.origins.has(origin))return response({error:'origin_rejected'},403);
  const reply=(body:unknown,status=200)=>response(body,status,origin);
  if(request.method==='OPTIONS')return reply({});
  const path=new URL(request.url).pathname;
  if(path==='/auth/config'&&request.method==='GET')return reply({clientId:clientId||null});
  if(!clientId)return reply({error:'google_not_configured'},503);
  try{
    await ensure(store);
    const now=Date.now();
    if((path==='/auth/challenge'||path==='/auth/google')&&request.method==='POST'){
      const bucket=await hash(options.ip+'|'+Math.floor(now/60000));
      const rate=await store.first<{count:number}>('INSERT INTO mv_auth_rate(bucket,count,expires) VALUES(?,1,?) ON CONFLICT(bucket) DO UPDATE SET count=count+1 RETURNING count',bucket,now+120000);
      if(!rate||rate.count>30)return reply({error:'rate_limited'},429);
      if(rate.count===1&&Math.random()<.1){
        await Promise.all(['mv_auth_challenges','mv_auth_sessions','mv_auth_rate'].map(table=>store.run('DELETE FROM '+table+' WHERE expires<?',now)));
      }
      if(path==='/auth/challenge'){
        const nonce=randomToken();
        await store.run('INSERT INTO mv_auth_challenges(hash,expires) VALUES(?,?)',await hash(nonce),now+300000);
        return reply({nonce});
      }
      const body=await readBody(request);
      if(!body||typeof body.nonce!=='string'||!tokenPattern.test(body.nonce)||typeof body.credential!=='string'||body.credential.length>12000)return reply({error:'invalid_request'},400);
      let identity:{sub:string;name:string;email?:string};
      try{identity=await (options.verify??verifyGoogleToken)(body.credential,clientId,body.nonce);}catch{return reply({error:'invalid_identity'},401);}
      const consumed=await store.first<{hash:string}>('DELETE FROM mv_auth_challenges WHERE hash=? AND expires>? RETURNING hash',await hash(body.nonce),now);
      if(!consumed)return reply({error:'expired_challenge'},401);
      await store.run('INSERT INTO mv_auth_users(sub,name,email) VALUES(?,?,NULLIF(?,\'\')) ON CONFLICT(sub) DO UPDATE SET name=excluded.name,email=excluded.email',identity.sub,identity.name,identity.email??'');
      const token=randomToken();
      await store.run('INSERT INTO mv_auth_sessions(hash,sub,expires) VALUES(?,?,?)',await hash(token),identity.sub,now+sessionsMs);
      return reply({token,user:{name:identity.name},profile:await profile(store,identity.sub)});
    }
    if(!['/auth/session','/auth/profile','/auth/account'].includes(path)&&!path.startsWith('/auth/career'))return reply({error:'not_found'},404);
    const bearer=request.headers.get('Authorization')?.match(/^Bearer ([a-f0-9]{64})$/)?.[1];
    if(!bearer)return reply({error:'unauthorized'},401);
    const digest=await hash(bearer);
    const session=await store.first<{sub:string;name:string}>('SELECT s.sub,u.name FROM mv_auth_sessions s JOIN mv_auth_users u ON u.sub=s.sub WHERE s.hash=? AND s.expires>?',digest,now);
    if(!session)return reply({error:'unauthorized'},401);
    if(path.startsWith('/auth/career')){
      const body=request.method==='POST'?await readBody(request):null;
      const result=await careerApi(request,store,session.sub,body,options.canInvite,options.findActiveRace,options.adminEmail);
      return reply(result.body,result.status);
    }
    const user:AccountUser={name:session.name};
    if(path==='/auth/session'&&request.method==='GET')return reply({user,profile:await profile(store,session.sub)});
    if(path==='/auth/session'&&request.method==='DELETE'){
      await store.run('DELETE FROM mv_auth_sessions WHERE hash=?',digest);return reply({ok:true});
    }
    if(path==='/auth/account'&&request.method==='DELETE'){
      // Foreign keys also remove every session and the saved profile.
      await store.run('DELETE FROM mv_auth_users WHERE sub=?',session.sub);return reply({ok:true});
    }
    if(path==='/auth/profile'&&request.method==='PUT'){
      const body=await readBody(request),settings=validateAccountSettings(body?.settings),revision=body?.revision;
      if(!settings||typeof revision!=='number'||!Number.isSafeInteger(revision)||revision<0)return reply({error:'invalid_settings'},400);
      const json=JSON.stringify(settings);
      let saved:{revision:number}|null;
      if(revision===0)saved=await store.first('INSERT INTO mv_auth_profiles(sub,revision,settings) VALUES(?,1,?) ON CONFLICT(sub) DO NOTHING RETURNING revision',session.sub,json);
      else saved=await store.first('UPDATE mv_auth_profiles SET settings=?,revision=revision+1 WHERE sub=? AND revision=? RETURNING revision',json,session.sub,revision);
      if(!saved)return reply({error:'revision_conflict',profile:await profile(store,session.sub)},409);
      return reply({profile:{settings,revision:saved.revision}});
    }
    return reply({error:'method_not_allowed'},405);
  }catch{
    return reply({error:'account_service_unavailable'},503);
  }
}
