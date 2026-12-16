import {setupWizard} from './wizard.js';
import {effectiveCar,selectedBuild} from '../shared/career.js';
import {setupCareer} from './player-career.js';
import './style.css';
import './menu.css';
import {traffic} from '../shared/traffic.js';
import type { GameRender } from './render.js';
import { DrivingAudio } from './audio.js';
import { angleDifference, routes, tracks, type Track } from '../shared/tracks.js';
import { STEP, cars, clamp, finishDistance, neutral, spawn, steeringInput, stepButtonSteering, type Driver, type Input, type RoomState, type Reactions, type State } from '../shared/physics.js';
import { ARM_TIMEOUT_MS, PREPARE_TIMEOUT_MS, SOLO_START_LEAD_MS, SYNC_TIMEOUT_MS, countdownLabel, epochToPerformanceStart, scheduleRaceStartAt } from '../shared/race-clock.js';
import {decodePeerPose,decodeRttProbe,encodePeerPose,encodeRttProbe,PEER_POSE_SEND_INTERVAL_MS,peerRetryDelayMs,PeerPoseBuffer,REMOTE_PREDICTION_LIMIT_SECONDS,RemoteRenderContinuity,RemoteSnapshotBuffer,RttWindow,shouldUsePeerPose} from './netcode.js';
import {stepRemoteMotion} from './remote-motion.js';
import {setupAccount} from './account.js';
import type {AccountSettings} from '../shared/account.js';

type RemoteRenderDiagnostic={frames:number;activeFrames:number;stalledFrames:number;nearZeroMovementFrames:number;nearZeroWhileLatestAdvancing:number;nearZeroRun:number;nearZeroRunMax:number;transitionFrames:number;transitionNearZeroFrames:number;impactFrames:number;stalledWithImpact:number;reverseFrames:number;forwardMeters:number;sourceTravelMeters:number;sourceStationaryPackets:number;sourceSpeedTotal:number;sourceSpeedSamples:number;lastSourceS:number|null;lastSourceOffset:number|null;lastLatestPeerS:number|null;lastLatestPeerOffset:number|null;lastRawPeerS:number|null;lastRawPeerOffset:number|null;lastSampleTargetTick:number|null;maxGapMs:number;peerFrames:number;websocketFrames:number;lastAt:number;lastS:number;lastOffset:number;gaps:number[];sourceStepMeters:number[];sourceTickDeltas:number[];peerLagMeters:number[];peerStepMeters:number[];rawPeerStepMeters:number[];sampleTargetDeltas:number[];sampleGapTicks:number[];sampleInterpolationFractions:number[];sampleModes:Record<string,number>;sampleFreezeTrace:Array<Record<string,number|string>>;websocketBufferTicks:number[];peerBufferTicks:number[];peerFallbacks:Record<string,number>;posePackets:number;duplicatePoseTicks:number;outOfOrderPoseTicks:number;newestPoseTick:number|null;poseAges:number[]};
declare global {interface Window {__raceNetDiagnostics?:Record<string,RemoteRenderDiagnostic>}}
const netDebug=new URLSearchParams(location.search).get('netdebug')==='1';
function remoteRenderDiagnostic(id:string,stateS=0){
  const diagnostics=window.__raceNetDiagnostics??(window.__raceNetDiagnostics={});
  return diagnostics[id]??(diagnostics[id]={frames:0,activeFrames:0,stalledFrames:0,nearZeroMovementFrames:0,nearZeroWhileLatestAdvancing:0,nearZeroRun:0,nearZeroRunMax:0,transitionFrames:0,transitionNearZeroFrames:0,impactFrames:0,stalledWithImpact:0,reverseFrames:0,forwardMeters:0,sourceTravelMeters:0,sourceStationaryPackets:0,sourceSpeedTotal:0,sourceSpeedSamples:0,lastSourceS:null,lastSourceOffset:null,lastLatestPeerS:null,lastLatestPeerOffset:null,lastRawPeerS:null,lastRawPeerOffset:null,lastSampleTargetTick:null,maxGapMs:0,peerFrames:0,websocketFrames:0,lastAt:0,lastS:stateS,lastOffset:0,gaps:[],sourceStepMeters:[],sourceTickDeltas:[],peerLagMeters:[],peerStepMeters:[],rawPeerStepMeters:[],sampleTargetDeltas:[],sampleGapTicks:[],sampleInterpolationFractions:[],sampleModes:{},sampleFreezeTrace:[],websocketBufferTicks:[],peerBufferTicks:[],peerFallbacks:{},posePackets:0,duplicatePoseTicks:0,outOfOrderPoseTicks:0,newestPoseTick:null,poseAges:[]});
}
function recordPeerFallback(id:string,reason:string){if(netDebug){const sample=remoteRenderDiagnostic(id);sample.peerFallbacks[reason]=(sample.peerFallbacks[reason]??0)+1;}}
function recordPeerPacket(id:string,tick:number,state:State){if(netDebug){const sample=remoteRenderDiagnostic(id);sample.posePackets++;if(sample.newestPoseTick!==null){if(tick===sample.newestPoseTick)sample.duplicatePoseTicks++;else if(tick<sample.newestPoseTick)sample.outOfOrderPoseTicks++;}if(sample.newestPoseTick===null||tick>sample.newestPoseTick){if(sample.newestPoseTick!==null){sample.sourceTickDeltas.push(tick-sample.newestPoseTick);if(sample.sourceTickDeltas.length>600)sample.sourceTickDeltas.shift();}if(sample.lastSourceS!==null){const delta=state.s-sample.lastSourceS,lateralDelta=state.offset-(sample.lastSourceOffset??state.offset),distance=Math.hypot(delta,lateralDelta);sample.sourceStepMeters.push(distance);if(sample.sourceStepMeters.length>600)sample.sourceStepMeters.shift();if(delta>0)sample.sourceTravelMeters+=delta;else if(state.speed>8&&distance<.01)sample.sourceStationaryPackets++;}sample.newestPoseTick=tick;sample.lastSourceS=state.s;sample.lastSourceOffset=state.offset;sample.sourceSpeedTotal+=state.speed;sample.sourceSpeedSamples++;}}}

function el<T extends HTMLElement=HTMLElement>(id:string):T {return document.getElementById(id) as T;}
document.body.append(el('notice'));
let renderer:GameRender|null=null, rendererLoad:Promise<GameRender|null>|undefined;
let garagePreview:import('./garage-preview.js').GaragePreview|null=null;
let garagePreviewModule:Promise<typeof import('./garage-preview.js')>|undefined;
let garagePreviewRequest=0;
let garagePreviewEnabled=false;
function previewCar(index:number){
  if(!garagePreviewEnabled)return;
  const request=++garagePreviewRequest;
  if(garagePreview){void garagePreview.select(index,selectedBuild(career?.state));return;}
  garagePreviewModule??=import('./garage-preview.js');
  void garagePreviewModule.then(({GaragePreview})=>{
    if(request!==garagePreviewRequest||garagePreview)return;
    garagePreview=new GaragePreview(el<HTMLCanvasElement>('car-preview'),compactVehicleQuality());
    void garagePreview.select(index,selectedBuild(career?.state));
  }).catch(error=>console.error('3D garage preview unavailable',error));
}
function compactVehicleQuality(){
  const value=el<HTMLSelectElement>('quality').value;
  return value==='performance'||value==='minimum';
}
function releaseGaragePreview(){
  garagePreviewEnabled=false;
  garagePreviewRequest++;
  garagePreview?.dispose();garagePreview=null;
}
function ensureRenderer():Promise<GameRender|null>{
  if(renderer)return Promise.resolve(renderer);
  if(rendererLoad)return rendererLoad;
  rendererLoad=import('./render.js').then(({GameRender})=>{
    renderer=new GameRender(el<HTMLCanvasElement>('world'));
    renderer.use(track);
    renderer.setDay(day.value==='day');
    renderer.setQuality(quality.value);
    renderer.setFrameMode(el<HTMLSelectElement>('fps-target').value);
    renderer.setWeather(wet);
    return renderer;
  }).catch(error=>{console.error(error);toast('3D表示を初期化できませんでした。');return null;}).finally(()=>{rendererLoad=undefined;});
  return rendererLoad;
}
const audio=new DrivingAudio();
const roomDialog=el<HTMLDialogElement>('room-dialog'), resultsDialog=el<HTMLDialogElement>('results-dialog');
const info=el<HTMLDialogElement>('info-dialog');
const onlineAvailable=import.meta.env.VITE_ONLINE_ENABLED!=='false';
const onlineTab=el<HTMLButtonElement>('online-tab');
if(!onlineAvailable){onlineTab.disabled=true;onlineTab.title='公開デモ版ではシングルプレイを利用できます。オンライン対戦サーバーは未公開です。';}
let track:Track=tracks.get('c1')!, car=3, onlinePreferred=false;
let mode:'menu'|'solo'|'online'='menu';
let wet=false,seed=0,reactions:Reactions={};
let testMode=false,testPreviousTrack:Track|undefined,pendingInviteRoom:string|undefined,pendingInterruptRoom:string|undefined;
const nickname=el<HTMLInputElement>('driver');
try{nickname.value=localStorage.getItem('mv-driver')||'';}catch{nickname.value='';}
nickname.placeholder='名前を入力';
nickname.oninput=()=>{try{localStorage.setItem('mv-driver',nickname.value.trim());}catch{/* Private browsing can block storage. */}};
function weather(rain:boolean,key:number){
  seed=key;wet=rain;reactions={};
  renderer?.setWeather(wet);
  el('weather').textContent=wet?'曇り  /  WET':'晴れ  /  DRY';
}
let soloTick=0, soloDrivers:Driver[]=[],soloWorker:Worker|undefined,soloInputSignature='',soloRaceStartAt=0;
let id='', transport:Worker|undefined, transportOpen=false, connecting:Promise<void>|undefined, room:RoomState|undefined;
let serverClockOffset=0,hasServerClock=false,onlinePreparedFor=0,onlinePrepareInFlight=0,lastReadySentAt=0;
let countdownDisplayStartAt=0;
let lastDisplayReadySentFor=0,lastDisplayReadySentAt=0;
let localPrediction:State|undefined, localDraw:State|undefined, predictionSeq=0,predictionPoseTick=0;
const history=new Map<string,RemoteSnapshotBuffer>();
const remoteContinuity=new Map<string,RemoteRenderContinuity>();
let syncTime=0, syncTick=0, finishOpen=false, lastPhase='lobby';
const onlinePhaseRank:Record<string,number>={lobby:0,preparing:1,syncing:2,arming:3,countdown:4,race:5,results:6};
let frameDue=0,rawFrame=0,displayMs=1000/60;
let lights=true, lastFrame=performance.now(), simulationFrame=performance.now(), simulationAccumulator=0, uiClock=0, onlineInputSignature='';
let physicsWorker:Worker|undefined;
type PeerLink={peerId:string;pc:RTCPeerConnection;channel?:RTCDataChannel;workerChannel:boolean;channelOpen:boolean;poses:PeerPoseBuffer;rtts:RttWindow;rttAt:number;lastProbeSent:number;lastStats:number;signalQueue:Promise<void>;retryTimer?:number};
const peerLinks=new Map<string,PeerLink>();
const wsRtts=new RttWindow();let wsRttAt=0,serverRttMs=0,lastPeerSend=0;
const fallbackIceServers:RTCIceServer[]=[{urls:'stun:stun.cloudflare.com:3478'},{urls:'stun:stun.l.google.com:19302'}];
let rtcIceServers:RTCIceServer[]=(()=>{try{const configured=import.meta.env.VITE_RTC_ICE_SERVERS;if(configured)return JSON.parse(configured) as RTCIceServer[];}catch{/* Use public STUN fallback. */}return fallbackIceServers;})();
let rtcIceServersExpiresAt=import.meta.env.VITE_RTC_ICE_SERVERS?Infinity:0;
let rtcIceServersRefresh:Promise<RTCIceServer[]>|undefined;
function prepareRtcIceServers():Promise<RTCIceServer[]>{
  if(rtcIceServersRefresh)return rtcIceServersRefresh;
  if(Date.now()<rtcIceServersExpiresAt)return Promise.resolve(rtcIceServers);
  const fallback=fallbackIceServers;
  const useFallback=()=>{rtcIceServers=fallback;return fallback;};
  rtcIceServersRefresh=(async()=>{
    rtcIceServersExpiresAt=Date.now()+10*60_000;
    const configuredEndpoint=import.meta.env.VITE_RACE_SERVER_URL||((location.protocol==='https:'?'wss://':'ws://')+location.host+'/race');
    try{
      const endpoint=new URL(configuredEndpoint,location.href);
      endpoint.protocol=endpoint.protocol==='wss:'?'https:':endpoint.protocol==='ws:'?'http:':endpoint.protocol;
      endpoint.pathname='/rtc/ice-servers';endpoint.search='';endpoint.hash='';
      const controller=new AbortController(),timeout=window.setTimeout(()=>controller.abort(),1800);
      let response:Response;
      try{response=await fetch(endpoint,{method:'GET',mode:'cors',credentials:'omit',cache:'no-store',signal:controller.signal});}finally{window.clearTimeout(timeout);}
      if(!response.ok)return useFallback();
      const body=await response.json() as {iceServers?:unknown;expiresIn?:unknown};
      if(!Array.isArray(body.iceServers))return useFallback();
      const turn=body.iceServers.filter((item):item is RTCIceServer=>!!item&&typeof item==='object'&&'urls'in item&&'username'in item&&'credential'in item);
      if(!turn.length)return useFallback();
      rtcIceServers=[...turn,...fallback.filter(server=>typeof server.urls==='string'?server.urls.startsWith('stun:'):server.urls.some(url=>url.startsWith('stun:')))];
      const expiresIn=typeof body.expiresIn==='number'&&Number.isFinite(body.expiresIn)?body.expiresIn:3600;
      rtcIceServersExpiresAt=Date.now()+Math.max(60_000,expiresIn*1000-120_000);
      return rtcIceServers;
    }catch{return useFallback();}
  })().finally(()=>{rtcIceServersRefresh=undefined;});
  return rtcIceServersRefresh;
}
function closePeer(id:string){const link=peerLinks.get(id);if(!link)return;if(link.retryTimer!==undefined)window.clearTimeout(link.retryTimer);if(link.workerChannel)physicsWorker?.postMessage({type:'close-peer',peerId:id});link.channel?.close();link.pc.close();link.poses.clear();peerLinks.delete(id);}
function closeAllPeers(){for(const peerId of [...peerLinks.keys()])closePeer(peerId);wsRtts.clear();wsRttAt=0;}
function sendSignal(to:string,payload:unknown){send({type:'rtc-signal',to,payload});}
const peerRetryCounts=new Map<string,number>();
function schedulePeerRetry(link:PeerLink){
  if(link.retryTimer!==undefined)return;
  const attempt=(peerRetryCounts.get(link.peerId)??0)+1;peerRetryCounts.set(link.peerId,attempt);
  const wait=peerRetryDelayMs(attempt);
  link.retryTimer=window.setTimeout(()=>{
    link.retryTimer=undefined;
    if(peerLinks.get(link.peerId)!==link||!room?.players.some(player=>player.id===link.peerId))return;
    if(!['failed','disconnected','closed'].includes(link.pc.connectionState)&&!['failed','disconnected'].includes(link.pc.iceConnectionState))return;
    void prepareRtcIceServers().then(()=>{if(peerLinks.get(link.peerId)!==link)return;closePeer(link.peerId);reconcilePeers();});
  },wait);
}
function rtcLink(peerId:string):PeerLink{
  if(typeof RTCPeerConnection==='undefined')throw new Error('WebRTC is unavailable');
  const existing=peerLinks.get(peerId);if(existing)return existing;
  const pc=new RTCPeerConnection({iceServers:rtcIceServers,bundlePolicy:'max-bundle'});
  const link:PeerLink={peerId,pc,workerChannel:false,channelOpen:false,poses:new PeerPoseBuffer(),rtts:new RttWindow(),rttAt:0,lastProbeSent:0,lastStats:0,signalQueue:Promise.resolve()};peerLinks.set(peerId,link);
  pc.onicecandidate=e=>{if(e.candidate)sendSignal(peerId,{candidate:e.candidate.toJSON()});};
  pc.ondatachannel=e=>attachPeerChannel(link,e.channel);
  pc.onconnectionstatechange=()=>{if(pc.connectionState==='connected')peerRetryCounts.delete(peerId);if(['failed','closed'].includes(pc.connectionState)){
    if(link.workerChannel)physicsWorker?.postMessage({type:'close-peer',peerId});
    link.channel?.close();link.channel=undefined;link.channelOpen=false;link.poses.clear();link.rtts.clear();link.rttAt=0;
    if(pc.connectionState==='failed')toast('直接通信が不安定です。通常同期を継続します。');
    schedulePeerRetry(link);
  }};
  pc.oniceconnectionstatechange=()=>{
    if(pc.iceConnectionState==='connected'||pc.iceConnectionState==='completed')peerRetryCounts.delete(peerId);
    if(pc.iceConnectionState==='failed'){
      if(link.workerChannel)physicsWorker?.postMessage({type:'close-peer',peerId});link.channel?.close();link.channel=undefined;link.channelOpen=false;link.poses.clear();link.rtts.clear();link.rttAt=0;schedulePeerRetry(link);
    }else if(pc.iceConnectionState==='disconnected'){
      // Keep the open channel alive during ICE's transient recovery window;
      // rendering immediately falls back because its pose buffer is cleared.
      link.poses.clear();link.rtts.clear();link.rttAt=0;
      window.setTimeout(()=>{if(peerLinks.get(peerId)===link&&pc.iceConnectionState==='disconnected')schedulePeerRetry(link);},5000);
    }
  };
  if(id.localeCompare(peerId)<0){
    const channel=pc.createDataChannel('pose',{ordered:false,maxRetransmits:0});attachPeerChannel(link,channel);
    void pc.createOffer().then(offer=>pc.setLocalDescription(offer)).then(()=>{if(pc.localDescription)sendSignal(peerId,{description:pc.localDescription.toJSON()});}).catch(()=>closePeer(peerId));
  }
  return link;
}
function attachPeerChannel(link:PeerLink,channel:RTCDataChannel){
  if(physicsWorker){
    try{physicsWorker.postMessage({type:'peer-channel',peerId:link.peerId,channel},[channel]);link.channel=undefined;link.workerChannel=true;link.channelOpen=false;return;}
    catch{/* Firefox and older WebKit keep the channel on the page thread. */}
  }
  link.channel=channel;channel.binaryType='arraybuffer';channel.bufferedAmountLowThreshold=2048;
  link.channelOpen=channel.readyState==='open';
  channel.onopen=()=>{link.channelOpen=true;};
  channel.onmessage=e=>{
    if(!(e.data instanceof ArrayBuffer)||!room)return;
    const probe=decodeRttProbe(e.data);
    if(probe){
      if(document.visibilityState==='hidden')return;
      if(!probe.pong)try{channel.send(encodeRttProbe(probe.sentAt,true));}catch{/* The unordered pose channel may close at any time. */}
      else if(probe.sentAt===link.lastProbeSent){const measured=performance.now()-probe.sentAt;if(measured>0&&measured<10000){link.rtts.add(measured);link.rttAt=performance.now();}}
      return;
    }
    const peer=room.players.find(p=>p.id!==id&&peerLinks.get(p.id)===link);if(!peer)return;
    const pose=decodePeerPose(e.data,peer.state,performance.now());if(pose)link.poses.push(pose);
  };
  channel.onclose=()=>{if(link.channel===channel){link.channel=undefined;link.channelOpen=false;link.poses.clear();}};
}
function reconcilePeers(){
  return;
}
async function receiveSignal(from:string,payload:unknown){
  void from;void payload;
}
function peerState(peer:Driver,_expected:number):State|undefined{
  void peer;void _expected;return undefined;
}
function sendPeerPoses(now:number){
  if(mode!=='online'||!room||!localPrediction||room.phase!=='race'||now-lastPeerSend<PEER_POSE_SEND_INTERVAL_MS)return;
  lastPeerSend=now;
  const packet=encodePeerPose(predictionPoseTick>>>0,localPrediction);
  for(const link of peerLinks.values())if(!link.workerChannel&&link.channel?.readyState==='open'&&link.channel.bufferedAmount<4096)link.channel.send(packet);
}
function pollPeerRtt(now:number){
  if(document.visibilityState==='hidden')return;
  for(const link of peerLinks.values())if(link.channel?.readyState==='open'){
    if(now-link.lastProbeSent>=1000){link.lastProbeSent=now;try{link.channel.send(encodeRttProbe(now));}catch{/* Pose interpolation falls back to WebSocket if this channel closes. */}}
    if(now-link.lastStats>2000){
      link.lastStats=now;void link.pc.getStats().then(report=>{
        let pair:RTCStats|undefined;
        for(const stat of report.values())if(stat.type==='transport'&&'selectedCandidatePairId'in stat&&typeof stat.selectedCandidatePairId==='string')pair=report.get(stat.selectedCandidatePairId);
        if(!pair)for(const stat of report.values())if(stat.type==='candidate-pair'&&stat.state==='succeeded'&&('selected'in stat&&stat.selected===true||'nominated'in stat&&stat.nominated===true)){pair=stat;break;}
        if(pair&&'currentRoundTripTime'in pair&&typeof pair.currentRoundTripTime==='number'&&Number.isFinite(pair.currentRoundTripTime)&&pair.currentRoundTripTime>0&&now-link.rttAt>2500){link.rtts.add(pair.currentRoundTripTime*1000);link.rttAt=performance.now();}
      }).catch(()=>{});
    }
  }
}
// Browsers that cannot transfer RTCDataChannel keep a timed main-thread sender.
// Transfer-capable browsers send poses and probes from physics.worker instead.
window.setInterval(()=>{
  const now=performance.now();
  pollPeerRtt(now);sendPeerPoses(now);
},16);

function toast(value:string) {
  const badge=el('notice'); badge.textContent=value; badge.hidden=false;
  window.clearTimeout(toastTimer); toastTimer=window.setTimeout(()=>badge.hidden=true,2700);
}
let toastTimer=0;

const map=el<HTMLCanvasElement>('map'), ink=map.getContext('2d')!;
function profile(t:Track,w:number,h:number,pad:number) {
  const pts=t.points;
  const xs=pts.map(p=>p.x),zs=pts.map(p=>p.z);
  const minX=Math.min(...xs),minZ=Math.min(...zs),rangeX=Math.max(...xs)-minX,rangeZ=Math.max(...zs)-minZ;
  const scale=Math.min((w-pad*2)/rangeX,(h-pad*2)/rangeZ);
  return (p:{x:number;z:number})=>[(w-rangeX*scale)/2+(p.x-minX)*scale,(h-rangeZ*scale)/2+(p.z-minZ)*scale] as const;
}
let mapPoint=profile(track,map.width,map.height,14);
function miniPath(t:Track) {
  const points=profile(t,98,78,9);
  return t.points.filter((_,i)=>i%9===0||i===t.points.length-1).map((p,i)=>{
    const [x,z]=points(p);
    return (i?'L':'M')+x.toFixed(1)+','+z.toFixed(1);
  }).join(' ');
}
for(const row of routes) {
  const button=document.createElement('button');
  button.className='route'; button.style.setProperty('--route',row.color); button.dataset.id=row.id;
  button.title=row.description;
  button.innerHTML='<b></b><small></small><svg viewBox="0 0 98 78" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="1.75" stroke-linejoin="round" stroke-linecap="round"/></svg>';
  button.querySelector('small')!.textContent=row.name;
  button.querySelector('b')!.textContent=row.jp;
  const path=button.querySelector('path')!;
  path.setAttribute('d',miniPath(tracks.get(row.id)!)); path.style.color=row.color;
  button.onclick=()=>setTrack(tracks.get(row.id)!);
  el('routes').append(button);
}
for(const [i,c] of cars.entries()) {
  const button=document.createElement('button');
  button.className='car-choice'; button.dataset.car=String(i);
  const dot=document.createElement('i');dot.style.setProperty('--paint','#'+c.color.toString(16).padStart(6,'0'));
  const name=document.createElement('b');name.textContent=c.name;const type=document.createElement('small');type.textContent=c.type;
  button.append(dot,name,type); button.onclick=()=>{
    if(c.id==='ramjet-omega'&&selectedBuild(career.state)?.base!==c.id){el('career-open').click();return;}
    setCar(i);
  };
  el('cars').append(button);
}
function setTrack(next:Track) {
  track=next; renderer?.use(track);
  mapPoint=profile(track,map.width,map.height,14);
  for(const btn of document.querySelectorAll<HTMLButtonElement>('.route')) btn.setAttribute('aria-pressed',String(btn.dataset.id===track.route.id));
  el('hero-route').querySelector('b')!.textContent=track.route.jp;
  el('hero-route').querySelector('span')!.textContent=track.route.name.toUpperCase();
  el('route-meta').textContent=(track.length/1000).toFixed(1)+' km · '+(track.closed?'1周':'スプリント');
  el('course-preview-description').textContent=track.route.description;
  selection();
  if(room?.phase==='lobby')send({type:'vote',track:track.route.id,day:day.value==='day',car});
}

function setCar(next:number) {
  car=next;
  try{localStorage.setItem('mv-car',cars[car].id);}catch{}
  for(const btn of document.querySelectorAll<HTMLButtonElement>('.car-choice')) btn.setAttribute('aria-pressed',String(Number(btn.dataset.car)===car));
  el('car-spec').textContent=cars[car].type+'   /   '+Math.round(cars[car].top*3.6)+' KM/H';
  selection();
  previewCar(next);
  if(room?.phase==='lobby')send({type:'vote',track:track.route.id,day:day.value==='day',car});
}
function radioSetting(name:'day'|'transmission'|'steering',initial:string){
  let callback:(()=>void)|undefined;
  const group=document.querySelectorAll<HTMLInputElement>(`input[name="${name}"]`);
  const setting={get value(){return document.querySelector<HTMLInputElement>(`input[name="${name}"]:checked`)?.value??initial;},set value(value:string){for(const input of group)input.checked=input.value===value;},set onchange(fn:(()=>void)|null){callback=fn??undefined;for(const input of group)input.addEventListener('change',()=>callback?.());},dispatchEvent(_event:Event){callback?.();return true;}};
  return setting;
}
const day=radioSetting('day','night');
const transmission=radioSetting('transmission','auto');
const steeringMode=radioSetting('steering','slider');
const steeringSensitivity=el<HTMLInputElement>('steering-sensitivity');
let buttonSteerValue=0;
try{transmission.value=localStorage.getItem('mv-transmission')==='manual'?'manual':'auto';}catch{transmission.value='auto';}
try{steeringMode.value=localStorage.getItem('mv-steering-mode')==='buttons'?'buttons':'slider';}catch{steeringMode.value='slider';}
try{steeringSensitivity.value=String(clamp(Number(localStorage.getItem('mv-steering-sensitivity')??100),60,140));}catch{steeringSensitivity.value='100';}
function sensitivity(){const value=clamp(Number(steeringSensitivity.value)||100,60,140)/100;el('steering-sensitivity-value').textContent=Math.round(value*100)+'%';return value;}
function selection(){el('selection').textContent=track.route.jp+' / '+cars[car].name+' / '+(transmission.value==='manual'?'MT':'AT')+' / '+(steeringMode.value==='buttons'?'左右ボタン':'スライダー')+' / 感度'+Math.round(sensitivity()*100)+'% / 最大5人';}
function applyTransmission(){
  const manual=transmission.value==='manual';
  document.body.classList.toggle('manual-transmission',manual);
  el('gear-controls').hidden=!manual;
  el('transmission-label').textContent=manual?'MT':'AT';
  el('transmission-label').setAttribute('aria-label',manual?'Manual transmission':'Automatic transmission');
  el('transmission-label').title=manual?'Manual transmission':'Automatic transmission';
  selection();
}
transmission.onchange=()=>{try{localStorage.setItem('mv-transmission',transmission.value);}catch{/* Private browsing can block storage. */}applyTransmission();};
function applySteeringMode(){
  const buttons=steeringMode.value==='buttons';
  document.body.classList.toggle('steering-buttons-mode',buttons);
  el<HTMLElement>('steering-buttons').hidden=!buttons;
  buttonSteerValue=0;
  selection();
}
steeringMode.onchange=()=>{try{localStorage.setItem('mv-steering-mode',steeringMode.value);}catch{/* Private browsing can block storage. */}applySteeringMode();};
steeringSensitivity.oninput=()=>{try{localStorage.setItem('mv-steering-sensitivity',steeringSensitivity.value);}catch{/* Private browsing can block storage. */}sensitivity();selection();};
const courseVote=el<HTMLSelectElement>('course-vote');
const timeVote=el<HTMLSelectElement>('time-vote');
for(const route of routes) courseVote.add(new Option(route.jp,route.id));
day.onchange=()=>{
  renderer?.setDay(day.value==='day');
  el('scene-meta').querySelector('b')!.textContent=day.value==='day'?'14:00 JST':'00:42 JST';
  if(room?.phase==='lobby')send({type:'vote',track:track.route.id,day:day.value==='day',car});
};
courseVote.onchange=timeVote.onchange=()=>send({type:'vote',track:courseVote.value,day:timeVote.value==='day'});
let initialCar=3;
try{const saved=cars.findIndex(c=>c.id===localStorage.getItem('mv-car'));if(saved>=0)initialCar=saved;}catch{}
applyTransmission();applySteeringMode();setTrack(track);setCar(initialCar);
function setMode(next:typeof mode) {
  mode=next; const driving=mode!=='menu';
  if(next!=='solo'&&soloWorker){soloWorker.terminate();soloWorker=undefined;}
  simulationFrame=performance.now();simulationAccumulator=0;onlineInputSignature='';
  soloInputSignature='';
  if(next!=='online')stopPhysicsWorker();
  document.body.classList.toggle('driving',driving); el('hud').hidden=!driving;
  if(driving){
    el('speed').textContent='000';el('count').textContent='3';
    scrollTo(0,0);
  }
  keys.clear(); touch.clear();buttonSteerValue=0;pendingGearUp=pendingGearDown=false;padGearUp=padGearDown=false;
  if(!driving){weather(false,0);hideResults(); setTrack(track);}
}
el('solo-tab').onclick=()=>{
  onlinePreferred=false;
  el('solo-tab').classList.add('active');el('online-tab').classList.remove('active');
  el('setup-launch').textContent='選択した設定でスタート　↗';
  el('launch').replaceChildren('レースを開始 ',arrow());
};
el('online-tab').onclick=()=>{
  if(!onlineAvailable)return;
  onlinePreferred=true;
  el('online-tab').classList.add('active');el('solo-tab').classList.remove('active');
  el('launch').replaceChildren('オンライン対戦 ',arrow());
  el('setup-launch').textContent='ルーム作成・参加へ　↗';
  garagePreviewEnabled=true;previewCar(car);
  el('selectors').scrollIntoView({behavior:'smooth',block:'start'});
};
function arrow(){const span=document.createElement('span');span.textContent='↗';return span;}
function preferLandscape(){
  if(!matchMedia('(pointer:coarse)').matches)return;
  try{const orientation=screen.orientation as ScreenOrientation & {lock?:(value:string)=>Promise<void>};if(typeof orientation.lock==='function')void orientation.lock('landscape').catch(()=>{});}catch{/* CSS keeps the interface usable when the browser blocks orientation locking. */}
}
el('launch').onclick=()=>{preferLandscape();garagePreviewEnabled=true;previewCar(car);el('selectors').scrollIntoView({behavior:'smooth',block:'start'});};
el('setup-launch').onclick=()=>{preferLandscape();if(pendingInterruptRoom){el<HTMLInputElement>('code').value=pendingInterruptRoom;pendingInterruptRoom=undefined;showLobby();void join(true,true);}else if(onlinePreferred&&room){send({type:'race-ready',track:track.route.id,day:day.value==='day',car,token:account.getToken(),buildId:selectedBuild(career.state)?.id});toast('選択を送信しました。ルームで準備完了になりました。');}else if(onlinePreferred)showLobby();else startSolo();};
el('exit').onclick=()=>void exitRace();
el('results-exit').onclick=()=>void exitRace();
el('again').onclick=()=>{
  if(mode==='solo') startSolo();
  else {setMode('menu');showLobby();}
};
const quality=el<HTMLSelectElement>('quality');
const fpsTarget=el<HTMLSelectElement>('fps-target');
let savedFps='';try{savedFps=localStorage.getItem('mv-fps-target')??'';}catch{}
fpsTarget.value=savedFps==='stable'?'60':savedFps==='native'?'120':['30','60','90','120'].includes(savedFps)?savedFps:'60';
fpsTarget.onchange=()=>{try{localStorage.setItem('mv-fps-target',fpsTarget.value);}catch{}renderer?.setFrameMode(fpsTarget.value);};
const requestedQuality=new URLSearchParams(location.search).get('quality');
let savedQuality='';
try{savedQuality=localStorage.getItem('mv-quality')??'';}catch{}
quality.value=requestedQuality==='low'?'performance':
  requestedQuality&&['ultra','high','performance','minimum'].includes(requestedQuality)?requestedQuality:
  ['ultra','high','performance','minimum'].includes(savedQuality)?savedQuality:
  matchMedia('(pointer:coarse)').matches?'performance':'high';
quality.onchange=()=>{
  try{localStorage.setItem('mv-quality',quality.value);}catch{}
  renderer?.setQuality(quality.value);
  garagePreview?.setCompact(compactVehicleQuality());
};
const account=setupAccount(()=>{
  return {driver:nickname.value.trim(),car:cars[car].id,transmission:transmission.value as AccountSettings['transmission'],
    steering:steeringMode.value as AccountSettings['steering'],sensitivity:Math.round(sensitivity()*100),
    quality:quality.value as AccountSettings['quality'],fps:fpsTarget.value as AccountSettings['fps'],garage:{}};
},settings=>{
  nickname.value=settings.driver;nickname.dispatchEvent(new Event('input'));
  const index=cars.findIndex(c=>c.id===settings.car);if(index>=0)setCar(index);
  transmission.value=settings.transmission;transmission.dispatchEvent(new Event('change'));
  steeringMode.value=settings.steering;steeringMode.dispatchEvent(new Event('change'));
  steeringSensitivity.value=String(settings.sensitivity);steeringSensitivity.dispatchEvent(new Event('input'));
  quality.value=settings.quality;quality.dispatchEvent(new Event('change'));
  fpsTarget.value=settings.fps==='stable'?'60':settings.fps==='native'?'120':settings.fps;fpsTarget.dispatchEvent(new Event('change'));
  selection();
});
const career=setupCareer(account,{
  selectBuild(build){if(build){const index=cars.findIndex(c=>c.id===build.base);if(index>=0)setCar(index);}else setCar(car);},
  refreshPreview(){garagePreviewEnabled=true;previewCar(car);},
  joinRoom(code,interrupt){if(interrupt){pendingInterruptRoom=code;onlinePreferred=true;wizard.showCar();return;}if(room){pendingInviteRoom=code;send({type:'leave'});return;}joinInvitedRoom(code);},
  currentRoom:()=>room?.code
});
function applyControls(settings:AccountSettings){
  transmission.value=settings.transmission;transmission.dispatchEvent(new Event('change'));
  steeringMode.value=settings.steering;steeringMode.dispatchEvent(new Event('change'));
  steeringSensitivity.value=String(settings.sensitivity);steeringSensitivity.dispatchEvent(new Event('input'));
}
const wizard=setupWizard({
  solo:()=>el('solo-tab').click(),
  online:()=>{onlinePreferred=true;showLobby();},
  launch:()=>{preferLandscape();if(pendingInterruptRoom){el<HTMLInputElement>('code').value=pendingInterruptRoom;pendingInterruptRoom=undefined;showLobby();void join(true,true);}else if(onlinePreferred&&room)send({type:'race-ready',track:track.route.id,day:day.value==='day',car,token:account.getToken(),buildId:selectedBuild(career.state)?.id});else if(onlinePreferred)showLobby();else startSolo();},
  onlineMode:()=>onlinePreferred,
  selectBase:async(index)=>{
    if(cars[index].id==='ramjet-omega'&&selectedBuild(career.state)?.base!==cars[index].id){el('career-open').click();return;}
    if(cars[index].id==='ramjet-omega')return;
    await career.useBase();if(!selectedBuild(career.state))setCar(index);
  },
  currentCar:()=>car,
  defaults:()=>{transmission.value='auto';transmission.dispatchEvent(new Event('change'));steeringMode.value='slider';steeringMode.dispatchEvent(new Event('change'));steeringSensitivity.value='100';steeringSensitivity.dispatchEvent(new Event('input'));},
  hasSaved:()=>!!account.getProfile(),
  saved:()=>{const saved=account.getProfile();if(!saved)return false;applyControls(saved.settings);return true;},
  test:()=>{
    if(startingSolo||mode!=='menu')return;
    testMode=true;testPreviousTrack=track;setTrack(tracks.get('c1')!);startSolo();
  },
  refreshPreview:()=>{garagePreviewEnabled=true;previewCar(car);},
  coursePath:()=>miniPath(track),courseName:()=>track.route.jp
});
window.addEventListener('mv-account-changed',()=>{
  if(account.getUser()&&(!nickname.value||nickname.value==='Driver')){nickname.value=account.getUser()!.name.slice(0,18);nickname.dispatchEvent(new Event('input'));}
});
function tuneValue(){el('test-value').textContent=steeringSensitivity.value+'%';}
function tuneBy(delta:number){steeringSensitivity.value=String(clamp(Number(steeringSensitivity.value)+delta,60,140));steeringSensitivity.dispatchEvent(new Event('input'));tuneValue();}
el('test-minus').onclick=()=>tuneBy(-5);el('test-plus').onclick=()=>tuneBy(5);
el('test-save').onclick=()=>{el('test-status').textContent='保存中…';void account.saveSettings().then(()=>el('test-status').textContent='アカウントに保存しました。').catch(e=>el('test-status').textContent=e.message);};
el('test-exit').onclick=()=>void exitRace();
function setSoundButton(enabled:boolean){
  el('sound').setAttribute('aria-pressed',String(enabled));
  el('sound').querySelector('span')!.textContent=enabled?'オン':'オフ';
}
const settingsDialog = el<HTMLDialogElement>('settings-dialog');
function openSettings() {
  if (settingsDialog.open) return;
  clearControls();
  el('settings-live-note').hidden = mode === 'menu';
  settingsDialog.showModal();
}
el('settings-open').onclick = openSettings;
el('race-settings').onclick = openSettings;
el('settings-help').onclick = () => el('help').click();
el('settings-credits').onclick = () => el('credits').click();
el('sound').onclick=()=>{
  const pending=audio.toggle();
  setSoundButton(audio.enabled);
  void pending.then(setSoundButton).catch(()=>{setSoundButton(false);toast('音声を開始できませんでした。もう一度タップしてください。');});
};
document.addEventListener('pointerdown',event=>{
  if((event.target as Element|null)?.closest('#sound'))return;
  void audio.unlock().then(setSoundButton).catch(()=>{setSoundButton(false);toast('音声を開始できませんでした。もう一度タップしてください。');});
},{capture:true});
document.addEventListener('keydown',event=>{
  if(event.repeat||event.target instanceof HTMLInputElement||event.target instanceof HTMLTextAreaElement)return;
  void audio.unlock().then(setSoundButton).catch(()=>{setSoundButton(false);});
},{capture:true});
el('help').onclick=()=>showInfo('操作方法','<ul><li>W / ↑ アクセル、S / ↓ ブレーキ</li><li>A / ← 左、D / → 右</li><li>ステアリング・速度・アクセル操作に応じて後輪が滑り、自動でドリフトします。</li><li>MTはQでシフトダウン、Eでシフトアップ（画面の−/＋ボタンも使用可）</li><li>ゲームパッド 左スティックで操舵、RT 加速、LT 制動、X/Yで変速</li><li>H ライト表示、C カメラ切替、P 画質切替</li><li>Esc 退出、オンラインでは Enter でチャット</li></ul><p>タッチ操作対応。カーブ手前でブレーキを踏み、短い操舵で進路を合わせます。曇りでは路面が濡れ、制動距離が伸びます。黄色は後方、青は前方のライバル。一般車は順位に含みません。</p>');
el('credits').onclick=()=>showInfo('クレジット','<p>Snowy Aston Martin V12 DB11 by <a href="https://sketchfab.com/3d-models/snowy-aston-martin-v12-db11-low-poly-3d-scan-9153b5c077804cffa3edc76f7e05a841">Sircher</a> · <a href="https://creativecommons.org/licenses/by/4.0/">CC BY 4.0</a> via <a href="https://huggingface.co/datasets/allenai/objaverse">Objaverse</a>（座標、車輪、灯火、材質を加工）</p><p>Ferrari 458 Italia by <a href="https://sketchfab.com/models/57bf6cc56931426e87494f554df1dab6">vicent091036</a> via Three.js · <a href="https://creativecommons.org/licenses/by/4.0/">CC BY 4.0</a>（塗装、照明、縮尺を変更）</p><p>スキャン車。Mercedes-Benz G500 (2018) by arttujulin, Toyota 4Runner by alban, Mustang by alban. Sketchfab / Objaverse, CC BY 4.0（車輪、縮尺、塗装を加工）。</p><p><a href="https://sketchfab.com/3d-models/mercedes-benz-g500-2018-40570e04d85642c886b0ff64ca9b44dd">G500</a> · <a href="https://sketchfab.com/3d-models/day-57-toyota-4runner-83a93bf7d87d4b21aae16a65b9014f65">4Runner</a> · <a href="https://sketchfab.com/3d-models/day-124-mustang-d4074b785cf04718b1f91326779ac16e">Mustang</a></p><p><a href="https://mint.gg/free-3d-models/collection/sports-cars-and-supercars/realistic">Mint</a> 車両20台・Poly Haven 素材（CC0）</p><p>Engine loops: inline-four idle/cruise/high-rev/turbo and vehicle-matched V6, V8, V12 and EV loops by <a href="https://vinish.dev/free-sound-effects/car-engine-loops">vinish.dev</a>, <a href="https://creativecommons.org/licenses/by/4.0/">CC BY 4.0</a>; loops are pitch-shifted and mixed dynamically.</p><p>“Supercar Engine Rev” · Soundza, tuned exhaust pops and crackles, CC0 (commercial use permitted, no attribution required). Triggered as a transient exhaust layer on throttle application and mixed with RPM-dependent pitch/filtering. <a href="https://soundza.com/sound/supercar-engine-rev">Source and license</a>.</p><p>国土交通省 Project PLATEAU の3D都市モデルを加工して使用。首都高3コースと箱根の一部の建物にPLATEAUを、峠の背景地形に国土地理院の標高タイルを使用。道路中心線は <a href="https://www.openstreetmap.org/copyright">© OpenStreetMap contributors</a>（OSRM経由、ODbL 1.0）を使用し、コーナーと勾配を調整。<a href="/roads.json" download>加工済み道路データ</a>。</p><p><a href="https://maps.gsi.go.jp/development/ichiran.html#dem" target="_blank" rel="noopener">国土地理院の標高タイル</a> · <a href="https://www.mlit.go.jp/plateau/site-policy/" target="_blank" rel="noopener">Project PLATEAU サイトポリシー</a></p>');
function showInfo(title:string, html:string){el('info-title').textContent=title;el('info-body').innerHTML=html;info.showModal();}
function startSolo() {
  if(startingSolo)return;
  startingSolo=true;
  preferLandscape();
  const button=el<HTMLButtonElement>('setup-launch');button.disabled=true;button.textContent='開始中… 3Dシーンを準備しています';
  const next=el<HTMLButtonElement>('wizard-next');next.disabled=true;next.textContent='開始中…';
  el('startup-status').hidden=false;
  releaseGaragePreview();
  void startSoloWhenReady().finally(()=>{
    if(mode==='menu'&&testMode){testMode=false;if(testPreviousTrack)setTrack(testPreviousTrack);testPreviousTrack=undefined;wizard.showHandling();}
    startingSolo=false;button.disabled=false;button.textContent='選択した設定でスタート　↗';next.disabled=false;next.textContent='レース開始';
    el('startup-status').querySelector('span')!.textContent='スタート時刻に同期しています…';
    el('startup-status').hidden=mode!=='solo'||Date.now()>=soloRaceStartAt-3000;
  });
}
let startingSolo=false;
const difficultySelect=el<HTMLSelectElement>('ai-difficulty');
try{const saved=localStorage.getItem('mv-difficulty');if(saved!==null&&['0','1','2','3'].includes(saved))difficultySelect.value=saved;}catch{}
difficultySelect.onchange=()=>{try{localStorage.setItem('mv-difficulty',difficultySelect.value);}catch{}};
let soloDifficulty=1;
async function startSoloWhenReady(){
  soloDifficulty=Number(difficultySelect.value);
  if(!testMode)await career.startSolo(track.route.id,cars[car].id,soloDifficulty);
  if(!await ensureRenderer()){toast('WebGL 2が利用できないため、レースを開始できません。');return;}
  if(room){send({type:'leave'});room=undefined;updateLobby();}
  hideResults(); soloTick=0; lights=true; simulationAccumulator=0;
  soloDrivers=[{id:'you',name:nickname.value||'YOU',car,build:selectedBuild(career.state),slot:0,ack:0,state:spawn(0)},
    ...['Rei','Kai','Mio','Ren'].map((name,i)=>({id:'bot-'+i,name,car:(car+i+1)%cars.length,slot:i+1,ack:0,state:spawn(i+1)}))];
  weather(Math.random()<.35,1+Math.floor(Math.random()*1e8));
  setMode('solo');
  if(testMode){document.body.classList.add('test-drive');el('test-tune').hidden=false;el('test-status').textContent='';tuneValue();}
  const worker=new Worker(new URL('./solo.worker.ts',import.meta.url),{type:'module'});soloWorker=worker;
  worker.onmessage=(event:MessageEvent<{tick:number;drivers:Driver[];reactions:Reactions;finished:boolean}>)=>{
    if(soloWorker!==worker||mode!=='solo')return;
    soloTick=event.data.tick;soloDrivers=event.data.drivers;reactions=event.data.reactions;
    if(event.data.finished){
      if(testMode){worker.postMessage({type:'start',difficulty:soloDifficulty,track:track.route.id,car,build:selectedBuild(career.state),wet,seed,startAt:Date.now()});return;}
      worker.terminate();soloWorker=undefined;showResults(soloDrivers);
    }
  };
  soloRaceStartAt=scheduleRaceStartAt(Date.now(),SOLO_START_LEAD_MS);
  armCountdownDisplay(soloRaceStartAt,Date.now());
  worker.postMessage({type:'start',difficulty:soloDifficulty,track:track.route.id,car,build:selectedBuild(career.state),wet,seed,startAt:soloRaceStartAt});
}
async function exitRace() {
  const wasTest=testMode;testMode=false;document.body.classList.remove('test-drive');el('test-tune').hidden=true;
  if(room && mode==='online') send({type:'leave'});
  setMode('menu');
  if(wasTest){if(testPreviousTrack)setTrack(testPreviousTrack);testPreviousTrack=undefined;wizard.showHandling();}else wizard.reset();
  try{screen.orientation.unlock();}catch{/* Not available in every mobile browser. */}
}
function hideResults() {finishOpen=false;if(resultsDialog.open) resultsDialog.close();}
function seconds(t:number) {
  const ms=Math.floor(Math.max(0,t)*1000/60);
  const n=(x:number,length:number)=>String(x).padStart(length,'0');
  return n(Math.floor(ms/60000),2)+':'+n(Math.floor(ms/1000)%60,2)+'.'+n(ms%1000,3);
}
function ranked(drivers:Driver[]) {
  return [...drivers].sort((a,b)=>(a.state.finish||Infinity)-(b.state.finish||Infinity)||b.state.s-a.state.s||a.slot-b.slot);
}
function showResults(drivers:Driver[]) {
  if(finishOpen) return;
  finishOpen=true;
  const place=ranked(drivers).findIndex(p=>p.id===(mode==='online'?id:'you'))+1;
  const reward=el('result-reward');reward.textContent='賞金を確認しています…';
  const pending=mode==='online'?career.finishOnline(room?.raceId,place):career.finishSolo(place,soloDifficulty);
  void pending.then(amount=>{reward.textContent=amount===null?'賞金を確認できませんでした。':'獲得賞金 '+amount.toLocaleString('ja-JP')+' CR';});
  el('results').replaceChildren(...ranked(drivers).map(p=>{
    const li=document.createElement('li');
    li.textContent=p.name+'  ·  '+(p.state.finish?seconds(p.state.finish):Math.round(Math.max(0,finishDistance(track)-p.state.s))+' m 残り');return li;
  }));
  if(roomDialog.open)roomDialog.close();
  el('again').textContent=mode==='online'?'ルームに戻る':'もう一度';
  el('results-exit').textContent=mode==='online'?'ルーム退出':'メニューへ';
  resultsDialog.showModal();
}
resultsDialog.addEventListener('cancel',e=>e.preventDefault());

function joinInvitedRoom(code:string,interrupt=false){onlinePreferred=true;el<HTMLInputElement>('code').value=code;showLobby();void join(true,interrupt);}
function showLobby(){el('room-error').textContent='';if(!roomDialog.open)roomDialog.showModal();}
el('close-room').onclick=()=>roomDialog.close();
el('room-open').onclick=()=>showLobby();
el('leave-room').onclick=()=>send({type:'leave'});
el('create').onclick=()=>{preferLandscape();void join(false);};
el('join').onclick=()=>{preferLandscape();void join(true);};
let waitingForRoomStart=false,roomStartTimer=0;
el('start-room').onclick=()=>{
  if(!room)return;
  preferLandscape();send({type:'race-ready',track:track.route.id,day:day.value==='day',car,token:account.getToken(),buildId:selectedBuild(career.state)?.id});
  toast('準備完了を送信しました。全員の選択が終わると開始します。');
};
el('copy-code').onclick=async()=>{
  if(!room) return;
  try{await navigator.clipboard.writeText(room.code);toast('ルームコードをコピーしました。');}catch{el('room-error').textContent='ルームコード '+room.code+' を共有してください。';}
};
el<HTMLFormElement>('chat-form').onsubmit=e=>{
  e.preventDefault();const input=el<HTMLInputElement>('chat-input');
  if(input.value.trim()){send({type:'chat',text:input.value});input.value='';}
};
for(const icon of ['👍','⚡','🌙','🏁']){
  const btn=document.createElement('button');btn.className='secondary';btn.textContent=icon;
  btn.onclick=()=>send({type:'emote',text:icon});el('emotes').append(btn);
}
function send(message:object){
  if(transportOpen&&transport)transport.postMessage({type:'send',message});
}
function stopPhysicsWorker(){
  if(!physicsWorker)return;
  physicsWorker.postMessage({type:'stop'});physicsWorker.terminate();physicsWorker=undefined;
  onlineInputSignature='';localPrediction=undefined;localDraw=undefined;predictionSeq=0;predictionPoseTick=0;
}
function ensurePhysicsWorker(){
  if(physicsWorker||!transport)return;
  const worker=new Worker(new URL('./physics.worker.ts',import.meta.url),{type:'module'});
  const bridge=new MessageChannel();
  transport.postMessage({type:'input-port',port:bridge.port2},[bridge.port2]);
  worker.postMessage({type:'network-port',port:bridge.port1},[bridge.port1]);
  worker.addEventListener('message',event=>{
    const message=event.data as {type?:string;peerId?:string;state?:State|string;poseState?:State;seq?:number;tick?:number;poseTick?:number;receivedAt?:number;rtt?:number};
    if(physicsWorker!==worker)return;
    if(message.peerId){
      const link=peerLinks.get(message.peerId);if(!link)return;
      if(message.type==='peer-channel-state'){
        link.channelOpen=message.state==='open';if(!link.channelOpen)link.poses.clear();return;
      }
      if(message.type==='peer-pose'&&typeof message.state==='object'&&message.state&&Number.isFinite(message.tick)&&Number.isFinite(message.receivedAt)){
        recordPeerPacket(link.peerId,message.tick!,message.state);
        // Worker and Window performance clocks are separate time origins.
        // Re-stamp on receipt before the main-thread freshness/jitter checks.
        link.poses.push({tick:message.tick!,state:message.state,receivedAt:performance.now()});
        if(!link.workerChannel)physicsWorker?.postMessage({type:'peer-pose',peerId:link.peerId,tick:message.tick!,state:message.state});
        return;
      }
      if(message.type==='peer-rtt'&&Number.isFinite(message.rtt)){
        link.rtts.add(message.rtt!);link.rttAt=message.receivedAt??performance.now();return;
      }
      return;
    }
    if(message.type!=='state'||typeof message.state!=='object'||!message.state)return;
    localPrediction=message.poseState??message.state;predictionSeq=message.seq??predictionSeq;predictionPoseTick=message.poseTick??predictionPoseTick;
    if(!localDraw)localDraw={...message.state};
  });
  physicsWorker=worker;
}
function disconnectTransport(worker:Worker){
  if(transport!==worker)return;
  stopPhysicsWorker();
  transportOpen=false;transport=undefined;worker.terminate();closeAllPeers();
  const disconnected=Boolean(room);room=undefined;updateLobby();
  if(mode==='online')setMode('menu');
  if(disconnected)toast('サーバーとの接続が切断されました。');
}
function connect():Promise<void>{
  if(transportOpen)return Promise.resolve();
  if(connecting)return connecting;
  const endpoint=import.meta.env.VITE_RACE_SERVER_URL||((location.protocol==='https:'?'wss://':'ws://')+location.host+'/race');
  const worker=new Worker(new URL('./network.worker.ts',import.meta.url),{type:'module'});
  transport=worker;transportOpen=false;
  connecting=new Promise<void>((resolve,reject)=>{
    let settled=false;
    const timeout=window.setTimeout(()=>fail(new Error('オンラインサーバーへの接続がタイムアウトしました。')),7500);
    const fail=(error:Error)=>{
      if(settled)return;settled=true;window.clearTimeout(timeout);
      if(transport===worker){transport=undefined;transportOpen=false;worker.terminate();}
      reject(error);
    };
    worker.addEventListener('message',event=>{
      if(transport!==worker)return;
      const data=event.data as {type?:string;message?:unknown;code?:number;reason?:string};
      if(data.type==='open'){
        transportOpen=true;settled=true;window.clearTimeout(timeout);resolve();return;
      }
      if(data.type==='packet'&&data.message&&typeof data.message==='object'){
        const message=data.message as Parameters<typeof receive>[0];
        try{receive(message);}finally{if(message.room&&transport===worker)worker.postMessage({type:'ack-room'});}
        return;
      }
      if(data.type==='error'){
        const message=typeof data.message==='string'?data.message:'サーバーに接続できませんでした。';
        if(!settled)fail(new Error(message));
        else toast(message);
        return;
      }
      if(data.type==='closed'){
        if(!settled)fail(new Error('サーバーとの接続が閉じました。'));
        else disconnectTransport(worker);
      }
    });
    worker.addEventListener('error',()=>{if(settled)disconnectTransport(worker);else fail(new Error('通信Workerを起動できませんでした。'));},{once:true});
    worker.postMessage({type:'connect',endpoint});
  }).finally(()=>{connecting=undefined;});
  return connecting;
}
async function join(existing:boolean,interrupt=false){
  const create=el<HTMLButtonElement>('create'), join=el<HTMLButtonElement>('join');
  create.disabled=join.disabled=true;
  try{
    await connect();
    ensurePhysicsWorker();
    send({type:existing?'join':'create',name:el<HTMLInputElement>('driver').value,code:el<HTMLInputElement>('code').value,track:track.route.id,day:day.value==="day",car,token:account.getToken(),buildId: selectedBuild(career.state)?.id,interrupt});
  }catch(e){el('room-error').textContent=(e as Error).message;}
  finally{create.disabled=join.disabled=false;}
}
function sendRoomHandshake(){
  if(!room||!transportOpen||!onlinePreparedFor||onlinePreparedFor!==(room.prepareDeadlineAt??room.start))return;
  const now=performance.now();
  if(room.phase==='preparing'&&now-lastReadySentAt>=400){lastReadySentAt=now;send({type:'ready'});}
}
function armCountdownDisplay(startAt:number,clockNow:number){
  if(!startAt||countdownDisplayStartAt===startAt)return;
  countdownDisplayStartAt=startAt;
  const count=el<HTMLElement>('count');
  const firstDelay=startAt-clockNow-3000;
  count.replaceChildren(...['3','2','1','GO'].map((label,index)=>{
    const span=document.createElement('span');span.textContent=label;
    span.style.setProperty('--countdown-delay',`${firstDelay+index*1000}ms`);
    return span;
  }));
  count.classList.add('wall-clock-countdown');
  // Commit the compositor animation before the server accepts this device's
  // display-ready acknowledgement.
  void count.offsetHeight;
}
function sendDisplayReadyIfReady(){
  if(!room||room.phase!=='arming'||!room.startAt||!room.prepareDeadlineAt||!transportOpen||mode!=='online')return;
  const self=room.players.find(player=>player.id===id);
  if(self?.displayReady){lastDisplayReadySentFor=room.startAt;lastDisplayReadySentAt=0;return;}
  if(!renderer)return;
  if(lastDisplayReadySentFor!==room.startAt){
    lastDisplayReadySentFor=room.startAt;lastDisplayReadySentAt=0;
    armCountdownDisplay(room.startAt,Date.now()+serverClockOffset);
  }
  if(performance.now()-lastDisplayReadySentAt<400)return;
  lastDisplayReadySentAt=performance.now();send({type:'display-ready',startAt:room.startAt});
}
function updateLobby(){
  el('lobby-form').hidden=Boolean(room);el('lobby-room').hidden=!room;el('radio').hidden=!room;
  if(!room){el('chat-log').replaceChildren();return;}
  el('room-code').textContent=room.code;
  const start=el<HTMLButtonElement>('start-room');
  const raceStarting=['preparing','syncing','arming','countdown','race'].includes(room.phase);
  start.hidden=raceStarting;
  const self=room.players.find(p=>p.id===id);
  start.disabled=raceStarting||!self||!!self.ready||room.players.length<2;
  start.textContent=self?.ready?'準備完了 ✓':'準備完了 ↗';
  el('votes').hidden=start.hidden||room.players.length<2;
  el('room-wait').hidden=room.players.length>1||raceStarting;
  el('room-open').hidden=!room;
  courseVote.value=self?.vote??room.track;
  timeVote.value=self?.day?'day':'night';
  el('players').replaceChildren(...room.players.map(p=>{
    const li=document.createElement('li');li.textContent=p.name+(p.id===room!.host?' ◆':'')+'  /  '+(p.build?.name??cars[p.car].name)+' · '+tracks.get(p.vote!)?.route.jp+' '+(p.day?'昼':'夜')+(p.ready?' · 準備完了':' · 選択中');return li;
  }));
}
function receive(msg:{type:string;id?:string;room?:RoomState;name?:string;text?:string;message?:string;emote?:boolean;from?:string;payload?:unknown;echo?:number;workerRttMs?:number;serverNow?:number;clientClockAtReceive?:number;serverClockAtReceive?:number}){
  if(msg.type==='hello') id=msg.id!;
  if(msg.type==='rtc-signal'&&msg.from)void receiveSignal(msg.from,msg.payload);
  if(typeof msg.workerRttMs==='number'&&Number.isFinite(msg.workerRttMs)){serverRttMs=clamp(msg.workerRttMs,1,10000);wsRtts.add(serverRttMs);wsRttAt=performance.now();}
  if(msg.type==='error'){
    el('room-error').textContent=msg.message!;
    waitingForRoomStart=false;window.clearTimeout(roomStartTimer);
    const start=el<HTMLButtonElement>('start-room');start.disabled=!room||room.host!==id||room.players.length<2;start.textContent='レースを開始 ↗';
  }
  if(msg.type==='left'){room=undefined;closeAllPeers();lastPhase='lobby';updateLobby();if(mode==='online')setMode('menu');if(pendingInviteRoom){const code=pendingInviteRoom;pendingInviteRoom=undefined;joinInvitedRoom(code);}}
  if(msg.type==='chat'){
    const log=el('chat-log'),line=document.createElement('div');
    line.textContent=msg.name+'  '+msg.text;log.append(line);
    while(log.childElementCount>50)log.firstElementChild?.remove();
    log.scrollTop=log.scrollHeight;
    if(mode==='online'&&!roomDialog.open)toast(line.textContent);
  }
  if(msg.type==='challenge'){
    const caption=el<HTMLElement>('challenge-caption');caption.hidden=false;caption.textContent=(msg.name||'挑戦者')+'　挑戦者参上！';
    caption.style.animation='none';void caption.offsetHeight;caption.style.animation='';
    window.setTimeout(()=>{caption.hidden=true;},4500);
  }
  if(!msg.room) return;
  const previousPhase=room?.phase;
  const newRaceStart=!!room&&msg.room.start!==room.start&&['countdown','race'].includes(msg.room.phase);
  if(newRaceStart){history.clear();for(const continuity of remoteContinuity.values())continuity.clear();for(const link of peerLinks.values()){link.poses.clear();link.rtts.clear();link.rttAt=0;}}
  const receivedAt=performance.now();
  if(typeof msg.clientClockAtReceive==='number'&&Number.isFinite(msg.clientClockAtReceive)&&typeof msg.serverClockAtReceive==='number'&&Number.isFinite(msg.serverClockAtReceive)){
    const serverAtNow=msg.serverClockAtReceive+Math.max(0,Date.now()-msg.clientClockAtReceive);
    const estimate=serverAtNow-Date.now();
    serverClockOffset=hasServerClock?serverClockOffset*.72+estimate*.28:estimate;
    hasServerClock=true;
  }else if(typeof msg.serverNow==='number'&&Number.isFinite(msg.serverNow)){
    const estimate=msg.serverNow-Date.now()+Math.min(500,Math.max(0,(msg.workerRttMs??0)/2));
    serverClockOffset=hasServerClock?serverClockOffset*.72+estimate*.28:estimate;
    hasServerClock=true;
  }
  if(room&&msg.room.start===room.start&&((onlinePhaseRank[msg.room.phase]??0)<(onlinePhaseRank[room.phase]??0)||((onlinePhaseRank[msg.room.phase]??0)===(onlinePhaseRank[room.phase]??0)&&msg.room.tick<room.tick)))return;
  room=msg.room;
  if(room.phase==='lobby'&&mode==='menu'&&onlinePreferred){
    roomDialog.close();el('room-open').hidden=false;wizard.showCar();
  }
  if(room.phase==='lobby'&&mode==='menu'&&onlinePreferred){
    roomDialog.close();el('room-open').hidden=false;wizard.showCar();
  }
  if(room.startAt&&['arming','countdown','race'].includes(room.phase)&&Date.now()+serverClockOffset<room.startAt+1000)
    armCountdownDisplay(room.startAt,Date.now()+serverClockOffset);
  reconcilePeers();
  if(room.phase==='countdown'||room.phase==='race'||room.phase==='results'){
    waitingForRoomStart=false;window.clearTimeout(roomStartTimer);
  }
  if((previousPhase==='preparing'||previousPhase==='syncing'||previousPhase==='arming'||previousPhase==='countdown')&&room.phase==='lobby'){
    waitingForRoomStart=false;window.clearTimeout(roomStartTimer);onlinePreparedFor=0;onlinePrepareInFlight=0;
    el('startup-status').hidden=true;el('room-error').textContent='端末準備または通信同期がタイムアウトしました。全員の接続を確認して再度お試しください。';
    if(mode==='online'){setMode('menu');if(!roomDialog.open)roomDialog.showModal();}
  }
  syncTime=performance.now();syncTick=room.tick;
  if(msg.type==='room'||lastPhase!==room.phase)updateLobby();
  if(['preparing','syncing','arming','countdown','race'].includes(room.phase)&&mode!=='online'){
    day.value=room.day?'day':'night';day.dispatchEvent(new Event('change'));
    releaseGaragePreview();el('startup-status').hidden=false;el('startup-status').querySelector('span')!.textContent='オンラインレースを準備しています…';
    hideResults();roomDialog.close();setTrack(tracks.get(room.track)!);setMode('online');weather(!!room.wet,room.seed??0);
    history.clear();for(const continuity of remoteContinuity.values())continuity.clear();predictionSeq=0;predictionPoseTick=0;localPrediction=undefined;localDraw=undefined;lights=true;simulationAccumulator=0;
  }
  if(mode==='online') {
    ensurePhysicsWorker();
    const serverNow=Date.now()+serverClockOffset;
    const raceStartAtPerf=room.startAt?epochToPerformanceStart(room.startAt,serverNow,receivedAt):0;
    physicsWorker?.postMessage({type:'room',id,room,raceStartAtPerf});
    if(room.phase==='preparing'||room.phase==='syncing'||room.phase==='arming'){
      const key=room.prepareDeadlineAt??room.start;
      el('startup-status').hidden=false;
      el('startup-status').querySelector('span')!.textContent=room.phase==='preparing'?'全車の端末準備を確認しています…':room.phase==='syncing'?'全車の通信を同期しています…':'全車の画面表示を同期しています…';
      sendDisplayReadyIfReady();
      if(onlinePreparedFor!==key&&onlinePrepareInFlight!==key){
        onlinePrepareInFlight=key;
        void ensureRenderer().then(result=>{
          if(room?.prepareDeadlineAt!==key||mode!=='online')return;
          onlinePrepareInFlight=0;
          if(!result){send({type:'ready-fail'});return;}
          ensurePhysicsWorker();onlinePreparedFor=key;
          lastReadySentAt=0;
          sendRoomHandshake();
          sendDisplayReadyIfReady();
        });
      }else if(onlinePreparedFor===key)sendRoomHandshake();
    }else if(room.phase==='countdown'||room.phase==='race'){
      el('startup-status').querySelector('span')!.textContent='スタート時刻に同期しています…';
      el('startup-status').hidden=room.phase!=='countdown'||!room.startAt||Date.now()+serverClockOffset>=room.startAt-3000;
      if(room.prepareDeadlineAt){onlinePreparedFor=room.prepareDeadlineAt;sendRoomHandshake();}
    }
    reactions={...room.reactions};
    for(const p of [...room.players].sort((a,b)=>Number(a.id===id)-Number(b.id===id))) {
      if(p.id===id){
        if(!physicsWorker){localPrediction={...p.state};if(!localDraw)localDraw={...p.state};}
      }else{
        let timeline=history.get(p.id);if(!timeline){timeline=new RemoteSnapshotBuffer();history.set(p.id,timeline);}
        timeline.push({tick:room.tick,state:p.state,receivedAt:performance.now()});
      }
    }
    if(room.phase==='results')showResults(room.players);
  }
  lastPhase=room.phase;
}
const keys=new Set<string>(), touch=new Map<number,string>();
let pendingGearUp=false,pendingGearDown=false,padGearUp=false,padGearDown=false,touchSteer=0;
let lastTouchSteer=0,lastTouchSteerAt=performance.now(),touchSteerRate=0;
let lastRawSteer=0,lastRawSteerAt=performance.now(),rawSteerRate=0;
const bound=['ArrowUp','ArrowDown','ArrowLeft','ArrowRight','KeyX','KeyW','KeyA','KeyS','KeyD','KeyQ','KeyE','KeyC','KeyP','Escape','Enter'];
window.addEventListener('keydown',e=>{
  if(mode==='menu'||roomDialog.open||resultsDialog.open||info.open||settingsDialog.open||el<HTMLDialogElement>('account-dialog').open||!bound.includes(e.code))return;
  e.preventDefault();keys.add(e.code);
  if(mode==='solo')sendSoloInput();
  if(e.repeat)return;
  if(transmission.value==='manual'&&e.code==='KeyE')pendingGearUp=true;
  if(transmission.value==='manual'&&e.code==='KeyQ')pendingGearDown=true;
  if(e.code==='KeyH')lights=!lights;
  if(e.code==='KeyC'&&renderer)renderer.cameraMode=(renderer.cameraMode+1)%3;
  if(e.code==='KeyP'){
    quality.selectedIndex=(quality.selectedIndex+1)%quality.length;
    quality.dispatchEvent(new Event('change'));
    toast(quality.selectedOptions[0].text);
  }
  if(e.code==='Escape')void exitRace();
  if(e.code==='Enter'&&mode==='online'){
    showLobby(); el<HTMLInputElement>('chat-input').focus();keys.clear();
  }
});
window.addEventListener('keyup',e=>{keys.delete(e.code);if(mode==='solo')sendSoloInput();});
function clearControls(){
  keys.clear();touch.clear();touchSteer=0;buttonSteerValue=0;pendingGearUp=pendingGearDown=false;padGearUp=padGearDown=false;
  lastTouchSteer=0;lastTouchSteerAt=performance.now();touchSteerRate=0;
  lastRawSteer=0;lastRawSteerAt=lastTouchSteerAt;rawSteerRate=0;
  const pad=el<HTMLElement>('steering-pad');pad.style.setProperty('--steer','0%');pad.setAttribute('aria-valuenow','0');
  document.querySelectorAll('#hud .pressed').forEach(b=>b.classList.remove('pressed'));
  if(mode==='solo')sendSoloInput();
}
function resetNetworkMeasurements(){wsRtts.clear();wsRttAt=0;for(const link of peerLinks.values()){link.rtts.clear();link.rttAt=0;link.lastProbeSent=0;link.poses.clear();}}
window.addEventListener('blur',()=>{clearControls();resetNetworkMeasurements();});
window.addEventListener('focus',()=>{lastPeerSend=0;});
document.addEventListener('visibilitychange',()=>{if(document.hidden){clearControls();resetNetworkMeasurements();}else{simulationFrame=performance.now();simulationAccumulator=0;lastPeerSend=0;}});
document.addEventListener('selectstart',event=>{if(matchMedia('(pointer:coarse)').matches)event.preventDefault();});
window.addEventListener('dblclick',event=>{if(matchMedia('(pointer:coarse)').matches)event.preventDefault();},{passive:false});
window.addEventListener('gesturestart',event=>{if(matchMedia('(pointer:coarse)').matches)event.preventDefault();},{passive:false});
const steeringPad=el<HTMLElement>('steering-pad');
function updateTouchSteering(event:PointerEvent){
  const bounds=steeringPad.getBoundingClientRect();
  const samples=event.getCoalescedEvents?.()??[event];
  let eventPeakRate=0;
  for(const sample of samples){
    const next=clamp((sample.clientX-bounds.left)/bounds.width*2-1,-1,1);
    const sampleAt=sample.timeStamp||performance.now();
    const dt=(sampleAt-lastTouchSteerAt)/1000;
    if(dt>.0005){
      const instantaneous=Math.abs(next-lastTouchSteer)/dt;
      eventPeakRate=Math.max(eventPeakRate,instantaneous);
    }
    lastTouchSteer=next;lastTouchSteerAt=sampleAt;touchSteer=next;
  }
  // Keep the fastest segment from this actual gesture. Letting it decay while
  // the finger is stationary would change steering under a held input.
  if(eventPeakRate>0)touchSteerRate=eventPeakRate;
  steeringPad.style.setProperty('--steer',`${touchSteer*42}%`);
  steeringPad.setAttribute('aria-valuenow',String(Math.round(touchSteer*100)));
  if(mode==='solo')sendSoloInput();
}
steeringPad.onpointerdown=event=>{event.preventDefault();steeringPad.setPointerCapture(event.pointerId);steeringPad.classList.add('pressed');updateTouchSteering(event);};
steeringPad.onpointermove=event=>{if(steeringPad.hasPointerCapture(event.pointerId))updateTouchSteering(event);};
const releaseSteering=()=>{touchSteer=0;touchSteerRate=0;steeringPad.classList.remove('pressed');steeringPad.style.setProperty('--steer','0%');steeringPad.setAttribute('aria-valuenow','0');if(mode==='solo')sendSoloInput();};
steeringPad.onpointerup=releaseSteering;steeringPad.onpointercancel=releaseSteering;steeringPad.onlostpointercapture=releaseSteering;
steeringPad.onkeydown=event=>{if(event.key==='ArrowLeft'||event.key==='ArrowRight'){event.preventDefault();steeringPad.classList.add('pressed');touchSteer=event.key==='ArrowLeft'?-1:1;steeringPad.style.setProperty('--steer',`${touchSteer*42}%`);steeringPad.setAttribute('aria-valuenow',String(touchSteer*100));if(mode==='solo')sendSoloInput();}};
steeringPad.onkeyup=event=>{if(event.key==='ArrowLeft'||event.key==='ArrowRight')releaseSteering();};
for(const button of document.querySelectorAll<HTMLButtonElement>('#touch button,#gear-controls button')){
  const release=(pointerId:number)=>{
    touch.delete(pointerId);
    button.classList.toggle('pressed',button.hasAttribute('data-pulse')?false:[...touch.values()].includes(button.dataset.key!));
    if(mode==='solo')sendSoloInput();
  };
  button.onpointerdown=e=>{
    e.preventDefault();button.setPointerCapture(e.pointerId);button.classList.add('pressed');
    if(button.hasAttribute('data-pulse')){
      if(transmission.value==='manual'&&button.dataset.key==='shiftUp')pendingGearUp=true;
      if(transmission.value==='manual'&&button.dataset.key==='shiftDown')pendingGearDown=true;
      if(mode==='solo')sendSoloInput();
      return;
    }
    touch.set(e.pointerId,button.dataset.key!);
    if(mode==='solo')sendSoloInput();
  };
  button.onpointerup=e=>release(e.pointerId);
  button.onpointercancel=e=>release(e.pointerId);
  button.onlostpointercapture=e=>release(e.pointerId);
}
function readInput():Input{
  if (settingsDialog.open) return {...neutral,manual:transmission.value==='manual'};
  const held=(control:string,...codes:string[])=>[...touch.values()].includes(control)||codes.some(code=>keys.has(code));
  // A camera looking down the +Z race axis sees negative local X to screen right.
  const pad=Array.from(navigator.getGamepads?.()??[]).find(p=>p?.mapping==='standard');
  const axis=pad?.axes[0]??0;
  const stick=-Math.sign(axis)*Math.max(0,(Math.abs(axis)-.1)/.9);
  const left=held('left','KeyA','ArrowLeft'),right=held('right','KeyD','ArrowRight');
  const sampleAt=performance.now(),dt=(sampleAt-lastRawSteerAt)/1000;
  const rawSteer=clamp(-touchSteer+Number(left)-Number(right)+stick,-1,1);
  if(dt>.0005){
    const instantaneous=Math.abs(rawSteer-lastRawSteer)/dt;
    rawSteerRate=Math.max(instantaneous,rawSteerRate*Math.exp(-dt/.18));
  }
  lastRawSteer=rawSteer;lastRawSteerAt=sampleAt;
  let steer:number;
  if(steeringMode.value==='buttons'){
    // Digital buttons ramp into a calmer analog range. Fast deliberate presses
    // still get a small sensitivity lift, while the physics curve assist adds
    // only the extra lock needed for the current road bend.
    const sens=sensitivity();
    const buttonTarget=clamp(Number(left)-Number(right),-1,1)*.58;
    const stepped=stepButtonSteering(buttonSteerValue,buttonTarget,dt,sens);
    buttonSteerValue=stepped.value;
    steer=steeringInput(0,false,false,clamp(buttonSteerValue+stick,-1,1),stepped.rate,sens);
  }else{
    buttonSteerValue=0;
    steer=steeringInput(touchSteer,left,right,stick,Math.max(rawSteerRate,touchSteerRate),sensitivity());
  }
  const pedal=held('gas','KeyW','ArrowUp')?(keys.has('KeyX')?.52:1):0;
  const upNow=!!pad?.buttons[3]?.pressed,downNow=!!pad?.buttons[2]?.pressed;
  const gearUp=pendingGearUp||(upNow&&!padGearUp),gearDown=pendingGearDown||(downNow&&!padGearDown);
  pendingGearUp=pendingGearDown=false;padGearUp=upNow;padGearDown=downNow;
  return {gas:Math.max(pedal,pad?.buttons[7]?.value??0),
    brake:Math.max(Number(held('brake','KeyS','ArrowDown')),pad?.buttons[6]?.value??0),
    steer,
    lights:true,
    manual:transmission.value==='manual',gearUp:transmission.value==='manual'&&gearUp,gearDown:transmission.value==='manual'&&gearDown};
}
function sendSoloInput(){
  if(mode!=='solo'||!soloWorker)return;
  const input=readInput(),signature=JSON.stringify(input);
  if(signature===soloInputSignature)return;
  soloInputSignature=signature;soloWorker.postMessage({type:'input',input});
}
function interpolate(a:State,b:State,t:number):State {
  const out={...b};
  for(const k of ['s','direction','offset','speed','slip','steer','rpm','roll','pitch','heave','bounce','impact','shiftCooldown'] as const)out[k]=a[k]+(b[k]-a[k])*t;
  out.yaw=a.yaw+angleDifference(a.yaw,b.yaw)*t;
  return out;
}
function remoteState(p:Driver,now:number) {
  const state=history.get(p.id)?.sampleLive(now,REMOTE_PREDICTION_LIMIT_SECONDS,track.route.width/2-1,track.closed?Infinity:track.length-2,
    (previous,age,anchor)=>stepRemoteMotion(previous,track,effectiveCar(p.car,p.build),wet,age,anchor));
  return state??p.state;
}
function remoteVisualState(p:Driver,tick:number,dt:number,now:number){
  const peer=peerState(p,tick),source=peer?'peer':'websocket',candidate=peer??remoteState(p,now);
  let continuity=remoteContinuity.get(p.id);if(!continuity){continuity=new RemoteRenderContinuity();remoteContinuity.set(p.id,continuity);}
  const state=continuity.update(candidate,source,dt);
  if(netDebug){
    const sample=remoteRenderDiagnostic(p.id,state.s);
    const now=performance.now(),gap=sample.lastAt?now-sample.lastAt:0,delta=state.s-sample.lastS,lateralDelta=state.offset-sample.lastOffset,roadMovement=Math.hypot(delta,lateralDelta);
    if(continuity.isTransitioning)sample.transitionFrames++;
    if(peer){const poses=peerLinks.get(p.id)?.poses,info=poses?.latestSampleInfo;if(info){if(sample.lastSampleTargetTick!==null){sample.sampleTargetDeltas.push(info.targetTick-sample.lastSampleTargetTick);if(sample.sampleTargetDeltas.length>600)sample.sampleTargetDeltas.shift();}sample.lastSampleTargetTick=info.targetTick;sample.sampleGapTicks.push(info.upperTick-info.lowerTick);sample.sampleInterpolationFractions.push(info.fraction);sample.sampleModes[info.mode]=(sample.sampleModes[info.mode]??0)+1;if(sample.sampleGapTicks.length>600)sample.sampleGapTicks.shift();if(sample.sampleInterpolationFractions.length>600)sample.sampleInterpolationFractions.shift();}if(sample.lastRawPeerS!==null){sample.rawPeerStepMeters.push(Math.hypot(peer.s-sample.lastRawPeerS,peer.offset-(sample.lastRawPeerOffset??peer.offset)));if(sample.rawPeerStepMeters.length>600)sample.rawPeerStepMeters.shift();}sample.lastRawPeerS=peer.s;sample.lastRawPeerOffset=peer.offset;}
    const latestPeer=peerLinks.get(p.id)?.poses.latestState;
    const latestPeerMovement=peer&&latestPeer&&sample.lastLatestPeerS!==null?Math.hypot(latestPeer.s-sample.lastLatestPeerS,latestPeer.offset-(sample.lastLatestPeerOffset??latestPeer.offset)):0;
    if(peer&&latestPeer){sample.peerLagMeters.push(latestPeer.s-state.s);if(sample.peerLagMeters.length>600)sample.peerLagMeters.shift();sample.lastLatestPeerS=latestPeer.s;sample.lastLatestPeerOffset=latestPeer.offset;}
    sample.frames++;if(source==='peer')sample.peerFrames++;else sample.websocketFrames++;
    if(source==='websocket'){sample.websocketBufferTicks.push(history.get(p.id)?.bufferTicks??0);if(sample.websocketBufferTicks.length>600)sample.websocketBufferTicks.shift();}
    if(state.impact>.05)sample.impactFrames++;
    if(gap>0){sample.gaps.push(gap);if(sample.gaps.length>600)sample.gaps.shift();sample.maxGapMs=Math.max(sample.maxGapMs,gap);if(state.speed>8){sample.activeFrames++;sample.peerStepMeters.push(roadMovement);if(sample.peerStepMeters.length>600)sample.peerStepMeters.shift();if(roadMovement<.005){sample.nearZeroMovementFrames++;sample.nearZeroRun++;sample.nearZeroRunMax=Math.max(sample.nearZeroRunMax,sample.nearZeroRun);if(latestPeerMovement>.01)sample.nearZeroWhileLatestAdvancing++;if(continuity.isTransitioning)sample.transitionNearZeroFrames++;if(peer){const info=peerLinks.get(p.id)?.poses.latestSampleInfo,latest=peerLinks.get(p.id)?.poses.latestState;if(info&&latest){sample.sampleFreezeTrace.push({targetTick:info.targetTick,lowerTick:info.lowerTick,upperTick:info.upperTick,fraction:info.fraction,mode:info.mode,bufferTicks:info.bufferTicks,lowerS:info.lowerS,upperS:info.upperS,lowerOffset:info.lowerOffset,upperOffset:info.upperOffset,sampledS:peer.s,sampledOffset:peer.offset,latestTick:peerLinks.get(p.id)?.poses.latestSampleInfo?.upperTick??info.upperTick,latestS:latest.s,latestOffset:latest.offset});if(sample.sampleFreezeTrace.length>24)sample.sampleFreezeTrace.shift();}}}else sample.nearZeroRun=0;if(roadMovement<Math.max(.015,state.speed*gap/1000*.08)){sample.stalledFrames++;if(state.impact>.05)sample.stalledWithImpact++;}}else sample.nearZeroRun=0;if(delta<-.03)sample.reverseFrames++;if(delta>0)sample.forwardMeters+=delta;}
    sample.lastAt=now;sample.lastS=state.s;sample.lastOffset=state.offset;
  }
  return state;
}
function advanceSimulation(now=performance.now()){
  const elapsed=clamp((now-simulationFrame)/1000,0,.1);simulationFrame=now;
  if(mode==='online'){
    simulationAccumulator=0;
    const raceClockReached=room?.phase==='countdown'&&!!room.startAt&&Date.now()+serverClockOffset>=room.startAt;
    if((room?.phase==='race'||raceClockReached)&&physicsWorker&&document.visibilityState!=='hidden'){
      const input=readInput(),signature=JSON.stringify(input);
      if(signature!==onlineInputSignature){onlineInputSignature=signature;physicsWorker.postMessage({type:'controls',input});}
    }
    return;
  }
  if(mode==='solo'){
    sendSoloInput();
    return;
  }
  if(mode==='menu'||document.visibilityState==='hidden'){simulationAccumulator=0;return;}
  simulationAccumulator=0;
}
// Solo simulation and online control sampling stay outside requestAnimationFrame.
window.setInterval(()=>advanceSimulation(),8);
window.setInterval(sendDisplayReadyIfReady,400);
function drawHud(drivers:Driver[],local:Driver,tick:number) {
  const state=local.state, sorted=ranked(drivers);
  const index=sorted.findIndex(d=>d.id===local.id);
  const rival=index>0 ? sorted[index-1] : sorted[1];
  el('position').textContent=(index+1)+' / '+drivers.length;
  el('clock').textContent=seconds(state.finish||tick);
  el('gap').textContent=rival?Math.round(Math.abs(rival.state.s-state.s))+' m':'—';
  el('rival-label').textContent=index===0 ? 'BEHIND' : 'AHEAD';
  el('gear').textContent=String(state.gear);
  el('transmission-label').textContent=transmission.value==='manual'?'MT':'AT';
  el('speed').textContent=String(Math.round(state.speed*3.6)).padStart(3,'0');
  el('needle').style.transform='rotate('+(-132+clamp(state.rpm/9000,0,1)*264)+'deg)';
  el('progress').style.width=clamp(state.s/finishDistance(track)*100,0,100)+'%';
  const remaining=Math.max(0,finishDistance(track)-state.s);
  el('distance-left').textContent=(remaining>=1000?(remaining/1000).toFixed(1)+' km':Math.ceil(remaining)+' m');
  const startAt=mode==='online'?room?.startAt:soloRaceStartAt;
  const countdown=countdownLabel(mode==='online'?Date.now()+serverClockOffset:Date.now(),startAt??0);
  const synchronizing=mode==='online'&&(room?.phase==='preparing'||room?.phase==='syncing');
  const countElement=el<HTMLElement>('count');
  const awaitingStartClock=!!startAt&&(mode==='solo'||room?.phase==='arming'||room?.phase==='countdown')&&Date.now()+(mode==='online'?serverClockOffset:0)<startAt-3000;
  if(awaitingStartClock){el('startup-status').querySelector('span')!.textContent='スタート時刻に同期しています…';el('startup-status').hidden=false;}
  else if(mode==='solo'||room?.phase==='arming'||room?.phase==='countdown'||room?.phase==='race')el('startup-status').hidden=true;
  const countdownAnimating=countElement.classList.contains('wall-clock-countdown')&&startAt===countdownDisplayStartAt&&Date.now()+(mode==='online'?serverClockOffset:0)<=countdownDisplayStartAt+1000;
  if(synchronizing){countdownDisplayStartAt=0;countElement.classList.remove('wall-clock-countdown');countElement.textContent='SYNC';}
  else if(countdownAnimating){/* Compositor-timed labels continue while the main thread is busy rendering. */}
  else{countElement.classList.remove('wall-clock-countdown');countElement.textContent=countdown||(state.finish&&!finishOpen?'FINISH':'');}
  ink.clearRect(0,0,map.width,map.height);
  ink.lineJoin='round';ink.lineCap='round';ink.lineWidth=4;ink.strokeStyle='#b2beca93';
  ink.beginPath();
  track.points.forEach((p,i)=>{if(i%4&&i!==track.points.length-1)return;const [x,y]=mapPoint(p);if(i)ink.lineTo(x,y);else ink.moveTo(x,y);});
  ink.stroke();
  for(const d of drivers){
    const [x,y]=mapPoint(track.at(d.state.s));
    ink.beginPath();ink.fillStyle=d.id===local.id?'#ff804f':'#7ddcf1';
    ink.arc(x,y,d.id===local.id?4.4:3,0,Math.PI*2);ink.fill();
  }
}
const menuDriver:Driver={id:'showroom',name:'YOU',car:0,slot:0,ack:0,state:spawn()};
function renderFrame(now:number) {
  requestAnimationFrame(renderFrame);
  if(rawFrame){const interval=now-rawFrame;if(interval>3&&interval<40)displayMs=Math.min(1000/60,interval<displayMs?displayMs*.8+interval*.2:displayMs*.999+interval*.001);}rawFrame=now;
  const cap=Number(fpsTarget.value),period=1000/Math.max(1,cap);
  if(!frameDue||now-frameDue>period*3)frameDue=now;
  if(now+.45<frameDue)return;
  frameDue+=period;

  const dt=clamp((now-lastFrame)/1000,0,.25);lastFrame=now;
  let local:Driver|undefined, drivers:Driver[]=[], tick=0;
  if(mode==='menu'){
    menuDriver.car=car;
    menuDriver.state.s=(track.route.environment==='bay'?track.length*.39:track.route.environment==='port'?track.length*.79:30)+Math.sin(now*.00023)*1.4;
    menuDriver.state.offset=-1.04;menuDriver.state.yaw=-.056;
    local=menuDriver;drivers=[local];
  }else{
    if(mode==='solo'){drivers=soloDrivers;local=soloDrivers[0];tick=soloTick;}
    if(mode==='online'&&room){
      const expected=syncTick+clamp((now-syncTime)/1000*60,0,36);
      tick=(room.phase==='results'?room.tick:expected)-room.start;
      if(localPrediction&&localDraw)localDraw=interpolate(localDraw,localPrediction,1-Math.exp(-dt*8));
      drivers=room.players.map(p=>({...p,state:p.id===id?localDraw??p.state:remoteVisualState(p,expected,dt,now)}));
      local=drivers.find(p=>p.id===id);
    }
  }
  if(!local)return;
  if(mode!=='menu'&&now-uiClock>32){uiClock=now;drawHud(drivers,local,tick);}
  audio.update(local.state,mode!=='menu',effectiveCar(local.car,local.build));
  const roadUsers=mode==='menu'?drivers:drivers.concat(traffic(track,seed,tick,local.state.s,265,reactions));
  const preparing=mode==='online'&&!!room&&['preparing','syncing','arming'].includes(room.phase);
  if(mode!=='menu'&&!preparing)renderer?.draw(roadUsers,local,false,now,dt,displayMs);
}
requestAnimationFrame(renderFrame);
