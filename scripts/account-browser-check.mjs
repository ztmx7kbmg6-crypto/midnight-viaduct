import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {mkdtemp,rm} from 'node:fs/promises';
import {createServer} from 'node:net';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {chromium} from 'playwright';

const directory=await mkdtemp(join(tmpdir(),'mv-account-check-'));
const listener=createServer();
await new Promise(resolve=>listener.listen(0,'127.0.0.1',resolve));
const port=listener.address().port;
await new Promise(resolve=>listener.close(resolve));
const server=spawn(process.execPath,['dist/server/server/index.js'],{
  env:{...process.env,NODE_ENV:'production',PORT:String(port),GOOGLE_CLIENT_ID:'test.apps.googleusercontent.com',MV_ACCOUNT_DB:join(directory,'accounts.sqlite')},
  stdio:'ignore'
});
let browser;
try{
  const url='http://localhost:'+port;
  let ready=false;
  for(let i=0;i<100;i++){
    try{ready=(await fetch(url+'/health')).ok;}catch{}
    if(ready)break;
    await new Promise(resolve=>setTimeout(resolve,100));
  }
  assert.ok(ready,'local server did not start');
  browser=await chromium.launch({executablePath:process.env.CHROME_PATH});
  const page=await browser.newPage({viewport:{width:1280,height:800}});
  let profile=null,logged=false;
  // Google is simulated here. Signature verification is covered by account.test.ts.
  await page.route('https://accounts.google.com/gsi/client',route=>route.fulfill({
    contentType:'application/javascript',
    body:`window.google={accounts:{id:{initialize(c){this.callback=c.callback},renderButton(el){const b=document.createElement('button');b.textContent='Google test';b.onclick=()=>this.callback({credential:'test'});el.append(b)},disableAutoSelect(){}}}};`
  }));
  await page.route('**/auth/{google,session,profile,account}',async route=>{
    const req=route.request(),path=new URL(req.url()).pathname;
    if(path==='/auth/google'){logged=true;return route.fulfill({json:{token:'a'.repeat(64),user:{name:'Test Driver'},profile}});}
    if(path==='/auth/session'){
      if(req.method()==='DELETE'){logged=false;return route.fulfill({json:{ok:true}});}
      return route.fulfill({status:logged?200:401,json:logged?{user:{name:'Test Driver'},profile}:{error:'unauthorized'}});
    }
    if(path==='/auth/account'){logged=false;profile=null;return route.fulfill({json:{ok:true}});}
    const body=req.postDataJSON();profile={settings:body.settings,revision:body.revision+1};
    return route.fulfill({json:{profile}});
  });
  const status=()=>page.locator('#account-status');
  const waitForText=text=>page.waitForFunction(value=>document.querySelector('#account-status').textContent.includes(value),text,{timeout:10000});
  await page.goto(url,{waitUntil:'domcontentloaded'});
  await page.locator('#account-open').click();
  await page.getByText('Google test').click();
  await waitForText('ログインしました');
  await page.locator('#account-close').click();
  await page.locator('#title-enter').click();await page.locator('#wizard-solo').click();
  await page.locator('.car-choice[data-car="1"]').click();await page.locator('#wizard-next').click();
  await page.locator('#steering-sensitivity').evaluate(el=>{el.value='110';el.dispatchEvent(new Event('input'));});
  await page.locator('#account-open').click();await page.locator('#account-save').click();
  await waitForText('保存しました');
  assert.equal(profile.settings.sensitivity,110);
  await page.locator('#account-close').click();
  await page.locator('#steering-sensitivity').evaluate(el=>{el.value='85';el.dispatchEvent(new Event('input'));});
  await page.locator('#account-open').click();await page.locator('#account-load').click();
  await waitForText('読み込みました');
  assert.equal(await page.locator('#steering-sensitivity').inputValue(),'110');
  await page.locator('#account-logout').click();await waitForText('ログアウトしました');
  assert.match(await status().textContent(),/ログアウト/);
  console.log('Account UI passed with simulated Google sign-in.');
}finally{
  await browser?.close();server.kill();
  await new Promise(resolve=>server.exitCode!==null||server.signalCode!==null?resolve():server.once('exit',resolve));
  await rm(directory,{recursive:true,force:true});
}
