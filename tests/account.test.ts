import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {createLocalJWKSet,exportJWK,generateKeyPair,SignJWT} from 'jose';
import {accountApi,verifyGoogleToken,type AccountStore} from '../src/shared/account-api.js';
import {validateAccountSettings} from '../src/shared/account.js';
import {cars} from '../src/shared/physics.js';

test('Google identity verification and private account profiles',async()=>{
  const db=new DatabaseSync(':memory:');
  const store:AccountStore={
    first:async<T>(sql:string,...values:(string|number)[])=>db.prepare(sql).get(...values) as T|undefined??null,
    run:async(sql,...values)=>{db.prepare(sql).run(...values);}
  };
  const {privateKey,publicKey}=await generateKeyPair('RS256');
  const jwk=await exportJWK(publicKey);
  const keys=createLocalJWKSet({keys:[{...jwk,kid:'test',alg:'RS256'}]});
  const clientId='test.apps.googleusercontent.com',origin='https://game.example';
  const options={clientId,origins:new Set([origin]),store,ip:'test',
    verify:(token:string,audience:string,nonce:string)=>verifyGoogleToken(token,audience,nonce,keys)};
  async function call(path:string,method='GET',body?:unknown,token?:string,requestOrigin=origin){
    const headers=new Headers({Origin:requestOrigin});
    if(body!==undefined)headers.set('Content-Type','application/json');
    if(token)headers.set('Authorization','Bearer '+token);
    const result=await accountApi(new Request('https://api.example'+path,{method,headers,body:body===undefined?undefined:JSON.stringify(body)}),options);
    return {status:result.status,data:await result.json() as Record<string,any>};
  }
  async function signed(nonce:string,sub='user-a',aud=clientId,issuer='https://accounts.google.com',expired=false){
    return new SignJWT({nonce,name:'Driver'})
      .setProtectedHeader({alg:'RS256',kid:'test'}).setSubject(sub).setIssuer(issuer).setAudience(aud)
      .setIssuedAt().setExpirationTime(expired?0:'5m').sign(privateKey);
  }
  const challenge=async()=>String((await call('/auth/challenge','POST',{})).data.nonce);
  try{
    assert.equal((await call('/auth/config','GET',undefined,undefined,'https://evil.example')).status,403);
    assert.equal((await call('/auth/session')).status,401);
    const nonce=await challenge();
    assert.equal((await call('/auth/google','POST',{nonce,credential:await signed(nonce,'user-a','wrong')})).status,401);
    assert.equal((await call('/auth/google','POST',{nonce,credential:await signed('wrong')})).status,401);
    assert.equal((await call('/auth/google','POST',{nonce,credential:await signed(nonce,'user-a',clientId,'https://evil.example')})).status,401);
    assert.equal((await call('/auth/google','POST',{nonce,credential:await signed(nonce,'user-a',clientId,undefined,true)})).status,401);
    const credential=await signed(nonce);
    const login=await call('/auth/google','POST',{nonce,credential});
    assert.equal(login.status,200);assert.equal(login.data.profile,null);
    assert.equal((await call('/auth/google','POST',{nonce,credential})).status,401,'nonce cannot be replayed');
    const token=String(login.data.token);
    const settings={driver:'夜道',car:cars[0].id,transmission:'auto',steering:'buttons',sensitivity:95,quality:'minimum',garage:{[cars[0].id]:{paint:'#ff4411'}}};
    assert.ok(validateAccountSettings(settings));
    assert.equal(validateAccountSettings({...settings,sensitivity:999}),null);
    assert.equal((await call('/auth/profile','PUT',{settings:{...settings,car:'unknown'},revision:0},token)).status,400);
    const saved=await call('/auth/profile','PUT',{settings,revision:0},token);
    assert.equal(saved.status,200);assert.equal(saved.data.profile.revision,1);
    assert.equal((await call('/auth/profile','PUT',{settings,revision:0},token)).status,409);
    assert.equal((await call('/auth/profile','PUT',{settings,revision:1},token)).data.profile.revision,2);
    const otherNonce=await challenge();
    const other=await call('/auth/google','POST',{nonce:otherNonce,credential:await signed(otherNonce,'user-b')});
    assert.equal(other.status,200);
    assert.equal((await call('/auth/session','GET',undefined,String(other.data.token))).data.profile,null);
    assert.equal((await call('/auth/session','GET',undefined,token)).data.profile.settings.driver,'夜道');
    assert.equal((await call('/auth/session','DELETE',undefined,token)).status,200);
    assert.equal((await call('/auth/session','GET',undefined,token)).status,401);
    const againNonce=await challenge();
    const again=await call('/auth/google','POST',{nonce:againNonce,credential:await signed(againNonce)});
    const againToken=String(again.data.token);
    assert.equal((await call('/auth/account','DELETE',undefined,againToken)).status,200);
    assert.equal((await call('/auth/session','GET',undefined,againToken)).status,401);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM mv_auth_profiles WHERE sub=?').get('user-a')?.n,0);
    assert.equal((await call('/auth/session','GET',undefined,String(other.data.token))).status,200);
  }finally{db.close();}
});
