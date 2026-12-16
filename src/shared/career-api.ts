import {applyCareerAction,initialCareer,raceReward,type Career} from './career.js';
import type {AccountStore} from './account-api.js';
import {tracks} from './tracks.js';
import {cars} from './physics.js';

const initialized=new WeakMap<AccountStore,Promise<void>>();
async function schema(store:AccountStore){
  let task=initialized.get(store);
  if(!task){
    task=(async()=>{
      for(const sql of [
        'CREATE TABLE IF NOT EXISTS mv_careers (sub TEXT PRIMARY KEY REFERENCES mv_auth_users(sub) ON DELETE CASCADE, code TEXT UNIQUE NOT NULL, credits INTEGER NOT NULL, revision INTEGER NOT NULL, data TEXT NOT NULL)',
        'CREATE TABLE IF NOT EXISTS mv_career_rewards (sub TEXT NOT NULL REFERENCES mv_auth_users(sub) ON DELETE CASCADE, race TEXT NOT NULL, amount INTEGER NOT NULL, PRIMARY KEY(sub,race))',
        'CREATE TRIGGER IF NOT EXISTS mv_career_reward_credit AFTER INSERT ON mv_career_rewards BEGIN UPDATE mv_careers SET credits=credits+NEW.amount,revision=revision+1 WHERE sub=NEW.sub; END',
        'CREATE TABLE IF NOT EXISTS mv_career_runs (id TEXT PRIMARY KEY, sub TEXT NOT NULL REFERENCES mv_auth_users(sub) ON DELETE CASCADE, track TEXT NOT NULL, started INTEGER NOT NULL, minimum INTEGER NOT NULL, difficulty INTEGER NOT NULL DEFAULT 1)',
        'CREATE TABLE IF NOT EXISTS mv_friends (a TEXT NOT NULL REFERENCES mv_auth_users(sub) ON DELETE CASCADE, b TEXT NOT NULL REFERENCES mv_auth_users(sub) ON DELETE CASCADE, requester TEXT NOT NULL, accepted INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(a,b))',
        'CREATE TABLE IF NOT EXISTS mv_presence (sub TEXT PRIMARY KEY REFERENCES mv_auth_users(sub) ON DELETE CASCADE, seen INTEGER NOT NULL)',
        'CREATE TABLE IF NOT EXISTS mv_invites (id TEXT PRIMARY KEY, sender TEXT NOT NULL REFERENCES mv_auth_users(sub) ON DELETE CASCADE, recipient TEXT NOT NULL REFERENCES mv_auth_users(sub) ON DELETE CASCADE, room TEXT NOT NULL, expires INTEGER NOT NULL)',
        'CREATE INDEX IF NOT EXISTS mv_invites_recipient ON mv_invites(recipient,expires)'
      ])await store.run(sql);
      try{await store.first('SELECT difficulty FROM mv_career_runs LIMIT 1');}
      catch{
        try{await store.run('ALTER TABLE mv_career_runs ADD COLUMN difficulty INTEGER NOT NULL DEFAULT 1');}
        catch(error){try{await store.first('SELECT difficulty FROM mv_career_runs LIMIT 1');}catch{throw error;}}
      }
    })().catch(error=>{initialized.delete(store);throw error;});
    initialized.set(store,task);
  }
  await task;
}
export function numericCode(){
  const limit=Math.floor(0x100000000/900000)*900000;
  let n:number;do{n=crypto.getRandomValues(new Uint32Array(1))[0];}while(n>=limit);
  return String(100000+n%900000);
}
const id=()=>crypto.randomUUID();
type CareerRow={code:string;credits:number;revision:number;data:string};
export async function getCareer(store:AccountStore,sub:string):Promise<{career:Career;code:string}>{
  await schema(store);
  let row=await store.first<CareerRow>('SELECT code,credits,revision,data FROM mv_careers WHERE sub=?',sub);
  for(let attempt=0;!row&&attempt<12;attempt++){
    const initial=initialCareer();
    await store.run('INSERT OR IGNORE INTO mv_careers(sub,code,credits,revision,data) VALUES(?,?,?,?,?)',sub,numericCode(),initial.credits,0,JSON.stringify(initial));
    row=await store.first<CareerRow>('SELECT code,credits,revision,data FROM mv_careers WHERE sub=?',sub);
  }
  if(!row)throw new Error('career unavailable');
  return {code:row.code,career:{...JSON.parse(row.data) as Career,credits:row.credits,revision:row.revision}};
}
export async function awardCareer(store:AccountStore,sub:string,race:string,amount:number){
  if(!Number.isSafeInteger(amount)||amount<=0||amount>26400)return 0;
  await getCareer(store,sub);
  const row=await store.first<{amount:number}>('INSERT INTO mv_career_rewards(sub,race,amount) VALUES(?,?,?) ON CONFLICT(sub,race) DO NOTHING RETURNING amount',sub,race,amount);
  return row?.amount??0;
}
const pair=(a:string,b:string)=>a<b?[a,b]:[b,a];
export type CareerReply={status:number;body:unknown};
export async function careerApi(request:Request,store:AccountStore,sub:string,body:Record<string,unknown>|null,
  canInvite?:(sub:string,code:string)=>Promise<boolean>,findActiveRace?:(friendCode:string)=>Promise<string|null>,adminEmail?:string):Promise<CareerReply>{
  const reply=(body:unknown,status=200)=>({status,body});
  const path=new URL(request.url).pathname,method=request.method,now=Date.now();
  const {career,code}=await getCareer(store,sub);
  const admin=!!adminEmail&&!!await store.first('SELECT 1 FROM mv_auth_users WHERE sub=? AND lower(email)=lower(?)',sub,adminEmail.trim());
  if(path==='/auth/career'&&method==='GET')return reply({career,friendCode:code,admin});
  if(path==='/auth/career/reward'&&method==='GET'){
    const race=new URL(request.url).searchParams.get('race');
    if(!race||!/^[a-f0-9-]{36}$/i.test(race))return reply({error:'invalid_race'},400);
    const reward=await store.first<{amount:number}>('SELECT amount FROM mv_career_rewards WHERE sub=? AND race=?',sub,'online:'+race);
    return reply({amount:reward?.amount??0,career});
  }
  if(path==='/auth/career/action'&&method==='POST'){
    if(!body||body.revision!==career.revision)return reply({error:'revision_conflict',career},409);
    const next=applyCareerAction(career,body.action,id,admin);
    if(!next)return reply({error:'invalid_action',career},400);
    const saved=await store.first<{revision:number}>('UPDATE mv_careers SET credits=?,data=?,revision=revision+1 WHERE sub=? AND revision=? RETURNING revision',
      next.credits,JSON.stringify(next),sub,career.revision);
    if(!saved)return reply({error:'revision_conflict',career:(await getCareer(store,sub)).career},409);
    return reply({career:{...next,revision:saved.revision},friendCode:code,admin});
  }
  if(path==='/auth/career/run'&&method==='POST'){
    const track=typeof body?.track==='string'?tracks.get(body.track):undefined;
    const base=typeof body?.car==='string'?cars.find(c=>c.id===body.car):undefined;
    const difficulty=body?.difficulty??1;
    if(!track||!base||typeof difficulty!=='number'||!Number.isInteger(difficulty)||difficulty<0||difficulty>3)return reply({error:'invalid_run'},400);
    const run=id(),minimum=Math.floor(Math.max(0,track.length-40)/(base.top*1.054+13)*800);
    await store.run('DELETE FROM mv_career_runs WHERE sub=?',sub);
    await store.run('INSERT INTO mv_career_runs(id,sub,track,started,minimum,difficulty) VALUES(?,?,?,?,?,?)',run,sub,track.route.id,now,minimum,difficulty);
    return reply({run});
  }
  if(path==='/auth/career/finish'&&method==='POST'){
    if(typeof body?.run!=='string'||typeof body.place!=='number'||!Number.isInteger(body.place)||body.place<1||body.place>5)return reply({error:'invalid_run'},400);
    const run=await store.first<{started:number;minimum:number;difficulty:number}>('DELETE FROM mv_career_runs WHERE id=? AND sub=? AND started<=? AND started>? RETURNING started,minimum,difficulty',
      body.run,sub,now,now-3600000);
    if(!run||now-run.started<run.minimum)return reply({error:'invalid_run'},400);
    // Offline results are reported by the client. Cap the reward at a conservative fixed amount.
    const amount=await awardCareer(store,sub,'solo:'+body.run,raceReward(body.place,false,true,run.difficulty));
    return reply({amount,career:(await getCareer(store,sub)).career});
  }
  if(path==='/auth/career/social'&&method==='GET'){
    await store.run('INSERT INTO mv_presence(sub,seen) VALUES(?,?) ON CONFLICT(sub) DO UPDATE SET seen=excluded.seen WHERE mv_presence.seen<excluded.seen-10000',sub,now);
    const friends=await store.first<{data:string}>(`SELECT json_group_array(json_object('code',c.code,'name',u.name,'accepted',f.accepted,'incoming',f.requester<>?, 'online',COALESCE(p.seen,0)>?)) AS data
      FROM mv_friends f JOIN mv_auth_users u ON u.sub=CASE WHEN f.a=? THEN f.b ELSE f.a END
      JOIN mv_careers c ON c.sub=u.sub LEFT JOIN mv_presence p ON p.sub=u.sub WHERE f.a=? OR f.b=?`,sub,now-25000,sub,sub,sub);
    const invites=await store.first<{data:string}>(`SELECT json_group_array(json_object('id',i.id,'name',u.name,'room',i.room)) AS data
      FROM mv_invites i JOIN mv_auth_users u ON u.sub=i.sender WHERE i.recipient=? AND i.expires>?`,sub,now);
    const friendList=JSON.parse(friends?.data??'[]') as Array<{code:string;accepted:number;online:number;raceRoom?:string|null}>;
    if(findActiveRace)for(const friend of friendList)if(friend.accepted&&friend.online)friend.raceRoom=await findActiveRace(friend.code);
    return reply({friends:friendList,invites:JSON.parse(invites?.data??'[]')});
  }
  if(method==='POST'&&['/auth/career/friend','/auth/career/invite','/auth/career/respond'].includes(path)){
    const bucket='career:'+sub+':'+Math.floor(now/60000);
    const rate=await store.first<{count:number}>('INSERT INTO mv_auth_rate(bucket,count,expires) VALUES(?,1,?) ON CONFLICT(bucket) DO UPDATE SET count=count+1 RETURNING count',bucket,now+120000);
    if(!rate||rate.count>40)return reply({error:'rate_limited'},429);
    if(rate.count===1&&Math.random()<.1){
      await store.run('DELETE FROM mv_auth_rate WHERE expires<?',now);
      await store.run('DELETE FROM mv_invites WHERE expires<?',now);
      await store.run('DELETE FROM mv_career_runs WHERE started<?',now-3600000);
    }
  }
  if(path==='/auth/career/friend'&&method==='POST'){
    if(typeof body?.code!=='string'||!/^\d{6}$/.test(body.code))return reply({error:'invalid_code'},400);
    const other=await store.first<{sub:string}>('SELECT sub FROM mv_careers WHERE code=?',body.code);
    if(!other||other.sub===sub)return reply({error:'friend_not_found'},404);
    const [a,b]=pair(sub,other.sub);
    if(body.action==='request'){
      await store.run('INSERT INTO mv_friends(a,b,requester,accepted) VALUES(?,?,?,0) ON CONFLICT(a,b) DO NOTHING',a,b,sub);
    }else if(body.action==='accept'){
      await store.run('UPDATE mv_friends SET accepted=1 WHERE a=? AND b=? AND requester<>?',a,b,sub);
    }else if(body.action==='remove'){
      await store.run('DELETE FROM mv_friends WHERE a=? AND b=?',a,b);
    }else return reply({error:'invalid_action'},400);
    return reply({ok:true});
  }
  if(path==='/auth/career/invite'&&method==='POST'){
    if(typeof body?.code!=='string'||!/^\d{6}$/.test(body.code)||typeof body.room!=='string'||!/^\d{6}$/.test(body.room))return reply({error:'invalid_code'},400);
    const other=await store.first<{sub:string}>('SELECT sub FROM mv_careers WHERE code=?',body.code);
    if(!other||other.sub===sub)return reply({error:'friend_not_found'},404);
    const [a,b]=pair(sub,other.sub);
    const friendship=await store.first('SELECT 1 FROM mv_friends WHERE a=? AND b=? AND accepted=1',a,b);
    const online=await store.first('SELECT 1 FROM mv_presence WHERE sub=? AND seen>?',other.sub,now-25000);
    if(!friendship||!online||!canInvite||!await canInvite(sub,body.room))return reply({error:'invite_unavailable'},400);
    const recent=await store.first('SELECT 1 FROM mv_invites WHERE sender=? AND recipient=? AND expires>?',sub,other.sub,now+45000);
    if(recent)return reply({error:'invite_recent'},429);
    await store.run('INSERT INTO mv_invites(id,sender,recipient,room,expires) VALUES(?,?,?,?,?)',id(),sub,other.sub,body.room,now+60000);
    return reply({ok:true});
  }
  if(path==='/auth/career/respond'&&method==='POST'){
    if(typeof body?.id!=='string'||typeof body.accept!=='boolean')return reply({error:'invalid_invite'},400);
    const invite=await store.first<{room:string}>('DELETE FROM mv_invites WHERE id=? AND recipient=? AND expires>? RETURNING room',body.id,sub,now);
    return invite?reply({room:body.accept?invite.room:null}):reply({error:'invite_expired'},404);
  }
  return reply({error:'not_found'},404);
}
