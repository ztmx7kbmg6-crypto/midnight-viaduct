import {apiOrigin} from './account.js';
import {cars} from '../shared/physics.js';
import {carPrice,upgradeKinds,upgradeLabels,upgradePrice,MAX_UPGRADE,paintHex,raceReward,type Career,type CareerAction,type MyCar} from '../shared/career.js';

type Account={getToken:()=>string;getUser:()=>{name:string}|null};
type Friend={code:string;name:string;accepted:number;incoming:number;online:number;raceRoom?:string|null};
type Invite={id:string;name:string;room:string};
type Hooks={selectBuild:(build?:MyCar)=>void;refreshPreview:()=>void;joinRoom:(code:string,interrupt?:boolean)=>void;currentRoom:()=>string|undefined};
type Reply={admin?:boolean;career?:Career;friendCode?:string;friends?:Friend[];invites?:Invite[];run?:string;amount?:number;room?:string|null;error?:string};
const el=<T extends HTMLElement=HTMLElement>(id:string)=>document.getElementById(id) as T;
function node<K extends keyof HTMLElementTagNameMap>(tag:K,text=''){const n=document.createElement(tag);n.textContent=text;return n;}
function button(text:string,fn:()=>void,cls='secondary'){const b=node('button',text);b.type='button';b.className=cls;b.onclick=fn;return b;}

export function setupCareer(account:Account,hooks:Hooks){
  let admin=false;
  let state:Career|null=null,friendCode='',generation=0,run='',friends:Friend[]=[],invites:Invite[]=[],busy=false,socialBusy=false;
  const garage=el<HTMLDialogElement>('career-dialog'),social=el<HTMLDialogElement>('social-dialog'),inviteDialog=el<HTMLDialogElement>('invite-dialog');
  let editing:string|null=null,activeInvite:Invite|undefined;
  const seen=new Set<string>();
  let guestCredits=0;try{guestCredits=Number(localStorage.getItem('mv-guest-credits'))||0;}catch{}
  function guestAward(amount:number,race?:string){
    try{if(race&&localStorage.getItem('mv-last-guest-race')===race)return 0;
      guestCredits+=amount;localStorage.setItem('mv-guest-credits',String(guestCredits));
      if(race)localStorage.setItem('mv-last-guest-race',race);
    }catch{guestCredits+=0;}
    changed();return amount;
  }
  const notice=(message:string)=>{el('career-status').textContent=message;el('social-status').textContent=message;};
  async function api(path:string,body?:unknown):Promise<Reply>{
    const token=account.getToken();if(!token)throw new Error('Google ログインが必要です。');
    const response=await fetch(apiOrigin()+'/auth/career'+path,{method:body===undefined?'GET':'POST',
      headers:{Authorization:'Bearer '+token,...(body===undefined?{}:{'Content-Type':'application/json'})},
      body:body===undefined?undefined:JSON.stringify(body),cache:'no-store',credentials:'omit',signal:AbortSignal.timeout(6000)});
    const data=await response.json() as Reply;
    if(!response.ok){if(data.career)state=data.career;throw new Error(data.error==='revision_conflict'?'別の端末で更新されています。もう一度操作してください。':data.error==='invalid_action'?'残高、レベル、入力内容を確認してください。':'操作できませんでした。接続と入力を確認してください。');}
    return data;
  }
  function changed(){renderGarage();el('wallet-display').textContent=admin?'ADMIN · UNLIMITED':(state?.credits??guestCredits).toLocaleString('ja-JP')+' CR';el('career-balance').textContent=state?state.credits.toLocaleString('ja-JP')+' CR':'—';}
  async function refresh(){
    const g=generation;if(!account.getToken())return;
    try{const data=await api('');if(g!==generation)return;state=data.career??null;admin=data.admin===true;friendCode=data.friendCode??'';changed();hooks.selectBuild(state?.cars.find(c=>c.id===state?.selected));}
    catch(error){if(g===generation)notice(error instanceof Error?error.message:'ガレージに接続できません。');}
  }
  async function action(a:CareerAction){
    if(!state||busy)return false;
    busy=true;const g=generation;
    try{const data=await api('/action',{revision:state.revision,action:a});if(g!==generation)return false;
      if(data.career)state=data.career;if(data.admin!==undefined)admin=data.admin;changed();hooks.selectBuild(state?.cars.find(c=>c.id===state?.selected));notice('保存しました。');return true;
    }catch(error){notice(error instanceof Error?error.message:'保存できませんでした。');changed();return false;}finally{busy=false;}
  }
  function renderGarage(){
    const list=el('my-cars');list.replaceChildren();
    if(!state){list.append(node('p','ログインするとマイカーを作成できます。'));return;}
    for(const c of state.cars){
      const b=button(c.name+(state.selected===c.id?' ✓':''),()=>{void action({type:'select',id:c.id}).then(ok=>{if(ok){garage.close();hooks.refreshPreview();}});});
      const swatch=node('i');swatch.className='paint-swatch';swatch.style.background=c.paint;b.prepend(swatch);list.append(b,button('編集',()=>fillEditor(c.id)));
    }
    const select=el<HTMLSelectElement>('garage-base');
    if(!select.options.length)for(const [i,c] of cars.entries())select.add(new Option(c.name+' · '+carPrice(i).toLocaleString()+' CR',c.id));
    const current=state.cars.find(c=>c.id===editing);
    el('garage-editor-title').textContent=current?'マイカーを編集':'マイカーを作成';
    el<HTMLButtonElement>('garage-create').hidden=!!current;
    el<HTMLButtonElement>('garage-edit').hidden=!current;
    el('garage-upgrades').replaceChildren();
    if(current)for(const kind of upgradeKinds){
      const level=current.upgrades[kind]??0,price=upgradePrice(kind,level);
      const b=button(upgradeLabels[kind]+' Lv.'+level+(level<MAX_UPGRADE?' · '+price.toLocaleString()+' CR':' · MAX'),()=>{void action({type:'upgrade',id:current.id,kind}).then(()=>fillEditor(current.id));});
      b.disabled=level>=MAX_UPGRADE||(!admin&&state.credits<price);el('garage-upgrades').append(b);
    }
  }
  function fillEditor(id:string|null){
    editing=id;const c=state?.cars.find(x=>x.id===id);
    el<HTMLSelectElement>('garage-base').value=c?.base??cars[3].id;
    el<HTMLSelectElement>('garage-base').disabled=!!c;
    el<HTMLInputElement>('garage-name').value=c?.name??'';
    el<HTMLInputElement>('garage-paint').value=c?.paint??paintHex(cars[3].color);
    for(const k of ['body','wing','wheels','neon'] as const)el<HTMLSelectElement>('part-'+k).value=String(c?.parts?.[k]??0);
    renderGarage();
  }
  el('career-open').onclick=()=>{notice('');if(!account.getToken()){notice('アカウントから Google ログインしてください。');el('account-open').click();return;}fillEditor(state?.selected??null);garage.showModal();void refresh();};
  el('career-close').onclick=()=>garage.close();
  el('garage-new').onclick=()=>fillEditor(null);
  el('garage-base').onchange=()=>{if(!editing){const c=cars.find(c=>c.id===el<HTMLSelectElement>('garage-base').value);if(c)el<HTMLInputElement>('garage-paint').value=paintHex(c.color);}};
  const editor=()=>({name:el<HTMLInputElement>('garage-name').value.trim(),paint:el<HTMLInputElement>('garage-paint').value,parts:{body:Number(el<HTMLSelectElement>('part-body').value),wing:Number(el<HTMLSelectElement>('part-wing').value),wheels:Number(el<HTMLSelectElement>('part-wheels').value),neon:Number(el<HTMLSelectElement>('part-neon').value)}});
  el('garage-create').onclick=()=>{void action({type:'create',base:el<HTMLSelectElement>('garage-base').value,...editor()}).then(ok=>{if(ok)fillEditor(state?.selected??null);});};
  el('garage-edit').onclick=()=>{if(editing)void action({type:'edit',id:editing,...editor()}).then(()=>hooks.refreshPreview());};
  el('garage-select-edit').onclick=()=>{const selected=state?.selected??state?.cars[0]?.id;if(selected)fillEditor(selected);};
  function renderSocial(){
    el('friend-code').textContent=friendCode||'—';
    const list=el('friend-list');list.replaceChildren();
    if(!friends.length)list.append(node('p','フレンドはまだいません。'));
    for(const f of friends){
      const row=node('div');row.className='friend-row';row.append(node('span',f.name+' · '+f.code+' · '+(f.online?'オンライン':'オフライン')));
      if(!f.accepted&&f.incoming)row.append(button('承認',()=>friendAction(f.code,'accept')));
      if(f.accepted&&f.online&&f.raceRoom)row.append(button('割り込む',()=>{if(!window.confirm(f.name+' のレースに挑戦者として参加しますか？'))return;social.close();hooks.joinRoom(f.raceRoom!,true);}));
      if(f.accepted&&f.online&&hooks.currentRoom())row.append(button('招待',()=>{if(!window.confirm(f.name+' に招待を送りますか？'))return;void api('/invite',{code:f.code,room:hooks.currentRoom()}).then(()=>notice('招待を送信しました。')).catch(e=>notice(e.message));}));
      row.append(button(f.accepted?'解除':'取消',()=>friendAction(f.code,'remove')));list.append(row);
    }
    const incoming=el('social-invites');incoming.replaceChildren();
    for(const inv of invites)incoming.append(button(inv.name+' の招待を確認',()=>showInvite(inv)));
  }
  function friendAction(code:string,action:'request'|'accept'|'remove'){
    void api('/friend',{code,action}).then(()=>{notice('更新しました。');void poll();}).catch(e=>notice(e.message));
  }
  async function poll(){
    if(!account.getToken()||socialBusy||document.hidden)return;
    socialBusy=true;const g=generation;
    try{const data=await api('/social');if(g!==generation)return;friends=data.friends??[];invites=data.invites??[];renderSocial();
      const next=invites.find(i=>!seen.has(i.id));if(next&&!inviteDialog.open&&!document.body.classList.contains('driving'))showInvite(next);
    }catch{/* Presence will be refreshed on the next poll. */}finally{socialBusy=false;}
  }
  function showInvite(inv:Invite){
    if(inviteDialog.open)return;activeInvite=inv;seen.add(inv.id);
    el('invite-text').textContent=inv.name+' からルーム '+inv.room+' への招待が届きました。';
    inviteDialog.showModal();
  }
  function respond(accept:boolean){
    if(!activeInvite)return;const inv=activeInvite;
    void api('/respond',{id:inv.id,accept}).then(data=>{inviteDialog.close();if(social.open)social.close();activeInvite=undefined;if(data.room)hooks.joinRoom(data.room);void poll();})
      .catch(e=>{inviteDialog.close();activeInvite=undefined;notice(e.message);void poll();});
  }
  el('invite-accept').onclick=()=>respond(true);el('invite-reject').onclick=()=>respond(false);
  inviteDialog.addEventListener('cancel',e=>{e.preventDefault();respond(false);});
  el('social-open').onclick=()=>{notice('');if(!account.getToken()){el('account-open').click();return;}social.showModal();void poll();};
  el('room-social-open').onclick=()=>{notice('');if(!account.getToken()){el('account-open').click();return;}social.showModal();void poll();};
  el('social-close').onclick=()=>social.close();
  el('friend-add').onclick=()=>{const code=el<HTMLInputElement>('friend-input').value.trim();if(!/^\d{6}$/.test(code)){notice('数字6桁を入力してください。');return;}friendAction(code,'request');};
  function identityChanged(){
    generation++;admin=false;state=null;friendCode='';friends=[];invites=[];seen.clear();run='';changed();renderSocial();
    if(garage.open)garage.close();if(social.open)social.close();if(inviteDialog.open)inviteDialog.close();
    if(account.getToken()){void refresh();void poll();}
  }
  window.addEventListener('mv-account-changed',identityChanged);identityChanged();
  window.setInterval(()=>void poll(),6000);
  return {
    get state(){return state;},
    async useBase(){if(state?.selected)await action({type:'select',id:null});},
    async startSolo(track:string,car:string,difficulty=1){run='';if(!account.getToken())return;try{run=(await api('/run',{track,car,difficulty})).run??'';}catch{notice('賞金記録を開始できませんでした。');}},
    async finishSolo(place:number,difficulty=1){
      if(!account.getToken())return guestAward(raceReward(place,false,true,difficulty));
      const ticket=run;run='';if(!ticket)return null;
      try{const data=await api('/finish',{run:ticket,place});if(data.career)state=data.career;changed();return data.amount??0;}
      catch{notice('賞金を保存できませんでした。');return null;}
    },
    async finishOnline(race:string|undefined,place:number){
      if(!race)return null;
      if(!account.getToken())return guestAward(raceReward(place,true),race);
      for(let attempt=0;attempt<5;attempt++){
        try{const data=await api('/reward?race='+encodeURIComponent(race));if(data.amount){if(data.career)state=data.career;changed();return data.amount;}}catch{}
        await new Promise(resolve=>setTimeout(resolve,1000));
      }
      return null;
    },
    refresh:()=>void refresh()
  };
}
