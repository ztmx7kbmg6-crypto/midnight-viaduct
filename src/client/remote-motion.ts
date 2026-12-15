import {aiSteering,clamp,simulate,type Car,type State} from '../shared/physics.js';
import type {Track} from '../shared/tracks.js';

/** Advance one fixed physics step using the controls visible in the last state. */
export function stepRemoteMotion(state:State,track:Track,car:Car,wet:boolean,age=0,anchor=state):State{
  const next={...state,dents:[...state.dents] as State['dents']};
  // Trust the last steering at first. As it ages, gently favor the same
  // look-ahead steering used by NPCs, keeping the last observed lane.
  const uncertainty=clamp((age-.12)/.68,0,1),assist=.72*uncertainty*uncertainty*(3-2*uncertainty);
  const steer=anchor.steer*(1-assist)+(assist?aiSteering(state,track,anchor.offset):anchor.steer)*assist;
  simulate(next,{
    gas:clamp(anchor.throttle,0,1),brake:anchor.braking?1:0,
    steer:clamp(steer,-1,1),lights:anchor.lights,manual:false,gearUp:false,gearDown:false,
  },track,car,1,wet);
  return next;
}
