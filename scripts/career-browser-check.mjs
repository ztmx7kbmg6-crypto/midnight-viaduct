import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {createHash} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {mkdtemp,rm} from 'node:fs/promises';
import {createServer} from 'node:net';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {chromium} from 'playwright';

const dir=await mkdtemp(join(tmpdir(),'mv-career-'));
const listener=createServer();await new Promise(r=>listener.listen(0,'127.0.0.1',r));
const port=listener.address().port;await new Promise(r=>listener.close(r));
const file=join(dir,'accounts.sqlite'),url='http://localhost:'+port;
const server=spawn(process.execPath,['dist/server/server/index.js'],{env:{...process.env,NODE_ENV:'production',PORT:String(port),GOOGLE_CLIENT_ID:'test.apps.googleusercontent.com',MV_ACCOUNT_DB:file},stdio:'ignore'});
let browser;
try{
  for(let i=0;i<100;i++){try{if((await fetch(url+'/health')).ok)break;}catch{}await new Promise(r=>setTimeout(r,100));}
  await fetch(url+'/auth/session',{headers:{Origin:url}});
  const db=new DatabaseSync(file);
  const tokens=['a'.repeat(64),'b'.repeat(64)];
  for(const [i,token] of tokens.entries()){
    const sub='browser-'+i;
    db.prepare('INSERT INTO mv_auth_users(sub,name) VALUES(?,?)').run(sub,'Driver '+i);
    db.prepare('INSERT INTO mv_auth_sessions(hash,sub,expires) VALUES(?,?,?)').run(createHash('sha256').update(token).digest('hex'),sub,Date.now()+3600000);
  }
  db.close();
  browser=await chromium.launch({executablePath:process.env.CHROME_PATH||'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',args:['--use-angle=swiftshader','--enable-unsafe-swiftshader']});
  const pages=[];
  for(const token of tokens){
    const context=await browser.newContext({viewport:{width:1280,height:720}});
    await context.addInitScript(t=>{
      localStorage.setItem('mv-account-session',t);localStorage.setItem('mv-quality','minimum');
      window.__mvProbe={id:'',phase:'',state:null,error:''};
      const W=window.Worker;window.Worker=new Proxy(W,{construct(target,args){
        const worker=Reflect.construct(target,args);
        worker.addEventListener('message',e=>{
          const m=e.data?.message??e.data;
          if(m.type==='hello')window.__mvProbe.id=m.id;
          if(m?.room){if(window.__mvProbe.phase!==m.room.phase)console.log('MVPROBE',m.room.phase,m.room.players.length);window.__mvProbe.phase=m.room.phase;window.__mvProbe.state=m.room.players.find(p=>p.id===window.__mvProbe.id)?.state;}
          if(m.type==='error')window.__mvProbe.error=m.message;
          if(m.type==='state'&&m.state)window.__mvProbe.predicted=m.state;
        });return worker;
      }});
    },token);
    const page=await context.newPage();page.on('console',m=>{if(m.text().includes('MVPROBE')||m.type()==='error')console.log('BROWSER',m.text());});page.on('pageerror',e=>console.error('PAGE ERROR',e.message));
    await page.goto(url,{waitUntil:'domcontentloaded'});
    await page.waitForFunction(()=>document.querySelector('#account-open').textContent.includes('Driver'));
    pages.push(page);
  }
  const [a,b]=pages;
  async function toTime(page,online){
    await page.locator('#title-enter').click();
    await page.locator(online?'#wizard-online':'#wizard-solo').click();
    await page.locator('#wizard-next').click();
    await page.locator('#control-default').click();
    await page.locator('#wizard-next').click();
    await page.locator('#wizard-routes .route').first().click();
    await page.locator('#wizard-next').click();
    await page.locator('#wizard-next').click();
  }
  console.log('Accounts ready');
  await a.locator('#career-open').click();
  await a.locator('#garage-new').click();
  await a.locator('#garage-name').fill('Night Test');
  await a.locator('#garage-paint').fill('#33aaff');
  await a.locator('#garage-create').click();
  await a.waitForFunction(()=>document.querySelector('#garage-editor-title').textContent.includes('編集'));
  await a.locator('#garage-upgrades button').first().click();
  await a.waitForFunction(()=>document.querySelector('#garage-upgrades button').textContent.includes('Lv.1'));
  await a.locator('#career-close').click();
  console.log('Garage ready');
  await a.locator('#title-enter').click();await a.locator('#wizard-solo').click();
  await a.locator('#wizard-next').click();await a.locator('#test-drive').click();
  await a.locator('#test-tune').waitFor({state:'visible',timeout:45000});
  console.log('Test drive ready');
  await a.locator('#test-plus').click();assert.equal(await a.locator('#test-value').textContent(),'105%');
  await a.locator('#test-save').click();
  await a.waitForFunction(()=>document.querySelector('#test-status').textContent.includes('保存しました'));
  await a.locator('#test-exit').click();
  await a.locator('#control-default').click();await a.locator('#control-saved').click();
  assert.equal(await a.locator('#steering-sensitivity').inputValue(),'105%'.replace('%',''));
  await a.locator('#wizard-back').click();await a.locator('#wizard-back').click();await a.locator('#wizard-back').click();
  console.log('Settings saved');
  const social=async p=>{await p.locator('#social-open').click();await p.waitForFunction(()=>/^\d{6}$/.test(document.querySelector('#friend-code').textContent));return await p.locator('#friend-code').textContent();};
  const codeA=await social(a),codeB=await social(b);
  await a.locator('#friend-input').fill(codeB);await a.locator('#friend-add').click();
  await b.waitForFunction(()=>document.querySelector('#friend-list').textContent.includes('Driver 0'),null,{timeout:15000});
  await b.locator('#friend-list button').filter({hasText:'承認'}).click();
  await a.waitForFunction(()=>document.querySelector('#friend-list').textContent.includes('Driver 1'),null,{timeout:15000});
  await a.locator('#social-close').click();await b.locator('#social-close').click();
  await toTime(a,true);
  await a.locator('#create').click();
  await a.waitForFunction(()=>/^\d{6}$/.test(document.querySelector('#room-code').textContent),null,{timeout:15000});
  a.on('dialog',dialog=>dialog.accept());
  await a.locator('#room-social-open').click();
  await a.locator('#friend-list button').filter({hasText:'招待'}).click();
  await b.locator('#invite-dialog').waitFor({state:'visible',timeout:18000});
  await b.locator('#invite-accept').click();
  await b.waitForFunction(()=>document.querySelector('#lobby-room').hidden===false,null,{timeout:15000});
  assert.equal(await a.locator('#room-code').textContent(),await b.locator('#room-code').textContent());
  assert.match(codeA,/^\d{6}$/);
  await a.locator('#social-close').click();
  await a.waitForFunction(()=>document.querySelector('#players').textContent.includes('Night Test'));
  await a.locator('#start-room').click();
  await Promise.all([a,b].map(page=>page.waitForFunction(()=>document.body.classList.contains('driving'),null,{timeout:45000})));
  await a.bringToFront();
  try{await a.waitForFunction(()=>window.__mvProbe.phase==='race',null,{timeout:30000});}
  catch(e){for(const p of [a,b])console.error('PHASE DIAGNOSTIC',await p.evaluate(()=>({probe:window.__mvProbe,body:document.body.className,count:document.querySelector('#count').textContent,roomError:document.querySelector('#room-error').textContent,visible:document.visibilityState,dialogs:[...document.querySelectorAll('dialog[open]')].map(d=>d.id)})));throw e;}
  await a.keyboard.down('ArrowUp');
  try{await a.waitForFunction(()=>Number(document.querySelector('#speed').textContent)>15,null,{timeout:30000});}
  catch(e){console.error('DRIVE DIAGNOSTIC',await a.evaluate(()=>({probe:window.__mvProbe,speed:document.querySelector('#speed').textContent,count:document.querySelector('#count').textContent,roomError:document.querySelector('#room-error').textContent,visible:document.visibilityState,dialogs:[...document.querySelectorAll('dialog[open]')].map(d=>d.id)})));throw e;}
  await a.keyboard.up('ArrowUp');
  console.log('Career, upgrades, settings, friendship, invitation and online driving passed.');
}finally{
  await browser?.close();server.kill();
  await new Promise(r=>server.exitCode!==null||server.signalCode!==null?r():server.once('exit',r));
  await rm(dir,{recursive:true,force:true});
}
