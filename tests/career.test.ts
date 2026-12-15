import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {careerApi,getCareer,awardCareer,numericCode} from '../src/shared/career-api.js';
import {applyCareerAction,initialCareer,effectiveCar,raceReward} from '../src/shared/career.js';
import {cars} from '../src/shared/physics.js';
import type {AccountStore} from '../src/shared/account-api.js';

test('garage rules charge for upgrades and affect the selected vehicle',()=>{
  const start=initialCareer();
  const created=applyCareerAction(start,{type:'create',base:cars[0].id,name:'夜風',paint:'#2299ee'},()=> 'car-1')!;
  assert.equal(start.cars.length,1);
  assert.equal(created.selected,'car-1');
  assert.equal(created.credits,30000);
  const upgraded=applyCareerAction(created,{type:'upgrade',id:'car-1',kind:'engine'},()=> '')!;
  assert.equal(upgraded.credits,18000);
  assert.ok(effectiveCar(0,upgraded.cars[1]).power>cars[0].power);
  assert.equal(effectiveCar(1,upgraded.cars[1]),cars[1]);
  assert.equal(applyCareerAction(upgraded,{type:'edit',id:'car-1',name:'x',paint:'red'},()=>''),null);
  assert.equal(raceReward(1,true),12000);
  for(let i=0;i<50;i++)assert.match(numericCode(),/^[1-9]\d{5}$/);
});

test('career persistence, friends, invite authorization and one-time rewards',async()=>{
  const db=new DatabaseSync(':memory:');
  db.exec("PRAGMA foreign_keys=ON; CREATE TABLE mv_auth_rate(bucket TEXT PRIMARY KEY,count INTEGER NOT NULL,expires INTEGER NOT NULL); CREATE TABLE mv_auth_users(sub TEXT PRIMARY KEY,name TEXT NOT NULL); INSERT INTO mv_auth_users VALUES('a','A'),('b','B'),('c','C')");
  const store:AccountStore={
    first:async<T>(sql:string,...v:(string|number)[])=>db.prepare(sql).get(...v) as T|undefined??null,
    run:async(sql,...v)=>{db.prepare(sql).run(...v);}
  };
  const call=async(sub:string,path:string,body?:Record<string,unknown>,allowed=true)=>
    careerApi(new Request('https://example.test/auth/career'+path,{method:body?'POST':'GET'}),store,sub,body??null,async()=>allowed);
  try{
    const a=await getCareer(store,'a'),b=await getCareer(store,'b');await getCareer(store,'c');
    assert.notEqual(a.code,b.code);
    let result=await call('a','/action',{revision:0,action:{type:'select',id:'starter'}});
    assert.equal(result.status,200);
    assert.equal((await call('a','/action',{revision:0,action:{type:'select',id:null}})).status,409);
    assert.equal((await call('a','/friend',{code:b.code,action:'request'})).status,200);
    assert.equal((await call('b','/friend',{code:a.code,action:'accept'})).status,200);
    await call('b','/social');
    assert.equal((await call('a','/invite',{code:b.code,room:'123456'},false)).status,400);
    assert.equal((await call('a','/invite',{code:b.code,room:'123456'})).status,200);
    const social=(await call('b','/social')).body as {invites:{id:string}[];friends:{accepted:number}[]};
    assert.equal(social.friends[0].accepted,1);assert.equal(social.invites.length,1);
    const invite=social.invites[0].id;
    assert.equal((await call('c','/respond',{id:invite,accept:true})).status,404);
    assert.deepEqual((await call('b','/respond',{id:invite,accept:true})).body,{room:'123456'});
    assert.equal((await call('b','/respond',{id:invite,accept:true})).status,404);
    assert.equal(await awardCareer(store,'a','online:test',12000),12000);
    assert.equal(await awardCareer(store,'a','online:test',12000),0);
    assert.equal((await getCareer(store,'a')).career.credits,62000);
    const run=((await call('a','/run',{track:'c1',car:cars[3].id})).body as {run:string}).run;
    db.prepare('UPDATE mv_career_runs SET started=? WHERE id=?').run(Date.now()-3500000,run);
    result=await call('a','/finish',{run,place:2});
    assert.equal(result.status,200);
    assert.equal((await call('a','/finish',{run,place:2})).status,400);
    assert.equal((await getCareer(store,'a')).career.credits,69000);
    await store.run('DELETE FROM mv_auth_users WHERE sub=?','a');
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM mv_careers WHERE sub=?').get('a')?.n,0);
  }finally{db.close();}
});
