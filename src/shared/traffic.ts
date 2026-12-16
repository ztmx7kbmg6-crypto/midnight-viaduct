import {STEP,clamp,cars,dent,spawn,type Reactions,type TrafficHit,type State,type Driver} from './physics.js';
import {angleDifference,type Track} from './tracks.js';

// Two monotonic lane timetables share one alternating arrival sequence. This
// prevents independently phased cars from occupying both narrow touge lanes.
const tables=new WeakMap<Track,Float64Array[]>();
const trafficCars=['blue-rally-hatchback','drift-sedan','modern-muscle-car','rally-sedan','4runner','g500','1970s-japanese-coupe']
  .map(id=>cars.findIndex(car=>car.id===id));
if(trafficCars.some(index=>index<0))throw Error('General traffic vehicle catalog is incomplete');
function timetable(track:Track){
  const known=tables.get(track);
  if(known)return known;
  const lanes=[0,1].map(lane=>{
    const t=new Float64Array(track.points.length);
    const mountain=track.route.environment==='mountain';
    for(let i=1;i<t.length;i++){
      const s=i*track.spacing;
      const curvature=Math.abs(angleDifference(track.at(s-10).heading,track.at(s+10).heading))/20;
      const speed=Math.min((mountain?13:21)+lane*.4,Math.sqrt(5/Math.max(curvature,.001)));
      t[i]=t[i-1]+track.spacing/speed;
    }
    return t;
  });
  tables.set(track,lanes);
  return lanes;
}
function locate(t:Float64Array,seconds:number,spacing:number){
  let lo=0,hi=t.length-1;
  while(hi-lo>1){const m=(lo+hi)>>1;if(t[m]>seconds)hi=m;else lo=m;}
  const speed=spacing/(t[hi]-t[lo]);
  return {speed,s:lo*spacing+(seconds-t[lo])*speed};
}
// The room sends impulses only for affected vehicles, not a full traffic snapshot.
// Critically damped displacement and its derivative are evaluated at the render tick.
function motion(hit:TrafficHit,tick:number){
  const age=Math.max(0,tick-hit.tick)*STEP;
  function spring(x:number,v:number,k:number){
    const b=v+k*x,e=Math.exp(-k*age);
    return [(x+b*age)*e,(v-k*b*age)*e];
  }
  const [dx,vx]=spring(hit.dx,hit.vx,2.5);
  const [ds,vs]=spring(hit.ds,hit.vs,.88);
  // Braking creates a lag with zero initial velocity, followed by a smooth recovery.
  const brake=hit.force*8*Math.exp(-1.2*age);
  return {dx,vx,ds:ds-brake*age*age,vs:vs-brake*age*(2-1.2*age),age};
}
export function expireTraffic(hits:Reactions,tick:number){
  if(tick%60!==0)return;
  for(const [id,hit] of Object.entries(hits))if(tick-hit.tick>3600)delete hits[id];
}
export function traffic(track:Track,seed:number,tick:number,at:number,radius:number,hits?:Reactions):Driver[]{
  if(!seed)return [];
  const result:Driver[]=[];
  const elapsed=Math.max(0,tick)*STEP;
  const clearGap=36;
  const reach=radius+clearGap;
  const mountain=track.route.environment==='mountain';
  const period=mountain?12:8.5;
  const firstLane=(seed>>>5)&1;
  const phase=elapsed+5+(seed%23)*.16;
  const laneWander=Math.min(.42,track.route.width*.045);
  for(const [lane,t] of timetable(track).entries()){
    const from=t[clamp(Math.floor((at-reach)/track.spacing),0,t.length-1)];
    const to=t[clamp(Math.ceil((at+reach)/track.spacing),0,t.length-1)];
    for(let event=Math.max(0,Math.floor((from-phase)/period)-1);event<=Math.ceil((to-phase)/period)+1;event++){
      if(((event+firstLane)&1)!==lane)continue;
      const hash=Math.imul(seed+event*41,0x9e3779b1)>>>0;
      const time=phase+event*period+hash/4294967296*period*.32;
      if(time<from||time>to||time<0||time>=t[t.length-1])continue;
      const id='traffic-'+event,hit=hits?.[id];
      const {s,speed}=locate(t,time,track.spacing);
      const offset=(lane===0?1:-1)*track.route.width*.195;
      const wanderPhase=(hash>>>8)/0x1000000*Math.PI*2;
      const wander=laneWander*(.72*Math.sin(elapsed*.58+wanderPhase)+.28*Math.sin(elapsed*.23+wanderPhase*1.71));
      const state={...spawn(),s,offset:offset+wander,speed,lights:true,rpm:2300,gear:4};
      if(hit&&tick>=hit.tick){
        const m=motion(hit,tick),edge=track.route.width*.5-1;
        state.s+=m.ds;
        state.speed=Math.max(0,speed+m.vs);
        state.offset=clamp(offset+wander+m.dx,-edge,edge);
        state.slip=m.vx;
        state.yaw=state.direction=clamp(Math.atan2(m.vx,Math.max(4,state.speed)),-.32,.32);
        state.roll=state.yaw*.31;
        state.braking=m.age<1.7&&hit.force>.11;
        state.pitch=hit.force*Math.exp(-m.age*4)*Math.sin(12*m.age)*.068;
        state.dents=[...hit.dents];
        state.damage=Math.min(1,state.dents.reduce((a,b)=>a+b,0)/3);
        state.impact=Math.max(0,hit.force-4*m.age);
        state.panel=hit.panel;
      }
      if(state.s<8||state.s>track.length-8||Math.abs(state.s-at)>reach+3)continue;
      const kind=(hash>>>12)%10;
      const trafficType=kind===0||kind===1?'truck':kind===2||kind===3?'van':'passenger';
      result.push({id,name:'',car:trafficCars[hash%trafficCars.length],trafficType,slot:-1,ack:0,state});
    }
  }
  result.sort((a,b)=>a.state.s-b.state.s||a.id.localeCompare(b.id));
  // A rare curvature-speed crossover between alternating lanes is resolved
  // deterministically by spacing the lead vehicle forward, never by allowing a
  // side-by-side wall across the road.
  for(let i=1;i<result.length;i++){
    const previous=result[i-1].state,current=result[i].state;
    const gap=current.s-previous.s;
    if(gap<clearGap)current.s=previous.s+clearGap;
  }
  for(let i=result.length-1;i>=0;i--)if(Math.abs(result[i].state.s-at)>radius+3)result.splice(i,1);
  return result;
}
export function hitTraffic(v:State,others:Driver[],track:Track,hits?:Reactions,tick=0,ram=false){
  for(const {id,state:b} of others){
    const dx=v.offset-b.offset,ds=v.s-b.s;
    const side=2.03-Math.abs(dx),end=4.52-Math.abs(ds);
    if(side<=0||end<=0)continue;
    const lateral=Math.abs(dx)/2.03>Math.abs(ds)/4.52;
    const sign=Math.sign(lateral?dx:ds)||-1;
    const closing=Math.max(0,-sign*(lateral?v.slip-b.slip:v.speed-b.speed));
    const force=clamp(closing/(lateral?7:20),0,1);
    const overlap=lateral?side:end;
    const scrape=Math.max(v.speed,b.speed)>8?Math.min(.1,overlap*.09):0;
    const impactForce=Math.max(force,scrape);
    const panel=(lateral?0:2)+Number(sign<0);
    const old=hits?.[id];
    const prev=old?motion(old,tick):{dx:0,ds:0,vx:0,vs:0};
    const edge=track.route.width*.5-1;
    const push=lateral&&hits&&impactForce>=.08?clamp(b.offset-sign*side*.85,-edge,edge)-b.offset:0;
    if(lateral){
      const target=clamp(b.offset+push+sign*2.04,-edge,edge);
      v.offset=clamp(v.offset+clamp(target-v.offset,-.20,.20),-edge,edge);
      if(closing>0){
        v.direction=clamp(v.direction+sign*Math.min(.05,closing*.005),-1.45,1.45);
        if(!ram)v.speed*=1-.06*force;
      }
    }else{
      const target=b.s+sign*4.54;
      v.s+=clamp(target-v.s,-.8,.8);
      if(closing>0){
        if(sign<0){
          const momentum=b.speed+closing*.42;
          if(!ram)v.speed=Math.min(v.speed,Math.max(Math.min(12,v.speed),momentum));
        }else v.speed=Math.max(v.speed,b.speed+1);
      }
    }
    v.yaw=v.direction;v.slip=v.speed*Math.sin(v.direction);
    if(impactForce<.08)continue;
    v.impact=Math.max(v.impact,impactForce);
    if(!ram)dent(v,panel,impactForce*.09);
    if(!hits)continue;
    dent(b,panel^1,impactForce*.09);
    hits[id]={tick,force:impactForce,panel:panel^1,dents:b.dents,
      dx:clamp(prev.dx+push,-2,2),ds:clamp(prev.ds,-9,9),
      vx:clamp(prev.vx-(lateral?sign*closing*.61:Math.sign(dx)*force*1.4),-6,6),
      vs:clamp(prev.vs+(lateral?-impactForce*(ram?8:3):-sign*closing*(ram?1.3:.42)),-5,ram?38:11)};
  }
}
