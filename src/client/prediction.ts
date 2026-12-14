import {clamp,resolveContacts,type Driver,type State} from '../shared/physics.js';
import type {Track} from '../shared/tracks.js';
import {extrapolateRoadState} from './netcode.js';

export interface LivePeerState {state:State;receivedAt:number;rttMs:number}

/** Predict only contacts with fresh P2P poses; D1 remains authoritative for race results. */
export function predictPeerContacts(
  players:readonly Driver[],
  localId:string,
  localState:State,
  peerStates:ReadonlyMap<string,LivePeerState>,
  now:number,
  track:Track,
){
  if(players.length<2||players.some(player=>player.state.finish))return false;
  const edge=track.route.width/2-1;
  const predicted:Driver[]=[];
  for(const player of players){
    if(player.id===localId){predicted.push({...player,state:localState});continue;}
    const pose=peerStates.get(player.id);
    if(!pose)continue;
    const age=(now-pose.receivedAt)/1000;
    if(age<0||age>.26)continue;
    const seconds=clamp(age+pose.rttMs/2000,0,.18);
    const state=extrapolateRoadState(pose.state,seconds,.18,track.closed?Infinity:track.length+10,edge);
    predicted.push({...player,state});
  }
  if(predicted.length<2)return false;
  const before=[localState.s,localState.offset,localState.speed,localState.direction,localState.impact];
  resolveContacts(predicted,track);
  return before.some((value,index)=>Math.abs(value-[localState.s,localState.offset,localState.speed,localState.direction,localState.impact][index])>1e-6);
}
