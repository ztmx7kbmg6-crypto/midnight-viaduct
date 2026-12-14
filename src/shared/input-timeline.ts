import type {Input} from './physics.js';

export interface InputFrame {
  seq:number;
  input:Input;
  at:number;
}

/** Resolve the command that was active at a client simulation tick. */
export function inputAtSequence(
  frames:readonly InputFrame[],
  sequence:number,
  previous:InputFrame,
):InputFrame {
  let result=previous;
  for(const frame of frames){
    if(frame.seq>sequence)break;
    if(frame.seq>result.seq)result=frame;
  }
  return result;
}

/** A held control becomes neutral after roughly 220 ms without a fresh sample. */
export function inputIsFresh(frame:InputFrame,sequence:number){
  return sequence-frame.seq<14;
}
