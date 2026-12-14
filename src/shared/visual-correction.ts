import type {State} from './physics.js';

type Correction={s:number;offset:number;yaw:number;direction:number};
const ZERO:Correction={s:0,offset:0,yaw:0,direction:0};
const TAU_SECONDS=.12;
const angleDifference=(from:number,to:number)=>((from-to+Math.PI)%(Math.PI*2)+Math.PI*2)%(Math.PI*2)-Math.PI;

/** Smooth only small server reconciliation errors in the displayed pose. */
export class VisualCorrection{
  private correction:Correction={...ZERO};
  private correctedAt=0;

  reconcile(previous:State,next:State,now:number){
    const shown=this.apply(previous,now);
    const s=shown.s-next.s,offset=shown.offset-next.offset;
    const yaw=angleDifference(shown.yaw,next.yaw),direction=angleDifference(shown.direction,next.direction);
    this.correction={
      s:Math.abs(s)<=2?s:0,
      offset:Math.abs(offset)<=1.25?offset:0,
      yaw:Math.abs(yaw)<=.45?yaw:0,
      direction:Math.abs(direction)<=.45?direction:0,
    };
    this.correctedAt=now;
  }

  apply(state:State,now:number):State{
    if(!this.correctedAt)return state;
    const decay=Math.exp(-Math.max(0,now-this.correctedAt)/1000/TAU_SECONDS);
    if(decay<.002){this.correction={...ZERO};return state;}
    return {...state,
      s:state.s+this.correction.s*decay,
      offset:state.offset+this.correction.offset*decay,
      yaw:state.yaw+this.correction.yaw*decay,
      direction:state.direction+this.correction.direction*decay};
  }

  reset(){this.correction={...ZERO};this.correctedAt=0;}
}
