import {effectiveCar} from '../shared/career.js';
import {hitTraffic,traffic} from '../shared/traffic.js';
import {cars,clamp,simulate,type Input,type RoomState,type Reactions,type State} from '../shared/physics.js';
import {tracks,type Track} from '../shared/tracks.js';
import {decodePeerPose,decodeRttProbe,encodePeerPose,encodeRttProbe,PEER_POSE_SEND_INTERVAL_MS} from './netcode.js';
import {predictPeerContacts,type LivePeerState} from './prediction.js';
import {VisualCorrection} from '../shared/visual-correction.js';

type Command=
  |{type:'network-port';port:MessagePort}
  |{type:'peer-channel';peerId:string;channel:RTCDataChannel}
  |{type:'peer-pose';peerId:string;tick:number;state:State}
  |{type:'close-peer';peerId:string}
  |{type:'controls';input:Input}
  |{type:'room';id:string;room:RoomState;raceStartAtPerf?:number}
  |{type:'stop'};
type Event=
  |{type:'state';state:State;poseState:State;seq:number;tick:number;poseTick:number}
  |{type:'peer-contact-predicted';seq:number;at:number}
  |{type:'peer-channel-state';peerId:string;state:'open'|'closed'}
  |{type:'peer-pose';peerId:string;tick:number;state:State;receivedAt:number}
  |{type:'peer-rtt';peerId:string;rtt:number;receivedAt:number}
  |{type:'peer-metrics';sent:number;received:number};
const scope=self as unknown as {onmessage:((event:MessageEvent<Command>)=>void)|null;postMessage(message:Event):void};
let network:MessagePort|undefined;
let room:RoomState|undefined;
let playerId='';
let track:Track|undefined;
let state:State|undefined;
const visualCorrection=new VisualCorrection();
let input:Input={gas:0,brake:0,steer:0,lights:true,manual:false,gearUp:false,gearDown:false};
let reactions:Reactions={};
let wet=false,seed=0,sequence=0,poseSequence=0,roomStart=-1;
let raceStartAtPerf=0;
let pending:Array<{seq:number;input:Input}>=[];
let accumulator=0,lastFrame=performance.now(),lastNetworkInput=0,lastPublished=0;
const peerChannels=new Map<string,RTCDataChannel>();
const peerProbeAt=new Map<string,number>();
let lastPeerPose=0,lastPeerMetrics=0,peerPoseSent=0,peerPoseReceived=0;
let lastPeerContactReport=0;
const phaseRank:Record<string,number>={lobby:0,preparing:1,syncing:2,arming:3,countdown:4,race:5,results:6};
const peerStates=new Map<string,LivePeerState&{tick:number}>(),peerRtts=new Map<string,number>();
function postState(now:number){
  if(!state||now-lastPublished<40)return;
  lastPublished=now;
  const tick=room?Math.max(0,room.tick-room.start+pending.length):0;
  scope.postMessage({type:'state',state:visualCorrection.apply(state,now),poseState:state,seq:sequence,tick,poseTick:poseSequence} satisfies Event);
}
function installRoom(next:RoomState,id:string,startAtPerf?:number){
  const selfPlayer=next.players.find(player=>player.id===id);
  if(!selfPlayer)return;
  // Cross-isolate D1 reads can briefly return an older revision. Never roll a
  // live local prediction back to that stale room snapshot.
  if(room&&room.start===next.start&&((phaseRank[next.phase]??0)<(phaseRank[room.phase]??0)||((phaseRank[next.phase]??0)===(phaseRank[room.phase]??0)&&next.tick<room.tick)))return;
  const previousState=state,wasRacing=room?.phase==='race';
  const newRace=roomStart!==next.start&&(next.phase==='countdown'||next.phase==='race');
  if(newRace){roomStart=next.start;raceStartAtPerf=startAtPerf??performance.now();sequence=0;poseSequence=0;pending=[];peerStates.clear();peerRtts.clear();lastPeerContactReport=0;visualCorrection.reset();input={gas:0,brake:0,steer:0,lights:true,manual:false,gearUp:false,gearDown:false};}
  playerId=id;room=next;track=tracks.get(next.track);wet=!!next.wet;seed=next.seed??0;reactions={...next.reactions};
  pending=pending.filter(frame=>frame.seq>selfPlayer.ack);
  sequence=Math.max(sequence,selfPlayer.ack);
  const continueLocalCountdownRace=next.phase==='countdown'&&roomStart===next.start&&performance.now()>=raceStartAtPerf&&!!state;
  if(!continueLocalCountdownRace)state={...selfPlayer.state};
  const predictedState=state;
  if(track&&predictedState&&next.phase==='race'&&!continueLocalCountdownRace)for(const frame of pending){
    const step=next.tick-next.start+frame.seq-selfPlayer.ack;
    simulate(predictedState,frame.input,track,effectiveCar(selfPlayer.car,selfPlayer.build),step+1,wet);
    hitTraffic(predictedState,traffic(track,seed,step,predictedState.s,8,reactions),track,reactions,step,cars[selfPlayer.car]?.id==='ramjet-omega');
  }
  if(!newRace&&wasRacing&&next.phase==='race'&&previousState&&state&&!continueLocalCountdownRace)visualCorrection.reconcile(previousState,state,performance.now());
  else if(next.phase!=='race')visualCorrection.reset();
}
function attachPeerChannel(peerId:string,channel:RTCDataChannel){
  peerChannels.get(peerId)?.close();peerChannels.set(peerId,channel);channel.binaryType='arraybuffer';
  channel.onopen=()=>scope.postMessage({type:'peer-channel-state',peerId,state:'open'});
  channel.onclose=()=>{
    if(peerChannels.get(peerId)===channel)peerChannels.delete(peerId);
    peerProbeAt.delete(peerId);peerStates.delete(peerId);peerRtts.delete(peerId);scope.postMessage({type:'peer-channel-state',peerId,state:'closed'});
  };
  channel.onerror=()=>scope.postMessage({type:'peer-channel-state',peerId,state:'closed'});
  channel.onmessage=event=>{
    if(!(event.data instanceof ArrayBuffer))return;
    const probe=decodeRttProbe(event.data);
    if(probe){
      if(!probe.pong){try{channel.send(encodeRttProbe(probe.sentAt,true));}catch{/* closing */}}
      else if(peerProbeAt.get(peerId)===probe.sentAt){
        const rtt=performance.now()-probe.sentAt;
        if(rtt>0&&rtt<10000){peerRtts.set(peerId,rtt);scope.postMessage({type:'peer-rtt',peerId,rtt,receivedAt:performance.now()});}
      }
      return;
    }
    const peer=room?.players.find(player=>player.id===peerId);if(!peer)return;
    const pose=decodePeerPose(event.data,peer.state,performance.now());
    if(pose){
      const previous=peerStates.get(peerId);
      if(!previous||pose.tick>=previous.tick)peerStates.set(peerId,{tick:pose.tick,state:pose.state,receivedAt:pose.receivedAt,rttMs:peerRtts.get(peerId)??0});
      peerPoseReceived++;scope.postMessage({type:'peer-pose',peerId,...pose});
    }
  };
  if(channel.readyState==='open')scope.postMessage({type:'peer-channel-state',peerId,state:'open'});
}
function sendPeerNetwork(now:number){
  for(const [peerId,channel] of peerChannels){
    if(channel.readyState!=='open')continue;
    const lastProbe=peerProbeAt.get(peerId)??0;
    if(now-lastProbe>=1000){peerProbeAt.set(peerId,now);try{channel.send(encodeRttProbe(now));}catch{/* closing */}}
  }
  if((room?.phase==='race'||(room?.phase==='countdown'&&now>=raceStartAtPerf))&&state&&now-lastPeerPose>=PEER_POSE_SEND_INTERVAL_MS){
    lastPeerPose=now;
    // Send the physical prediction. Display-only server reconciliation easing
    // must not cancel real movement in a remote client's interpolation stream.
    const packet=encodePeerPose(poseSequence>>>0,state);
    for(const channel of peerChannels.values())if(channel.readyState==='open'&&channel.bufferedAmount<4096){
      try{channel.send(packet);peerPoseSent++;}catch{/* close events clear stale channels */}
    }
  }
  if(now-lastPeerMetrics>=1000){lastPeerMetrics=now;scope.postMessage({type:'peer-metrics',sent:peerPoseSent,received:peerPoseReceived});}
}
function step(now:number){
  const elapsed=clamp((now-lastFrame)/1000,0,.1);lastFrame=now;
  const scheduledStart=room?.phase==='countdown'&&now>=raceStartAtPerf;
  if(!room||(room.phase!=='race'&&!scheduledStart)||!track||!state){accumulator=0;return;}
  accumulator=Math.min(accumulator+elapsed,1/60*8);
  let count=0,networkFrame:{seq:number;input:Input}|undefined;
  while(accumulator>=1/60&&count<6){
    const selfPlayer=room.players.find(player=>player.id===playerId);
    if(!selfPlayer)break;
    poseSequence=(poseSequence+1)>>>0;
    const frame={seq:++sequence,input:{...input}};
    input={...input,gearUp:false,gearDown:false};
    pending.push(frame);if(pending.length>180)pending.splice(0,pending.length-120);
    const tick=room.tick-room.start+pending.length;
    simulate(state,frame.input,track,effectiveCar(selfPlayer.car,selfPlayer.build),tick+1,wet);
    hitTraffic(state,traffic(track,seed,tick,state.s,8,reactions),track,reactions,tick,cars[selfPlayer.car]?.id==='ramjet-omega');
    const stepAt=now-Math.max(0,accumulator-1/60)*1000;
    if(predictPeerContacts(room.players,playerId,state,peerStates,stepAt,track)&&stepAt-lastPeerContactReport>=100){
      lastPeerContactReport=stepAt;
      scope.postMessage({type:'peer-contact-predicted',seq:frame.seq,at:stepAt} satisfies Event);
    }
    accumulator-=1/60;count++;
    if(now-lastNetworkInput>=25)networkFrame=frame;
  }
  if(networkFrame&&network){lastNetworkInput=now;network.postMessage({type:'input',seq:networkFrame.seq,...networkFrame.input});}
  postState(now);
}
scope.onmessage=(event:MessageEvent<Command>)=>{
  const command=event.data;
  if(command.type==='network-port'){network=command.port;network.start();return;}
  if(command.type==='peer-channel'){attachPeerChannel(command.peerId,command.channel);return;}
  if(command.type==='peer-pose'){
    const previous=peerStates.get(command.peerId);
    if(room?.players.some(player=>player.id===command.peerId)&&(!previous||command.tick>=previous.tick))
      peerStates.set(command.peerId,{tick:command.tick,state:command.state,receivedAt:performance.now(),rttMs:peerRtts.get(command.peerId)??0});
    return;
  }
  if(command.type==='close-peer'){peerChannels.get(command.peerId)?.close();peerChannels.delete(command.peerId);peerProbeAt.delete(command.peerId);peerStates.delete(command.peerId);peerRtts.delete(command.peerId);return;}
  if(command.type==='controls'){input={...command.input};return;}
  if(command.type==='room'){installRoom(command.room,command.id,command.raceStartAtPerf);return;}
  if(command.type==='stop'){for(const channel of peerChannels.values())channel.close();peerChannels.clear();peerProbeAt.clear();peerStates.clear();peerRtts.clear();visualCorrection.reset();room=undefined;state=undefined;pending=[];accumulator=0;return;}
};
globalThis.setInterval(()=>{const now=performance.now();step(now);sendPeerNetwork(now);},8);
