import type {Input} from './physics.js';

export interface InputFrame {
  seq:number;
  input:Input;
  at:number;
}

/** Bound catch-up work without dropping ordinary multi-second pulse delays. */
export function catchUpTicks(lastTickAt:number,now:number,stepMs:number,maxTicks=600){
  if(!Number.isFinite(lastTickAt)||!Number.isFinite(now)||!Number.isFinite(stepMs)||stepMs<=0)return 0;
  return Math.min(maxTicks,Math.max(0,Math.floor((now-lastTickAt+1e-7)/stepMs)));
}

/** Keep client input sequence numbers on the server's race-tick clock. */
export function alignInputSequence(localSequence:number,serverElapsed:number,ack=0){
  return Math.max(Math.floor(localSequence),Math.floor(ack),Math.max(0,Math.floor(serverElapsed)));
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

/** A held control becomes neutral after roughly 400 ms without a server-received sample. */
export function inputIsFreshAt(frame:InputFrame,tickTime:number,maxAgeMs=400){
  return tickTime-frame.at<maxAgeMs;
}
