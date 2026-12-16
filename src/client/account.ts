import {validateAccountSettings,type AccountSettings,type AccountProfile,type AccountUser} from '../shared/account.js';

type GoogleIdentity={accounts:{id:{
  initialize(config:{client_id:string;nonce:string;callback:(result:{credential?:string})=>void}):void;
  renderButton(parent:HTMLElement,options:{theme:string;size:string;shape:string;text:string}):void;
  disableAutoSelect():void;
}}};
type ApiResult={clientId?:string|null;nonce?:string;token?:string;user?:AccountUser;profile?:AccountProfile|null;error?:string};
const storageKey='mv-account-session';
function googleIdentity(){return (window as unknown as {google?:GoogleIdentity}).google?.accounts.id;}
let googleLoad:Promise<GoogleIdentity['accounts']['id']>|undefined;
function loadGoogle(){
  const existing=googleIdentity();if(existing)return Promise.resolve(existing);
  googleLoad??=new Promise<GoogleIdentity['accounts']['id']>((resolve,reject)=>{
    const script=document.createElement('script');
    script.src='https://accounts.google.com/gsi/client';script.async=true;
    script.onload=()=>{const api=googleIdentity();if(api)resolve(api);else{script.remove();reject(new Error('Google ログインを読み込めませんでした。'));}};
    script.onerror=()=>{script.remove();reject(new Error('Google ログインを読み込めませんでした。'));};
    document.head.append(script);
  }).catch(error=>{googleLoad=undefined;throw error;});
  return googleLoad;
}
export function apiOrigin(){
  const endpoint=import.meta.env.VITE_RACE_SERVER_URL;
  if(!endpoint)return location.origin;
  const url=new URL(endpoint,location.href);
  url.protocol=url.protocol==='wss:'?'https:':url.protocol==='ws:'?'http:':url.protocol;
  return url.origin;
}
function readToken(){try{return localStorage.getItem(storageKey)??'';}catch{return '';}}
function storeToken(token:string){try{if(token)localStorage.setItem(storageKey,token);else localStorage.removeItem(storageKey);}catch{/* Session remains in memory. */}}
function validProfile(profile:AccountProfile|null|undefined):AccountProfile|null{
  if(!profile||!Number.isSafeInteger(profile.revision)||profile.revision<1)return null;
  const settings=validateAccountSettings(profile.settings);
  return settings?{settings,revision:profile.revision}:null;
}

export function setupAccount(getSettings:()=>AccountSettings,applySettings:(settings:AccountSettings)=>void){
  const el=(id:string)=>document.getElementById(id)!;
  const dialog=el('account-dialog') as HTMLDialogElement,status=el('account-status'),button=el('google-button');
  const actions=el('account-actions'),open=el('account-open');
  let token=readToken(),user:AccountUser|null=null,profile:AccountProfile|null=null,busy=false;
  let challengeTimer:number|undefined,challengeGeneration=0;
  const say=(message:string)=>{status.textContent=message;};
  let displayedIdentity='';
  function display(){
    const identity=token+'|'+(user?.name??'');if(identity!==displayedIdentity){displayedIdentity=identity;window.dispatchEvent(new Event('mv-account-changed'));}
    el('account-menu-detail').textContent=user?user.name:'Google ログイン・設定の保存';
    actions.hidden=!user;button.hidden=!!user;
    (el('account-load') as HTMLButtonElement).disabled=busy||!profile;
    for(const id of ['account-save','account-logout','account-delete'])(el(id) as HTMLButtonElement).disabled=busy;
  }
  function setBusy(value:boolean){busy=value;display();}
  async function request(path:string,method='GET',body?:unknown,auth=false):Promise<{status:number;data:ApiResult}>{
    const headers:Record<string,string>={};
    if(body!==undefined)headers['Content-Type']='application/json';
    if(auth&&token)headers.Authorization='Bearer '+token;
    const result=await fetch(apiOrigin()+path,{method,headers,body:body===undefined?undefined:JSON.stringify(body),credentials:'omit',cache:'no-store',signal:AbortSignal.timeout(15000)});
    const data=await result.json() as ApiResult;
    return {status:result.status,data};
  }
  function clearSession(){token='';user=null;profile=null;storeToken('');}
  async function restore(){
    if(!token)return;
    const result=await request('/auth/session','GET',undefined,true);
    if(result.status===401){clearSession();return;}
    if(result.status!==200||!result.data.user)throw new Error('アカウントに接続できませんでした。');
    user=result.data.user;profile=validProfile(result.data.profile);
  }
  function stopChallenge(){challengeGeneration++;window.clearTimeout(challengeTimer);button.replaceChildren();}
  async function prepareGoogle(){
    stopChallenge();const generation=challengeGeneration;
    const config=await request('/auth/config');
    if(!config.data.clientId){say('Google ログインは管理者の設定後に利用できます。');return;}
    const [api,challenge]=await Promise.all([loadGoogle(),request('/auth/challenge','POST',{})]);
    if(generation!==challengeGeneration||!dialog.open||user)return;
    if(challenge.status!==200||!challenge.data.nonce)throw new Error('ログインを準備できませんでした。');
    const nonce=challenge.data.nonce;
    api.initialize({client_id:config.data.clientId,nonce,callback:result=>{
      if(!result.credential||busy)return;
      setBusy(true);say('Google アカウントを確認しています。');
      void request('/auth/google','POST',{credential:result.credential,nonce}).then(response=>{
        if(response.status!==200||!response.data.token||!response.data.user)throw new Error('ログインを確認できませんでした。もう一度お試しください。');
        token=response.data.token;storeToken(token);user=response.data.user;profile=validProfile(response.data.profile);
        stopChallenge();say(user.name+' でログインしました。保存設定は手動で読み込めます。');
      }).catch(error=>{say(error instanceof Error?error.message:'ログインに失敗しました。');if(dialog.open)void prepareGoogle().catch(()=>say('ログインの準備に失敗しました。'));})
        .finally(()=>setBusy(false));
    }});
    api.renderButton(button,{theme:'outline',size:'large',shape:'rectangular',text:'signin_with'});
    say('Google アカウントでログインできます。');
    challengeTimer=window.setTimeout(()=>{if(dialog.open&&!user&&!busy)void prepareGoogle().catch(()=>say('ログインの準備に失敗しました。'));},240000);
  }
  open.onclick=()=>{
    if(dialog.open)return;
    dialog.showModal();say('接続を確認しています。');
    void (async()=>{try{await restore();display();if(user)say(user.name+' でログイン中です。');else await prepareGoogle();}
      catch{say('アカウントに接続できませんでした。閉じてから再度お試しください。');}})();
  };
  el('account-close').onclick=()=>dialog.close();
  dialog.addEventListener('close',stopChallenge);
  el('account-save').onclick=()=>{
    if(!user||busy)return;
    setBusy(true);say('保存しています。');
    const settings={...getSettings(),garage:profile?.settings.garage??{}};
    void request('/auth/profile','PUT',{settings,revision:profile?.revision??0},true).then(result=>{
      if(result.status===409){profile=validProfile(result.data.profile);say('別の端末で更新されています。保存内容を確認してから再度操作してください。');return;}
      if(result.status===401){clearSession();say('ログイン期限が切れました。閉じてから再ログインしてください。');return;}
      if(result.status!==200||!result.data.profile)throw new Error();
      profile=validProfile(result.data.profile);say('設定を保存しました。');
    }).catch(()=>say('保存できませんでした。通信状態を確認してください。')).finally(()=>setBusy(false));
  };
  el('account-load').onclick=()=>{
    if(!user||busy)return;
    setBusy(true);say('保存内容を取得しています。');
    void (async()=>{try{
      await restore();const settings=profile?.settings;
      if(!user||!settings){say('保存された設定がありません。再ログインが必要な場合があります。');return;}
      applySettings(settings);say('保存した設定をこの端末に読み込みました。');
    }catch{say('読み込めませんでした。通信状態を確認してください。');}finally{setBusy(false);}})();
  };
  el('account-logout').onclick=()=>{
    if(busy)return;
    setBusy(true);
    void (async()=>{let revoked=false;try{const result=await request('/auth/session','DELETE',undefined,true);revoked=result.status===200||result.status===401;}catch{}
      clearSession();googleIdentity()?.disableAutoSelect();display();
      if(dialog.open)await prepareGoogle().catch(()=>{});
      say(revoked?'ログアウトしました。':'この端末からログアウトしました。サーバーのセッションは期限まで残る可能性があります。');
      setBusy(false);
    })();
  };
  el('account-delete').onclick=()=>{
    if(!user||busy||!window.confirm('アカウントと保存設定を完全に削除します。元に戻せません。削除しますか？'))return;
    setBusy(true);say('削除しています。');
    void request('/auth/account','DELETE',undefined,true).then(async result=>{
      if(result.status===401){clearSession();say('ログイン期限が切れました。再ログインしてから削除してください。');return;}
      if(result.status!==200)throw new Error();
      clearSession();googleIdentity()?.disableAutoSelect();
      if(dialog.open)await prepareGoogle().catch(()=>{});
      say('アカウントと保存データを削除しました。');
    }).catch(()=>say('削除できませんでした。通信状態を確認してください。')).finally(()=>setBusy(false));
  };
  display();
  if(token)void restore().then(display).catch(()=>{});
  return {
    getToken:()=>user?token:'',
    getUser:()=>user,
    getProfile:()=>profile,
    async saveSettings(){
      if(!user)throw new Error('ログインしてください。');
      const settings={...getSettings(),garage:profile?.settings.garage??{}};
      const result=await request('/auth/profile','PUT',{settings,revision:profile?.revision??0},true);
      if(result.status===409){profile=validProfile(result.data.profile);throw new Error('別の端末で更新されています。再度保存してください。');}
      if(result.status!==200||!result.data.profile)throw new Error('設定を保存できませんでした。');
      profile=validProfile(result.data.profile);
    }
  };
}
