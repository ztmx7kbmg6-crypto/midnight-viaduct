import {clamp,STEP} from '../shared/physics.js';
import type {State} from '../shared/physics.js';

/** Compact, fixed-size P2P pose. P2P poses are cosmetic hints; the Worker remains authoritative. */
const BYTES=36;
const SCALE=100;
const PROBE_MAGIC=0xa7;
export const PEER_POSE_SEND_INTERVAL_MS=25;
export const WEBSOCKET_RENDER_BUFFER_MAX_TICKS=9;
export const REMOTE_GAP_MAX_SECONDS=.8;
// A lost burst also includes the normal send interval and arrival jitter.
export const REMOTE_PREDICTION_LIMIT_SECONDS=REMOTE_GAP_MAX_SECONDS+.2;
const REMOTE_GAP_THRESHOLD_MS=180,REMOTE_RECOVERY_MS=350,REMOTE_MAX_RECOVERY_MS=3000;
export type RemoteStepPredictor=(state:State,age:number,anchor:State)=>State;
type RoomSnapshot={tick:number;state:State;receivedAt:number};
type RemoteRecovery={after:RoomSnapshot;state:State;longitudinalMs:number};
export function peerRetryDelayMs(attempt:number){return Math.min(30_000,750*2**clamp(Math.floor(attempt)-1,0,6));}
export interface PeerPose {tick:number;state:State;receivedAt:number}
export interface RttProbe {sentAt:number;pong:boolean}
/** Prefer a fresh direct pose stream immediately; only demote it when fresh RTT samples prove it is slower. */
export function shouldUsePeerPose(poseAgeMs:number,p2pRttMs:number|undefined,p2pRttAgeMs:number,wsRttMs:number|undefined,wsRttAgeMs:number,maxPoseAgeMs=260){
  if(!Number.isFinite(poseAgeMs)||poseAgeMs<0||poseAgeMs>maxPoseAgeMs)return false;
  const p2pMeasured=p2pRttMs!==undefined&&Number.isFinite(p2pRttMs)&&p2pRttAgeMs>=0&&p2pRttAgeMs<3500;
  const wsMeasured=wsRttMs!==undefined&&Number.isFinite(wsRttMs)&&wsRttAgeMs>=0&&wsRttAgeMs<2500;
  return !(p2pMeasured&&wsMeasured&&(p2pRttMs as number)>(wsRttMs as number)*1.2);
}
/** Low-quartile rolling RTT rejects event-loop stalls without hiding sustained path degradation. */
export class RttWindow{
  private samples:number[]=[];
  add(value:number){if(!Number.isFinite(value)||value<=0||value>10000)return;this.samples.push(value);if(this.samples.length>10)this.samples.shift();}
  get estimate():number|undefined{
    if(!this.samples.length)return;
    const ordered=[...this.samples].sort((a,b)=>a-b);
    return ordered[Math.floor((ordered.length-1)*.2)];
  }
  get count(){return this.samples.length;}
  clear(){this.samples=[];}
}
export function encodeRttProbe(sentAt:number,pong=false):ArrayBuffer{
  const buffer=new ArrayBuffer(10),view=new DataView(buffer);
  view.setUint8(0,PROBE_MAGIC);view.setUint8(1,pong?1:0);view.setFloat64(2,sentAt,true);return buffer;
}
export function decodeRttProbe(data:ArrayBuffer):RttProbe|null{
  if(data.byteLength!==10)return null;const view=new DataView(data);
  if(view.getUint8(0)!==PROBE_MAGIC||view.getUint8(1)>1)return null;
  const sentAt=view.getFloat64(2,true);return Number.isFinite(sentAt)?{sentAt,pong:view.getUint8(1)===1}:null;
}
export function encodePeerPose(tick:number,state:State):ArrayBuffer{
  const buffer=new ArrayBuffer(BYTES),view=new DataView(buffer);
  view.setUint32(0,tick>>>0,true);
  view.setFloat32(4,state.s,true);view.setFloat32(8,state.offset,true);
  view.setInt16(12,Math.round(state.yaw*SCALE),true);view.setInt16(14,Math.round(state.direction*SCALE),true);
  view.setUint16(16,Math.round(clamp(state.speed,0,180)*100),true);
  view.setInt16(18,Math.round(clamp(state.slip,-90,90)*100),true);
  view.setInt16(20,Math.round(clamp(state.steer,-1,1)*32767),true);
  view.setUint16(22,Math.round(clamp(state.rpm,0,12000)),true);
  view.setInt16(24,Math.round(clamp(state.roll,-1,1)*1000),true);
  view.setInt16(26,Math.round(clamp(state.pitch,-1,1)*1000),true);
  view.setUint16(28,Math.round(clamp(state.slide,0,1)*65535),true);
  view.setUint16(30,Math.round(clamp(state.impact,0,1)*65535),true);
  view.setUint16(32,Math.round(clamp(state.throttle,0,1)*65535),true);
  view.setUint8(34,(state.lights?1:0)|(state.braking?2:0));view.setUint8(35,state.gear);
  return buffer;
}
export function decodePeerPose(data:ArrayBuffer,base:State,receivedAt=performance.now()):PeerPose|null{
  if(data.byteLength!==BYTES)return null;
  const v=new DataView(data),state={...base};
  state.s=v.getFloat32(4,true);state.offset=v.getFloat32(8,true);
  state.yaw=v.getInt16(12,true)/SCALE;state.direction=v.getInt16(14,true)/SCALE;
  state.speed=v.getUint16(16,true)/100;state.slip=v.getInt16(18,true)/100;
  state.steer=v.getInt16(20,true)/32767;state.rpm=v.getUint16(22,true);
  state.roll=v.getInt16(24,true)/1000;state.pitch=v.getInt16(26,true)/1000;
  state.slide=v.getUint16(28,true)/65535;state.impact=v.getUint16(30,true)/65535;
  state.throttle=v.getUint16(32,true)/65535;const flags=v.getUint8(34);
  state.lights=!!(flags&1);state.braking=!!(flags&2);state.gear=v.getUint8(35);
  if(!Number.isFinite(state.s)||!Number.isFinite(state.offset)||!Number.isFinite(state.speed))return null;
  return {tick:v.getUint32(0,true),state,receivedAt};
}

/** Predict the road-relative pose through short server snapshot gaps. */
export function extrapolateRoadState(state:State,seconds:number,maxSeconds=1.5,maxS=Infinity,maxOffset=Infinity):State{
  const dt=clamp(seconds,0,maxSeconds);
  const along=Math.cos(state.direction)*state.speed*dt;
  const lateral=Math.sin(state.direction)*state.speed*dt;
  return {...state,s:Math.min(maxS,state.s+along),offset:clamp(state.offset+lateral,-maxOffset,maxOffset)};
}

/** Arrival-aware fallback timeline for authoritative WebSocket room snapshots. */
export class RemoteSnapshotBuffer{
  private snapshots:Array<{tick:number;state:State;receivedAt:number}>=[];
  private lastArrival=0;
  private lastSampleTick=-Infinity;
  private lastSampleAt=-Infinity;
  private lastSampleNow=-Infinity;
  private lastOutputTick=-Infinity;
  private lastSample:State|undefined;
  private interval=6;
  private arrivalInterval=100;
  private jitter=0;
  private predictionAnchor:{tick:number;state:State;receivedAt:number}|undefined;
  private predictedStates:State[]=[];
  private recoveryPrediction:RemoteRecovery|undefined;
  push(snapshot:{tick:number;state:State;receivedAt:number}){
    const existing=this.snapshots.filter(item=>item.tick===snapshot.tick).at(-1);
    if(existing&&(snapshot.receivedAt<=existing.receivedAt||
      (Math.abs(snapshot.state.s-existing.state.s)<1e-4&&Math.abs(snapshot.state.offset-existing.state.offset)<1e-4&&Math.abs(snapshot.state.direction-existing.state.direction)<1e-4&&Math.abs(snapshot.state.speed-existing.state.speed)<1e-4)))return;
    if(this.lastArrival&&snapshot.receivedAt>this.lastArrival){
      const delta=snapshot.receivedAt-this.lastArrival;
      if(delta<2000){this.arrivalInterval+=(delta-this.arrivalInterval)*.16;this.jitter+=(Math.abs(delta-this.arrivalInterval)-this.jitter)*.14;
        // Keep the WebSocket fallback responsive on high-jitter links while
        // retaining enough history to interpolate the common 100–200 ms gaps.
        const desired=clamp((this.arrivalInterval+this.jitter*1.5)/(1000/60),3,WEBSOCKET_RENDER_BUFFER_MAX_TICKS);this.interval+=clamp(desired-this.interval,-.35,.8);}
      this.lastArrival=snapshot.receivedAt;
    }else if(!this.lastArrival)this.lastArrival=snapshot.receivedAt;
    this.snapshots.push(snapshot);this.snapshots.sort((a,b)=>a.tick-b.tick);
    if(this.snapshots.length>36)this.snapshots.splice(0,this.snapshots.length-28);
  }
  get bufferTicks(){return this.interval;}
  get freshestAt(){return this.snapshots.at(-1)?.receivedAt??0;}
  private predict(snapshot:{tick:number;state:State;receivedAt:number},seconds:number,limit:number,maxOffset:number,maxS:number,step?:RemoteStepPredictor):State{
    const dt=clamp(seconds,0,Math.min(limit,REMOTE_PREDICTION_LIMIT_SECONDS));
    if(!step)return extrapolateRoadState(snapshot.state,dt,limit,maxS,maxOffset);
    if(this.predictionAnchor!==snapshot){this.predictionAnchor=snapshot;this.predictedStates=[snapshot.state];}
    const count=Math.floor(dt/STEP+1e-8);
    while(this.predictedStates.length<=count){
      const age=(this.predictedStates.length-1)*STEP;
      this.predictedStates.push(step(this.predictedStates.at(-1)!,age,snapshot.state));
    }
    const state=this.predictedStates[count],remainder=Math.max(0,dt-count*STEP);
    // The fixed simulation supplies the whole steps; interpolate only the
    // fraction of a step so rendering is independent of the display rate.
    return extrapolateRoadState(state,remainder,STEP,maxS,maxOffset);
  }
  private recover(sampled:State,recovery:RemoteRecovery,at:number,maxOffset:number,maxS:number):State{
    const age=at-recovery.after.receivedAt;
    if(age<0)return sampled;
    const fade=(duration:number)=>{const t=clamp(age/duration,0,1);return 1-t*t*(3-2*t);};
    const predicted=recovery.state,authoritative=recovery.after.state,weight=fade(REMOTE_RECOVERY_MS),out={...sampled};
    out.s+=(predicted.s-authoritative.s)*fade(recovery.longitudinalMs);
    for(const key of ['offset','speed','slip','steer','rpm','roll','pitch','heave','bounce','slide','throttle'] as const)out[key]+=(predicted[key]-authoritative[key])*weight;
    for(const key of ['direction','yaw'] as const){const d=((predicted[key]-authoritative[key]+Math.PI)%(Math.PI*2)+Math.PI*2)%(Math.PI*2)-Math.PI;out[key]+=d*weight;}
    return {...out,offset:clamp(out.offset,-maxOffset,maxOffset),s:Math.min(maxS,out.s),speed:Math.max(0,out.speed)};
  }
  private remember(state:State,targetTick:number,allowReverseCorrection=false){
    if(!this.lastSample){this.lastSample=state;this.lastOutputTick=targetTick;return state;}
    let s=state.s;
    if(Math.cos(state.direction)>=0){
      const elapsedTicks=Math.max(0,targetTick-this.lastOutputTick),maxAdvance=(Math.max(state.speed,this.lastSample.speed)+3)*elapsedTicks/60;
      // A car that actually stopped during an outage may be behind its
      // predicted position. Permit a slow correction instead of pinning it
      // forever ahead of the authoritative vehicle.
      const retreat=allowReverseCorrection?6*elapsedTicks/60:0;
      s=clamp(s,this.lastSample.s-retreat,this.lastSample.s+maxAdvance);
    }
    const out=s===state.s?state:{...state,s};
    this.lastSample=out;this.lastOutputTick=targetTick;return out;
  }
  sample(tick:number,maxExtrapolationSeconds=1.5,maxOffset=Infinity,maxS=Infinity):State|undefined{
    if(!this.snapshots.length)return;
    const target=this.lastSampleTick=Math.max(this.lastSampleTick,tick-this.interval);
    const i=this.snapshots.findIndex(item=>item.tick>=target);
    if(i===0)return this.remember(this.snapshots[0].state,target);
    if(i<0){const last=this.snapshots.at(-1)!,dt=clamp((target-last.tick)/(1000/60),0,maxExtrapolationSeconds);
      return this.remember(extrapolateRoadState(last.state,dt,maxExtrapolationSeconds,maxS,maxOffset),target);}
    const a=this.snapshots[i-1],b=this.snapshots[i],f=clamp((target-a.tick)/Math.max(1,b.tick-a.tick),0,1),out={...b.state};
    for(const key of ['s','offset','direction','speed','slip','steer','rpm','roll','pitch','heave','bounce','impact','railCooldown','panel','damage','heat','slide','throttle','shiftCooldown','finish'] as const)out[key]=a.state[key]+(b.state[key]-a.state[key])*f;
    const angle=(from:number,to:number)=>{const d=((to-from+Math.PI)%(Math.PI*2)+Math.PI*2)%(Math.PI*2)-Math.PI;return from+d*f;};
    out.yaw=angle(a.state.yaw,b.state.yaw);out.dents=[...b.state.dents];
    return this.remember(out,target);
  }
  sampleLive(now:number,maxExtrapolationSeconds=REMOTE_PREDICTION_LIMIT_SECONDS,maxOffset=Infinity,maxS=Infinity,step?:RemoteStepPredictor):State|undefined{
    if(!this.snapshots.length)return;
    // Drive WebSocket rendering on a jitter-buffered arrival timeline. The
    // D1/Worker tick epoch can drift from the local clock and snapshots may
    // arrive in bursts; arrival-time interpolation keeps the rendered car
    // moving between authoritative updates.
    const delay=this.interval*(1000/60),desired=now-delay,frameMs=now-this.lastSampleNow;
    // A growing jitter buffer must slow the playback clock gently, never
    // pause it while the desired delay catches up with the last frame.
    const targetAt=this.lastSampleAt=Number.isFinite(this.lastSampleNow)&&frameMs>=0&&frameMs<500
      ?clamp(desired,this.lastSampleAt+frameMs*.85,this.lastSampleAt+frameMs*1.15):Math.max(this.lastSampleAt,desired);
    this.lastSampleNow=now;
    const renderTick=now*60/1000;
    const timeline=[...this.snapshots].sort((a,b)=>a.receivedAt-b.receivedAt);
    if(targetAt<=timeline[0].receivedAt)return this.remember(timeline[0].state,renderTick);
    const i=timeline.findIndex(item=>item.receivedAt>=targetAt);
    let sampled:State;
    if(i>0){
      const a=timeline[i-1],b=timeline[i],gap=b.receivedAt-a.receivedAt;
      if(gap>REMOTE_GAP_THRESHOLD_MS&&targetAt<b.receivedAt){
        // A late packet must not turn the entire missing interval into a
        // slow interpolation from its old endpoint. Keep simulating through it.
        sampled=this.predict(a,(targetAt-a.receivedAt)/1000,maxExtrapolationSeconds,maxOffset,maxS,step);
      }else{
        const f=clamp((targetAt-a.receivedAt)/Math.max(1,gap),0,1),out={...b.state};
        for(const key of ['s','offset','direction','speed','slip','steer','rpm','roll','pitch','heave','bounce','impact','railCooldown','panel','damage','heat','slide','throttle','shiftCooldown','finish'] as const)out[key]=a.state[key]+(b.state[key]-a.state[key])*f;
        const angle=(from:number,to:number)=>{const d=((to-from+Math.PI)%(Math.PI*2)+Math.PI*2)%(Math.PI*2)-Math.PI;return from+d*f;};
        out.yaw=angle(a.state.yaw,b.state.yaw);out.dents=[...b.state.dents];sampled=out;
      }
    }else{
      const last=timeline.at(-1)!;
      sampled=this.predict(last,(targetAt-last.receivedAt)/1000,maxExtrapolationSeconds,maxOffset,maxS,step);
    }
    // When a stream resumes, carry the prediction error forward and remove it
    // over a short interval. This keeps the first recovered packet continuous.
    for(let j=timeline.length-1;j>0;j--){
      const a=timeline[j-1],b=timeline[j],age=targetAt-b.receivedAt;
      if(age<0||age>=REMOTE_MAX_RECOVERY_MS||b.receivedAt-a.receivedAt<=REMOTE_GAP_THRESHOLD_MS)continue;
      if(!this.recoveryPrediction||b.receivedAt>this.recoveryPrediction.after.receivedAt){
        let predicted=this.predict(a,(b.receivedAt-a.receivedAt)/1000,maxExtrapolationSeconds,maxOffset,maxS,step);
        if(this.recoveryPrediction)predicted=this.recover(predicted,this.recoveryPrediction,b.receivedAt,maxOffset,maxS);
        // Spread distance error over enough time that recovering from an
        // overprediction does not make a moving car appear to stop.
        const longitudinalMs=clamp(1500*Math.abs(predicted.s-b.state.s)/Math.max(4,b.state.speed*.20),REMOTE_RECOVERY_MS,REMOTE_MAX_RECOVERY_MS);
        this.recoveryPrediction={after:b,state:predicted,longitudinalMs};
      }
      break;
    }
    // Keep the correction even after the old gap snapshots leave the ring.
    if(this.recoveryPrediction)sampled=this.recover(sampled,this.recoveryPrediction,targetAt,maxOffset,maxS);
    return this.remember(sampled,renderTick,!!this.recoveryPrediction&&this.recoveryPrediction.after.state.speed<3);
  }
  clear(){this.snapshots=[];this.lastArrival=0;this.lastSampleTick=-Infinity;this.lastSampleAt=-Infinity;this.lastSampleNow=-Infinity;this.lastOutputTick=-Infinity;this.lastSample=undefined;this.interval=6;this.arrivalInterval=100;this.jitter=0;this.predictionAnchor=undefined;this.predictedStates=[];this.recoveryPrediction=undefined;}
}

/** Avoid a visible snap when a peer changes between direct RTC and server snapshots. */
export class RemoteRenderContinuity{
  private state:State|undefined;
  private source='';
  private transitioning=false;
  get isTransitioning(){return this.transitioning;}
  update(next:State,source:string,elapsedSeconds:number):State{
    if(this.state&&this.source!==source)this.transitioning=true;
    let out=next;
    if(this.state&&this.transitioning){
      const dt=clamp(elapsedSeconds,0,.12),alpha=1-Math.exp(-dt*8),from=this.state;
      out={...next};
      for(const key of ['s','offset','direction','speed','slip','steer','rpm','roll','pitch','heave','bounce','impact','railCooldown','panel','damage','heat','slide','throttle','shiftCooldown','finish'] as const)out[key]=from[key]+(next[key]-from[key])*alpha;
      const delta=((next.yaw-from.yaw+Math.PI)%(Math.PI*2)+Math.PI*2)%(Math.PI*2)-Math.PI;out.yaw=from.yaw+delta*alpha;
      out.dents=[...next.dents];
      if(Math.cos(from.direction)>=0)out.s=clamp(out.s,from.s,from.s+(Math.max(from.speed,next.speed)+3)*dt);
      const aligned=Math.abs(next.s-out.s)<1&&Math.abs(next.offset-out.offset)<.5;
      if(aligned)this.transitioning=false;
    }
    this.source=source;this.state=out;return out;
  }
  clear(){this.state=undefined;this.source='';this.transitioning=false;}
}

/** Arrival-jitter-aware timeline; tolerates loss/reordering and never trusts stale P2P poses. */
export class PeerPoseBuffer{
  private poses:PeerPose[]=[];
  private lastArrival=0;
  private lastAcceptedArrival=0;
  private lastAcceptedTick=-Infinity;
  private lastSampleTick=-Infinity;
  private lastSample:State|undefined;
  private lastOutputTick=-Infinity;
  private interval=3;
  private arrivalInterval=50;
  private jitter=0;
  private sampleInfo:{targetTick:number;lowerTick:number;upperTick:number;fraction:number;mode:'oldest'|'interpolate'|'extrapolate';lowerS:number;upperS:number;lowerOffset:number;upperOffset:number;bufferTicks:number}|undefined;
  push(pose:PeerPose){
    if(this.poses.some(p=>p.tick===pose.tick))return;
    this.lastArrival=Math.max(this.lastArrival,pose.receivedAt);
    // RTCDataChannel is unordered. A late older pose must not be inserted into
    // the live arrival timeline after a newer pose has already been rendered.
    if(pose.tick<=this.lastAcceptedTick||pose.receivedAt<=this.lastAcceptedArrival)return;
    if(this.lastAcceptedArrival){const delta=pose.receivedAt-this.lastAcceptedArrival;if(delta>0&&delta<500){this.arrivalInterval+=(delta-this.arrivalInterval)*.18;this.jitter+=(Math.abs(delta-this.arrivalInterval)-this.jitter)*.16;const target=clamp((this.arrivalInterval+this.jitter*1.5)/(1000/60),2,12);this.interval+=clamp(target-this.interval,-.18,.45);}}
    this.lastAcceptedTick=pose.tick;this.lastAcceptedArrival=pose.receivedAt;
    this.poses.push(pose);
    if(this.poses.length>24)this.poses.splice(0,this.poses.length-18);
  }
  get bufferTicks(){return this.interval;}
  get latestState(){return this.poses.at(-1)?.state;}
  get latestSampleInfo(){return this.sampleInfo;}
  // Poses are sorted by sender tick for interpolation, but an unordered data
  // channel can deliver an older tick after a newer one. Freshness is about
  // the newest arrival, not the timestamp attached to the highest tick.
  get freshestAt(){return this.lastArrival;}
  private remember(state:State,targetTick:number){
    if(!this.lastSample){this.lastSample=state;this.lastOutputTick=targetTick;return state;}
    let s=state.s;
    if(Math.cos(state.direction)>=0&&s<this.lastSample.s){
      // Server reconciliation can move a sender's predicted s backwards even
      // though its car is still advancing. A hard monotonic clamp freezes the
      // remote car until snapshots catch up; coast by the known forward speed
      // for the elapsed sample time instead.
      const elapsedTicks=clamp(targetTick-this.lastOutputTick,0,4);
      const forwardSpeed=Math.max(0,(Math.cos(state.direction)*state.speed+Math.cos(this.lastSample.direction)*this.lastSample.speed)*.5);
      s=this.lastSample.s+forwardSpeed*elapsedTicks/60;
    }
    const out=s===state.s?state:{...state,s};
    this.lastSample=out;this.lastOutputTick=targetTick;return out;
  }
  sample(tick:number,maxExtrapolationSeconds=.18,maxOffset=Infinity,maxS=Infinity):State|undefined{
    if(!this.poses.length)return;
    // Growing the jitter buffer must never rewind a pose already shown.
    const target=this.lastSampleTick=Math.max(this.lastSampleTick,tick-this.interval);
    let i=this.poses.findIndex(p=>p.tick>=target);
    if(i===0){const oldest=this.poses[0];this.sampleInfo={targetTick:target,lowerTick:oldest.tick,upperTick:oldest.tick,fraction:0,mode:'oldest',lowerS:oldest.state.s,upperS:oldest.state.s,lowerOffset:oldest.state.offset,upperOffset:oldest.state.offset,bufferTicks:this.interval};return this.remember(oldest.state,target);}
    if(i<0){
      const last=this.poses.at(-1)!;
      this.sampleInfo={targetTick:target,lowerTick:last.tick,upperTick:last.tick,fraction:0,mode:'extrapolate',lowerS:last.state.s,upperS:last.state.s,lowerOffset:last.state.offset,upperOffset:last.state.offset,bufferTicks:this.interval};
      const dt=clamp((target-last.tick)/60,0,maxExtrapolationSeconds),heading=last.state.direction;
      const s=clamp(last.state.s+Math.cos(heading)*last.state.speed*dt,0,maxS);
      const offset=clamp(last.state.offset+Math.sin(heading)*last.state.speed*dt,-maxOffset,maxOffset);
      return this.remember({...last.state,s,offset},target);
    }
    const a=this.poses[i-1],b=this.poses[i],f=clamp((target-a.tick)/Math.max(1,b.tick-a.tick),0,1);this.sampleInfo={targetTick:target,lowerTick:a.tick,upperTick:b.tick,fraction:f,mode:'interpolate',lowerS:a.state.s,upperS:b.state.s,lowerOffset:a.state.offset,upperOffset:b.state.offset,bufferTicks:this.interval};
    const out={...b.state};
    for(const key of ['s','offset','yaw','direction','speed','slip','steer','rpm','roll','pitch','slide','impact','throttle'] as const)out[key]=a.state[key]+(b.state[key]-a.state[key])*f;
    out.dents=[...b.state.dents];return this.remember(out,target);
  }
  sampleLive(now:number,maxExtrapolationSeconds=.18,maxOffset=Infinity,maxS=Infinity):State|undefined{
    const latest=this.poses.at(-1);if(!latest)return;
    // Sender and receiver race clocks can drift. Advance the newest peer tick
    // using its local arrival time instead of sampling against room.syncTick.
    const elapsed=clamp((now-latest.receivedAt)/1000,0,maxExtrapolationSeconds);
    return this.sample(latest.tick+elapsed*60,maxExtrapolationSeconds,maxOffset,maxS);
  }
  clear(){this.poses=[];this.lastArrival=0;this.lastAcceptedArrival=0;this.lastAcceptedTick=-Infinity;this.lastSampleTick=-Infinity;this.lastSample=undefined;this.lastOutputTick=-Infinity;this.sampleInfo=undefined;this.interval=3;this.arrivalInterval=50;this.jitter=0;}
}
