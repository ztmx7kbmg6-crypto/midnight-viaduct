import assert from 'node:assert/strict';
import {chromium} from 'playwright';

const baseUrl=process.env.TEST_URL??'https://ztmx7kbmg6-crypto.github.io/midnight-viaduct/';
const endpoint=baseUrl.includes('?')?`${baseUrl}&quality=minimum`:`${baseUrl}?quality=minimum`;
const browser=await chromium.launch({executablePath:process.env.CHROME_PATH,args:['--enable-unsafe-swiftshader']});
const pages=[];
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));

async function createPage(name){
  const page=await browser.newPage({viewport:{width:1280,height:800}});pages.push(page);
  await page.addInitScript(()=>{
    window.__wall={id:'',states:[],rooms:[],mark:0,lastRoom:null};
    const NativeWorker=window.Worker;
    window.Worker=new Proxy(NativeWorker,{construct(target,args){
      const worker=Reflect.construct(target,args),url=String(args[0]);
      if(url.includes('network.worker'))worker.addEventListener('message',event=>{
        const packet=event.data?.message;
        if(!packet)return;
        if(packet.type==='hello')window.__wall.id=packet.id;
        if(packet.room){
          const driver=packet.room.players?.find(player=>player.id===window.__wall.id);
          if(driver){
            const elapsed=packet.room.tick-packet.room.start;
            const snapshot={at:performance.now(),phase:packet.room.phase,tick:packet.room.tick,elapsed,ack:driver.ack,s:driver.state.s,speed:driver.state.speed,offset:driver.state.offset,steer:driver.state.steer};
            window.__wall.lastRoom=snapshot;window.__wall.rooms.push(snapshot);
            if(window.__wall.rooms.length>1000)window.__wall.rooms.shift();
          }
        }
      });
      if(url.includes('physics.worker'))worker.addEventListener('message',event=>{
        const message=event.data;if(message?.type!=='state'||!message.state)return;
        const room=window.__wall.lastRoom;
        window.__wall.states.push({at:performance.now(),seq:message.seq,tick:message.tick,ack:room?.ack??0,s:message.state.s,speed:message.state.speed,offset:message.state.offset,steer:message.state.steer});
        if(window.__wall.states.length>1500)window.__wall.states.shift();
      });
      return worker;
    }});
  });
  page.setDefaultTimeout(15000);
  const errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  page.on('console',message=>{if(message.type()==='error')errors.push(message.text());});
  page.on('response',response=>{if(response.status()>=400)errors.push(`${response.status()} ${response.url()}`);});
  await page.goto(endpoint,{waitUntil:'domcontentloaded',timeout:45000});
  await page.locator('#online-tab').click();
  await page.locator('[data-car="5"]').click();
  await page.locator('.route[data-id="b"]').click();
  await page.locator('#setup-launch').click();
  await page.locator('#quality').selectOption('minimum');
  await page.locator('#driver').fill(name);
  return {page,errors};
}

try{
  const host=await createPage('Forward probe host');
  await host.page.locator('#create').click();
  await host.page.waitForFunction(()=>document.getElementById('room-code')?.textContent?.length===6);
  const code=await host.page.locator('#room-code').innerText();
  const guest=await createPage('Forward probe guest');
  await guest.page.locator('#code').fill(code);
  await guest.page.locator('#join').click();
  await Promise.all([host,guest].map(client=>client.page.waitForFunction(()=>document.querySelectorAll('#players li').length===2)));
  await host.page.locator('#start-room').click();
  await Promise.all([host,guest].map(client=>client.page.waitForFunction(()=>document.body.classList.contains('driving'))));
  await host.page.waitForFunction(()=>window.__wall?.rooms.some(room=>room.phase==='race'&&room.elapsed>30));
  await pause(500);
  await host.page.evaluate(()=>{window.__wall.mark=performance.now();window.__wall.states=[];window.__wall.rooms=[];});
  await host.page.keyboard.down('ArrowUp');
  await pause(8000);
  await host.page.keyboard.up('ArrowUp');
  await pause(1200);

  const result=await host.page.evaluate(()=>{
    const states=window.__wall.states.filter(sample=>sample.at>=window.__wall.mark);
    const rooms=window.__wall.rooms.filter(sample=>sample.at>=window.__wall.mark&&sample.phase==='race');
    let maxBackward=0,maxInputAckLag=0;
    for(let i=1;i<states.length;i++)maxBackward=Math.max(maxBackward,states[i-1].s-states[i].s);
    for(const sample of states)maxInputAckLag=Math.max(maxInputAckLag,sample.seq-sample.ack);
    return {states:states.length,roomSnapshots:rooms.length,progressM:states.length?states.at(-1).s-states[0].s:0,
      maxBackwardM:+maxBackward.toFixed(3),maxInputAckLagTicks:maxInputAckLag,peakSpeedKmh:Math.round(Math.max(0,...states.map(s=>s.speed))*3.6),
      start:states[0]??null,end:states.at(-1)??null,lastRoom:rooms.at(-1)??null};
  });
  const allErrors=[...host.errors,...guest.errors];
  const errors=allErrors.filter(error=>!error.includes('/rtc/ice-servers')&&!error.includes('Failed to load resource: the server responded with a status of 503'));
  console.log(JSON.stringify({probe:{track:'b',durationMs:8000,...result},browserErrors:allErrors}));
  assert.ok(result.states>=80,'the Physics Worker must keep publishing local state during the run: '+JSON.stringify(result));
  assert.ok(result.progressM>45,'the car must make sustained forward progress online: '+JSON.stringify(result));
  assert.ok(result.maxBackwardM<0.75,'online reconciliation must not push the car backwards by a visible amount: '+JSON.stringify(result));
  assert.ok(result.maxInputAckLagTicks<18,'server acknowledgement must keep up with sampled local controls: '+JSON.stringify(result));
  assert.ok(result.peakSpeedKmh>60,'the held accelerator must reach driving speed online: '+JSON.stringify(result));
  assert.deepEqual(errors,[],'public game should have no fatal browser errors: '+JSON.stringify({result,errors}));
  console.log(JSON.stringify({ok:true,track:'b',durationMs:8000,...result,ignoredOptionalErrors:allErrors.length-errors.length,errors}));
}finally{
  for(const page of pages)await page.close();
  await browser.close();
}
