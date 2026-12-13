import {tracks} from '../src/shared/tracks.ts';
import {spawn,simulate,aiInput,cars,resolveContacts} from '../src/shared/physics.ts';
import {traffic,hitTraffic,expireTraffic} from '../src/shared/traffic.ts';
import assert from 'node:assert/strict';
for(const [id,t] of tracks){
 for(const wet of [false,true]){
  const racers=Array.from({length:4},(_,i)=>({id:String(i),slot:i+1,state:spawn(i+1),car:i+3}));
  const reactions={};
  let peak=0,tick=0;
  for(tick=1;tick<54000;tick++){
    expireTraffic(reactions,tick);
    for(const d of racers){
      const v=d.state;
      const nearby=traffic(t,32816,tick,v.s,Math.max(14,v.speed*1.45),reactions);
      const obstacle=nearby.filter(q=>q.state.s>v.s-6&&q.state.speed<v.speed+3).sort((a,b)=>a.state.s-b.state.s)[0];
      const lane=obstacle?-Math.sign(obstacle.state.offset)*2:d.slot%2?1.65:-1.65;
      simulate(v,aiInput(v,t,lane,81+d.slot*2.4,wet),t,cars[d.car],tick,wet);
      hitTraffic(v,nearby,t,reactions,tick);
      peak=Math.max(peak,v.speed);
    }
    if(racers.some(d=>d.state.finish))break;
    resolveContacts(racers,t);
  }
  assert(tick<54000,id+' time limit');
  console.log(id,wet?'wet':'dry',Math.round(tick/60)+'s',Math.round(3.6*t.length/(tick/60))+'km/h average',Math.round(peak*3.6)+'km/h peak');
 }
}
