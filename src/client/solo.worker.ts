import {effectiveCar,type MyCar} from '../shared/career.js';
import {traffic,hitTraffic,expireTraffic} from '../shared/traffic.js';
import {finishFrame,resolveContacts,STEP,cars,aiInput,finishDistance,simulate,spawn,type Driver,type Input,type Reactions} from '../shared/physics.js';
import {tracks,type Track} from '../shared/tracks.js';

type Command=
  |{type:'start';difficulty?:number;track:string;car:number;build?:MyCar;wet:boolean;seed:number;startAt:number}
  |{type:'input';input:Input}
  |{type:'stop'};
type Event={type:'state';tick:number;drivers:Driver[];reactions:Reactions;finished:boolean};
const scope=self as unknown as {onmessage:((event:MessageEvent<Command>)=>void)|null;postMessage(message:Event):void};
let track:Track|undefined,drivers:Driver[]=[],wet=false,seed=0,difficulty=1,tick=0,startAt=0,input:Input={gas:0,brake:0,steer:0,lights:true,manual:false,gearUp:false,gearDown:false};
let reactions:Reactions={},accumulator=0,last=performance.now(),lastPublish=0,finished=false,gearUpQueued=false,gearDownQueued=false;
function publish(now:number){
  if(now-lastPublish<50)return;
  lastPublish=now;
  scope.postMessage({type:'state',tick,drivers,reactions,finished});
}
function simulateTick(){
  if(!track||finished||Date.now()<startAt)return;
  tick++;
  if(tick<0)return;
  expireTraffic(reactions,tick);
  const previous=drivers.map(player=>player.state.s);
  const playerInput={...input,gearUp:input.gearUp||gearUpQueued,gearDown:input.gearDown||gearDownQueued};
  gearUpQueued=gearDownQueued=false;
  for(const [index,player] of drivers.entries()){
    const nearby=traffic(track,seed,tick,player.state.s,Math.max(14,player.state.speed*1.45),reactions);
    let lane=index%2?1.65:-1.65;
    const obstacle=nearby.filter(other=>other.state.s>player.state.s-6&&other.state.speed<player.state.speed+3).sort((a,b)=>a.state.s-b.state.s)[0];
    if(obstacle)lane=-Math.sign(obstacle.state.offset)*2;
    const command=index===0?playerInput:aiInput(player.state,track,lane,[61,79,94,112][difficulty]+index*1.6,wet,difficulty);
    const base=effectiveCar(player.car,player.build);
    const tuned=index>0&&difficulty===3?{...base,power:base.power*1.3,top:base.top*1.12,grip:base.grip*1.13}:base;
    simulate(player.state,command,track,tuned,tick+1,wet);
    hitTraffic(player.state,nearby,track,reactions,tick,cars[player.car]?.id==='ramjet-omega');
  }
  if(!drivers.some(player=>player.state.finish))resolveContacts(drivers,track);
  finished=finishFrame(drivers,previous,track,tick+1)||tick>60*60*15;
}
scope.onmessage=(event:MessageEvent<Command>)=>{
  const command=event.data;
  if(command.type==='input'){
    gearUpQueued||=command.input.gearUp;gearDownQueued||=command.input.gearDown;
    input={...command.input,gearUp:false,gearDown:false};return;
  }
  if(command.type==='stop'){track=undefined;drivers=[];reactions={};finished=true;return;}
  difficulty=Math.max(0,Math.min(3,command.difficulty??1));track=tracks.get(command.track);wet=command.wet;seed=command.seed;startAt=command.startAt;tick=0;finished=false;accumulator=0;last=performance.now();lastPublish=0;gearUpQueued=gearDownQueued=false;reactions={};
  drivers=[{id:'you',name:'YOU',car:command.car,build:command.build,slot:0,ack:0,state:spawn(0)},
    ...['Rei','Kai','Mio','Ren'].map((name,index)=>({id:'bot-'+index,name,car:difficulty===3?[17,18,22,24][index]:(command.car+index+1)%cars.length,slot:index+1,ack:0,state:spawn(index+1)}))];
  publish(performance.now());
};
globalThis.setInterval(()=>{
  const now=performance.now();
  accumulator=Math.min(accumulator+Math.max(0,(now-last)/1000),STEP*8);last=now;
  let steps=0;
  while(accumulator>=STEP&&steps<8){simulateTick();accumulator-=STEP;steps++;}
  publish(now);
},4);
