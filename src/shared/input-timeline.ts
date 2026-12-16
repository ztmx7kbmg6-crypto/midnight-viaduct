import type {Input} from './physics.js';

export interface InputFrame {
  seq:number;
  input:Input;
  at:number;
}

/** Combine locally observed and persisted inputs, preferring the newest copy of each sequence. */
export function mergeInputFrames(...sets:Record<string,InputFrame[]>[]):Record<string,InputFrame[]>{
  const merged:Record<string,InputFrame[]>={};
  for(const set of sets)for(const [playerId,frames] of Object.entries(set)){
    const bySequence=new Map((merged[playerId]??[]).map(frame=>[frame.seq,frame]));
    for(const frame of frames)bySequence.set(frame.seq,frame);
    merged[playerId]=[...bySequence.values()].sort((a,b)=>a.at-b.at||a.seq-b.seq);
  }
  return merged;
}

/** Bound catch-up work without dropping ordinary multi-second pulse delays. */
export function catchUpTicks(lastTickAt:number,now:number,stepMs:number,maxTicks=600){
  if(!Number.isFinite(lastTickAt)||!Number.isFinite(now)||!Number.isFinite(stepMs)||stepMs<=0)return 0;
  return Math.min(maxTicks,Math.max(0,Math.floor((now-lastTickAt+1e-7)/stepMs)));
}

/** Resolve the latest input the server had received by an authoritative tick's wall time. */
export function inputAtTime(
  frames:readonly InputFrame[],
  tickTime:number,
  previous:InputFrame,
):InputFrame {
  let result=previous;
  for(const frame of frames){
    if(frame.at>tickTime)break;
    if(frame.at>result.at||(frame.at===result.at&&frame.seq>result.seq))result=frame;
  }
  return result;
}

/** Hold the last sampled control briefly through mobile/Wi-Fi jitter; still fail safe on a real disconnect. */
export function inputIsFreshAt(frame:InputFrame,tickTime:number,maxAgeMs=800){
  return tickTime-frame.at<maxAgeMs;
}
