import {hitTraffic,traffic} from '../shared/traffic.js';
import {cars,clamp,simulate,type Input,type RoomState,type Reactions,type State} from '../shared/physics.js';
import {tracks,type Track} from '../shared/tracks.js';

type Command=
  |{type:'network-port';port:MessagePort}
  |{type:'controls';input:Input}
  |{type:'room';id:string;room:RoomState}
  |{type:'stop'};
type Event={type:'state';state:State;seq:number;tick:number};
const scope=self as unknown as {onmessage:((event:MessageEvent<Command>)=>void)|null;postMessage(message:Event):void};
let network:MessagePort|undefined;
let room:RoomState|undefined;
let playerId='';
let track:Track|undefined;
let state:State|undefined;
let input:Input={gas:0,brake:0,steer:0,lights:true,manual:false,gearUp:false,gearDown:false};
let reactions:Reactions={};
let wet=false,seed=0,sequence=0,roomStart=-1;
let pending:Array<{seq:number;input:Input}>=[];
let accumulator=0,lastFrame=performance.now(),lastNetworkInput=0,lastPublished=0;
function postState(now:number){
  if(!state||now-lastPublished<40)return;
  lastPublished=now;
  const tick=room?Math.max(0,room.tick-room.start+pending.length):0;
  scope.postMessage({type:'state',state,seq:sequence,tick} satisfies Event);
}
function installRoom(next:RoomState,id:string){
  const selfPlayer=next.players.find(player=>player.id===id);
  if(!selfPlayer)return;
  const newRace=roomStart!==next.start&&(next.phase==='countdown'||next.phase==='race');
  if(newRace){roomStart=next.start;sequence=0;pending=[];input={gas:0,brake:0,steer:0,lights:true,manual:false,gearUp:false,gearDown:false};}
  playerId=id;room=next;track=tracks.get(next.track);wet=!!next.wet;seed=next.seed??0;reactions={...next.reactions};
  pending=pending.filter(frame=>frame.seq>selfPlayer.ack);
  sequence=Math.max(sequence,selfPlayer.ack);
  state={...selfPlayer.state};
  if(track&&next.phase==='race')for(const frame of pending){
    const step=next.tick-next.start+frame.seq-selfPlayer.ack;
    simulate(state,frame.input,track,cars[selfPlayer.car],step+1,wet);
    hitTraffic(state,traffic(track,seed,step,state.s,8,reactions),track,reactions,step);
  }
}
function step(now:number){
  const elapsed=clamp((now-lastFrame)/1000,0,.1);lastFrame=now;
  if(!room||room.phase!=='race'||!track||!state){accumulator=0;return;}
  accumulator=Math.min(accumulator+elapsed,1/60*8);
  let count=0,networkFrame:{seq:number;input:Input}|undefined;
  while(accumulator>=1/60&&count<6){
    const selfPlayer=room.players.find(player=>player.id===playerId);
    if(!selfPlayer)break;
    const frame={seq:++sequence,input:{...input}};
    input={...input,gearUp:false,gearDown:false};
    pending.push(frame);if(pending.length>180)pending.splice(0,pending.length-120);
    const tick=room.tick-room.start+pending.length;
    simulate(state,frame.input,track,cars[selfPlayer.car],tick+1,wet);
    hitTraffic(state,traffic(track,seed,tick,state.s,8,reactions),track,reactions,tick);
    accumulator-=1/60;count++;
    if(now-lastNetworkInput>=50)networkFrame=frame;
  }
  if(networkFrame&&network){lastNetworkInput=now;network.postMessage({type:'input',seq:networkFrame.seq,...networkFrame.input});}
  postState(now);
}
scope.onmessage=(event:MessageEvent<Command>)=>{
  const command=event.data;
  if(command.type==='network-port'){network=command.port;network.start();return;}
  if(command.type==='controls'){input={...command.input};return;}
  if(command.type==='room'){installRoom(command.room,command.id);return;}
  if(command.type==='stop'){room=undefined;state=undefined;pending=[];accumulator=0;return;}
};
globalThis.setInterval(()=>step(performance.now()),8);
