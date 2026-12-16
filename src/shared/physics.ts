import { angleDifference, type Track } from './tracks.js';

import type {MyCar} from './career.js';
export const STEP = 1/60;
const SHIFT_SPEEDS=[0,53,92,133,179,234,294,380];
const ARCADE_HANDLING={
  lateralAcceleration:33,wetGrip:.94,driftGripLoss:.1,
  slideBuildRate:9.2,slideRecoveryRate:2.8,driftYawGain:.76,driftYawResponse:3.8,
  downforceGain:1.25,steeringResponse:.22,railImpactLoss:3.8,railCooldown:1.1,
};
export const cars = [
  { id:'ray', name:'Aster RZ', type:'RWD · TWIN TURBO', color:0xff641f, top:91, power:8.3, grip:1.04 },
  { id:'zen', name:'Kestrel V6', type:'AWD · TWIN TURBO', color:0x41bbe6, top:87, power:9.1, grip:1.13 },
  { id:'oni', name:'Vesper RS', type:'RWD · NA', color:0xe9e9ef, top:94, power:7.8, grip:1.07 },
  { id:'458', name:'458 Italia', type:'RWD · V8', color:0xff2711, top:92, power:9.2, grip:1.12 },
  { id:'db11', name:'DB11 · Snow Scan', type:'RWD · V12', color:0xb8c1cb, top:93, power:8.85, grip:1.085 },
  { id:'g500', name:'Mercedes G500 · Scan', type:'4WD · V8', color:0x34433d, top:74, power:7.8, grip:.98 },
  { id:'4runner', name:'Toyota 4Runner · Scan', type:'4WD · V6', color:0x73849a, top:78, power:8.1, grip:1.02 },
  { id:'mustang-scan', name:'Mustang · Camouflage Scan', type:'RWD · V8', color:0x696551, top:92, power:9.15, grip:1.04 },
  { id:'1970s-japanese-coupe', name:'1970S Japanese Coupe', type:'RWD · SPORT', color:0xefede8, top:84, power:8.00, grip:1.00 },
  { id:'1980s-wedge-sports-car', name:'1980S Wedge Sports', type:'RWD · SPORT', color:0xdcdcdc, top:85, power:8.21, grip:1.02 },
  { id:'1990s-supercar', name:'1990S Supercar', type:'RWD · SPORT', color:0xececec, top:86, power:8.42, grip:1.04 },
  { id:'1990s-tuner-coupe', name:'1990S Tuner Coupe', type:'RWD · SPORT', color:0x306ede, top:87, power:8.63, grip:1.06 },
  { id:'blue-rally-hatchback', name:'Blue Rally Hatchback', type:'AWD · RALLY', color:0x247ddd, top:85, power:9.05, grip:1.16 },
  { id:'drift-sedan', name:'Drift Sedan', type:'RWD · DRIFT', color:0x333861, top:90, power:9.26, grip:0.96 },
  { id:'electric-hypercar', name:'Electric Hypercar', type:'AWD · EV', color:0xdce3ee, top:97, power:8.00, grip:1.02 },
  { id:'grand-tourer-coupe', name:'Grand Tourer Coupe', type:'RWD · SPORT', color:0x601123, top:92, power:8.21, grip:1.04 },
  { id:'group-b-rally-car', name:'Group B Rally', type:'AWD · RALLY', color:0xff2233, top:85, power:8.42, grip:1.16 },
  { id:'gt-race-car', name:'Gt Race', type:'RWD · SPORT', color:0xff6411, top:94, power:8.63, grip:1.08 },
  { id:'jdm-tuner-sports-car', name:'Jdm Tuner Sports', type:'RWD · SPORT', color:0x41275e, top:95, power:8.84, grip:1.10 },
  { id:'modern-muscle-car', name:'Modern Muscle', type:'RWD · SPORT', color:0x414241, top:84, power:9.05, grip:1.00 },
  { id:'orange-drift-car', name:'Orange Drift', type:'RWD · DRIFT', color:0xeb4011, top:85, power:9.26, grip:0.96 },
  { id:'purple-sports-car', name:'Purple Sports', type:'RWD · SPORT', color:0xac60db, top:86, power:8.00, grip:1.04 },
  { id:'rally-sedan', name:'Rally Sedan', type:'AWD · RALLY', color:0x2041ab, top:85, power:8.21, grip:1.16 },
  { id:'silver-sports-car', name:'Silver Sports', type:'RWD · SPORT', color:0xbbc2cd, top:88, power:8.42, grip:1.08 },
  { id:'white-sports-car', name:'White Sports', type:'RWD · SPORT', color:0xffffff, top:89, power:8.63, grip:1.10 },
  { id:'widebody-drift-car', name:'Widebody Drift', type:'RWD · DRIFT', color:0xaa60dd, top:90, power:8.84, grip:0.96 },
  { id:'widebody-supercar', name:'Widebody Supercar', type:'RWD · SPORT', color:0x83ce27, top:91, power:9.05, grip:1.02 },
  { id:'yellow-sports-car', name:'Yellow Sports', type:'RWD · SPORT', color:0xffb210, top:92, power:9.26, grip:1.04 },
  { id:'ramjet-omega', name:'OMEGA RAMJET', type:'JET · RAM / PROTOTYPE', color:0x171c29, top:150, power:18, grip:1.38 },
];
export type Car = typeof cars[number];
export interface Input { gas:number; brake:number; steer:number; lights:boolean; manual:boolean; gearUp:boolean; gearDown:boolean }
export const neutral: Input = { gas:0,brake:0,steer:0,lights:true,manual:false,gearUp:false,gearDown:false };
export interface State {
  direction:number; s:number; offset:number; speed:number; slip:number; yaw:number; steer:number; rpm:number; gear:number;
  braking:boolean; lights:boolean; pitch:number; roll:number; heave:number;
  bounce:number; impact:number; railCooldown:number; panel:number; damage:number; dents:[number,number,number,number]; heat:number; slide:number; throttle:number; shiftCooldown:number; finish:number;
}
export const clamp = (n:number,min:number,max:number) => Math.max(min,Math.min(max,n));
export function spawn(slot=0): State {
  return {direction:0,s:25-Math.floor(slot/2)*6,offset:slot%2 ? 2.2 : -2.2,speed:0,slip:0,yaw:0,steer:0,rpm:950,gear:1,
    braking:false,lights:true,pitch:0,roll:0,heave:0,bounce:0,impact:0,railCooldown:0,panel:2,damage:0,dents:[0,0,0,0],heat:0,slide:0,throttle:0,shiftCooldown:0,finish:0};
}

export const finishDistance = (track:Track) => track.length - (track.closed ? 0 : 12);

/** Convert screen-side steering sources to the vehicle's road-coordinate sign. */
export function steeringInput(touch:number,left:boolean,right:boolean,stick:number,movementSpeed=0,sensitivity=1){
  const raw=clamp(-touch+Number(left)-Number(right)+stick,-1,1);
  const magnitude=Math.abs(raw);
  // Give the center of the mobile slider and gamepad stick finer control.
  // Keep most steering authority available near full lock for tight corners.
  const progressive=.14*magnitude+.86*Math.pow(magnitude,1.85);
  // A quick slider stroke gets a little more authority for decisive turn-in;
  // keep the change bounded so flicking never creates an arcade snap.
  const motion=clamp(Math.max(0,movementSpeed)/2,0,1);
  const motionGain=1+.12*motion*motion*(3-2*motion);
  return clamp(Math.sign(raw)*progressive*.88*motionGain*clamp(sensitivity,.6,1.4),-1,1);
}

/** Slew digital steering into a controllable analog request; returns wheel travel speed too. */
export function stepButtonSteering(current:number,target:number,dt:number,sensitivity=1){
  const step=Math.max(0,Math.min(dt,.05));
  const next=current+clamp(target-current,-1.9*clamp(sensitivity,.6,1.4)*step,1.9*clamp(sensitivity,.6,1.4)*step);
  return {value:next,rate:step>0?Math.abs(next-current)/step:0};
}

export function simulate(v:State,input:Input,track:Track,car:Car,tick:number,wet=false) {
  const p = track.at(v.s);
  const speedBefore = v.speed;
  const steering = input.steer;
  v.railCooldown=Math.max(0,v.railCooldown-STEP);
  v.steer += (steering-v.steer) * (steering===0?.36:ARCADE_HANDLING.steeringResponse);
  const gas = v.finish ? Math.min(input.gas,0.25) : input.gas;
  v.shiftCooldown=Math.max(0,v.shiftCooldown-STEP);
  if(input.manual){
    if(v.shiftCooldown===0){
      if(input.gearUp&&v.gear<7){v.gear++;v.shiftCooldown=.18;}
      else if(input.gearDown&&v.gear>1){
        const lower=v.gear-1;
        const lowerRatio=(speedBefore*3.6-SHIFT_SPEEDS[lower-1])/Math.max(1,SHIFT_SPEEDS[lower]-SHIFT_SPEEDS[lower-1]);
        if(lowerRatio<1){v.gear=lower;v.shiftCooldown=.18;}
      }
    }
  }else{
    const gearIndex=SHIFT_SPEEDS.findIndex(max=>speedBefore*3.6<max);
    v.gear=gearIndex<0?7:Math.max(1,gearIndex);
    v.shiftCooldown=0;
  }
  const gearLow=SHIFT_SPEEDS[v.gear-1],gearHigh=SHIFT_SPEEDS[v.gear];
  const gearRatio=(speedBefore*3.6-gearLow)/Math.max(1,gearHigh-gearLow);
  const engineEfficiency=!input.manual?1:gearRatio>1
    ?clamp(1-(gearRatio-1)*7,0,1)
    :.62+.38*clamp(gearRatio/.18,0,1);
  v.braking = input.brake > 0.05;
  v.lights = input.lights;
  const friction=input.brake*16*v.speed;
  v.heat=clamp(v.heat+STEP*(friction*.00032-v.heat*(.047+.0011*v.speed)),0,1);
  // Lifting during turn-in transfers load forward. Throttle sustains rear slip.
  const turn=clamp(Math.abs(v.steer)*3,0,1);
  const lift=Math.max(0,v.throttle-gas);
  v.throttle+=(gas-v.throttle)*STEP*6;
  const entry=turn*clamp((v.speed-15)/20,0,1);
  const sustain=clamp(v.slide*2,0,1)*(.34+.63*gas);
  // Wet pavement needs less throttle lift to break rear grip; keep the slide bounded.
  const targetSlide=clamp(entry*1.3*Math.max(lift,sustain)*(wet?1.25:1),0,1);
  v.slide+=(targetSlide-v.slide)*STEP*(targetSlide>v.slide?ARCADE_HANDLING.slideBuildRate:ARCADE_HANDLING.slideRecoveryRate);
  const overspeed=Math.max(0,v.speed-car.top);
  const acceleration = gas*car.power*engineEfficiency*(1-v.damage*.13)*(1-0.67*Math.pow(v.speed/car.top,1.35))
    - input.brake*(wet?12.5:16)
    - 0.15 - 0.00032*v.speed*v.speed - 9.81*p.grade - overspeed*.31 - Math.abs(v.slip)*v.slide*.27;
  v.speed = clamp(v.speed+acceleration*STEP,0,car.top+13);

  // Arcade high-speed aero adds cornering room progressively so a small
  // overspeed can still be saved with steering and a sustained drift.
  const downforce = 1 + ARCADE_HANDLING.downforceGain*Math.pow(v.speed/40,2);
  const load = 1 + clamp(v.pitch,-0.1,0.1)*0.6 - Math.abs(v.roll)*0.3;
  // Velocity is expressed in the moving road frame. Subtract its exact rotation:
  // without steering the world-space direction remains unchanged.
  const pace=Math.min(1,v.speed/12);
  // Arcade tire envelope: retain useful lateral authority at speed and while
  // the rear is rotating. The previous .31 slide penalty made steering fade
  // exactly when a drift was initiated, which felt like the front tires had
  // disconnected. Wet grip remains a meaningful, but recoverable, reduction.
  const grip=ARCADE_HANDLING.lateralAcceleration*car.grip*downforce*load
    *(wet?ARCADE_HANDLING.wetGrip:1)*(1-ARCADE_HANDLING.driftGripLoss*v.slide);
  // Read curvature ahead as road-frame yaw per metre. The small feed-forward
  // only amplifies an input already pointing into that bend; neutral steering
  // remains neutral, so the car never follows a curve by itself.
  const curveStart=track.at(v.s+4).heading,curveEnd=track.at(v.s+20).heading;
  const curveRadius=1/Math.max(.0001,Math.abs(angleDifference(curveStart,curveEnd))/16);
  const curveAssist=clamp(4.8/curveRadius,0,.20);
  const steeringIntoCurve=Math.sign(v.steer)===Math.sign(angleDifference(curveStart,curveEnd))?curveAssist:0;
  const requested=v.speed*Math.tan(wheelAngle(v.steer*(1+steeringIntoCurve),v.speed))/2.67;
  const limit=grip/Math.max(2,v.speed);
  const rate=limit*Math.tanh(requested/limit);
  const heading=v.direction+rate*STEP;
  const mid=v.direction+rate*STEP*.5;
  const curvature=angleDifference(p.heading,track.at(v.s+2).heading)/2;
  const ds=Math.cos(mid)*v.speed*STEP/clamp(1-curvature*v.offset,.45,1.7);
  const turnOfRoad=angleDifference(p.heading,track.at(v.s+ds).heading);
  v.offset+=Math.sin(mid-turnOfRoad*.5)*v.speed*STEP;
  v.s+=ds;
  const driftAngle=v.yaw-v.direction;
  v.direction=heading-turnOfRoad;
  // Chassis yaw builds with rear slip and keeps momentum through countersteer.
  // A slower, damped response gives the driver time to catch and hold a slide.
  v.yaw=v.direction+driftAngle+(ARCADE_HANDLING.driftYawGain*v.slide*v.steer-driftAngle)*STEP*ARCADE_HANDLING.driftYawResponse;
  v.slip=Math.sin(v.direction)*v.speed;
  const edge=track.route.width/2-1;
  const railSide=Math.sign(v.offset);
  const railClearance=edge-Math.abs(v.offset);
  const turning=Math.abs(v.steer)>.06||Math.abs(v.direction)>.08;
  const movingTowardRail=v.steer*railSide>0||v.direction*railSide>0;
  if(railSide!==0&&turning&&movingTowardRail&&railClearance<1.25){
    const proximity=clamp((1.25-railClearance)/1.25,0,1);
    v.offset-=railSide*.006*proximity;
  }
  v.impact=Math.max(0,v.impact-STEP*5);
  if(Math.abs(v.offset)>edge || Math.abs(v.direction)>1.45){
    const side=Math.sign(Math.abs(v.offset)>edge?v.offset:v.direction);
    const force=clamp(Math.abs(v.slip)/13,0,1);
    // A rail scrape should keep momentum. Apply one modest impact loss on
    // first contact, then let the cooldown prevent per-frame speed draining.
    if(v.railCooldown<=0){
      v.impact=Math.max(v.impact,force);
      if(car.id!=='ramjet-omega')dent(v,side<0?0:1,force*.065);
      if(car.id!=='ramjet-omega')v.speed=Math.max(0,v.speed-ARCADE_HANDLING.railImpactLoss);
      v.railCooldown=ARCADE_HANDLING.railCooldown;
      const rebound=clamp(.045+force*.055,.045,.10);
      v.direction-=side*rebound;
      v.yaw-=side*rebound*.32;
    }
    v.offset=clamp(v.offset,-edge,edge);
    v.slip=Math.sin(v.direction)*v.speed;
  }
  const progressLimit = finishDistance(track);
  if (!v.finish && v.s >= progressLimit) v.finish = tick;
  if (!track.closed && v.s >= track.length-2) {
    v.s = track.length-2;
    v.speed = 0;
    v.slip = 0;
  }
  const speedKmh = v.speed*3.6;
  if(!input.manual){
    const gearIndex=SHIFT_SPEEDS.findIndex(max=>speedKmh<max);
    v.gear=gearIndex<0?7:Math.max(1,gearIndex);
  }
  const low=SHIFT_SPEEDS[v.gear-1],high=SHIFT_SPEEDS[v.gear];
  const rpmFraction=clamp((speedKmh-low)/Math.max(1,high-low),0,1);
  const rpmTarget=(v.gear===1?950:4900)+rpmFraction*(v.gear===1?6950:3400)+gas*450;
  v.rpm += (rpmTarget-v.rpm)*0.14;
  v.roll += (clamp(rate*v.speed*.0055,-0.13,0.13)-v.roll)*0.12;
  v.pitch += (clamp((v.speed-speedBefore)*1.2,-0.16,0.15)-v.pitch)*0.11;
  const bump = (Math.sin(v.s*1.7)*0.009+Math.sin(v.s*0.14)*0.018)*pace-v.impact*0.026;
  v.bounce += ((bump-v.heave)*155-v.bounce*15)*STEP;
  v.heave += v.bounce*STEP;
}

export function pose(v:State,track:Track) {
  const p=track.at(v.s);
  return {x:p.x+Math.cos(p.heading)*v.offset,z:p.z-Math.sin(p.heading)*v.offset,
    y:p.y+v.heave,heading:p.heading+v.yaw,grade:p.grade};
}

export function wheelAngle(command:number,speed:number){
  const speedMps=Math.max(0,speed);
  // Speed reduces available lock smoothly; the lower peak lock also makes
  // tight corrections easier to meter without removing arcade cornering room.
  const lock=.44*(.18+.82*Math.exp(-speedMps/60));
  return clamp(command,-1,1)*lock;
}

const profiles=new WeakMap<Track,Float32Array>();
function cornerSpeeds(track:Track){
  let profile=profiles.get(track);
  if(profile)return profile;
  profile=new Float32Array(track.points.length);
  for(let i=0;i<profile.length;i++){
    const s=i*track.spacing;
    const k=Math.abs(angleDifference(track.at(s-5).heading,track.at(s+5).heading))*.1;
    // Opponents use the upgraded arcade tire envelope instead of the old,
    // cautious 11.3 m/s² limit so they hold speed through corners competitively.
    profile[i]=Math.sqrt(18/Math.max(.001,k));
  }
  for(let round=0;round<2;round++){
    if(track.closed)profile[profile.length-1]=profile[0];
    for(let i=profile.length-2;i>=0;i--)
      profile[i]=Math.min(profile[i],Math.sqrt(profile[i+1]**2+2*11*track.spacing));
  }
  profiles.set(track,profile);return profile;
}
/** Look ahead along a lane, shared by NPC driving and visual gap prediction. */
export function aiSteering(v:State,track:Track,lane:number):number{
  const look=clamp(3+v.speed*.42,6,42);
  const a=pose(v,track),b=track.at(v.s+look);
  const bearing=Math.atan2(b.x+Math.cos(b.heading)*lane-a.x,b.z-Math.sin(b.heading)*lane-a.z);
  const err=angleDifference(track.at(v.s).heading+v.direction,bearing);
  return clamp(Math.atan(5.34*Math.sin(err)/look)/wheelAngle(1,v.speed)*1.18,-1,1);
}
export function aiInput(v:State,track:Track,lane:number,pace:number,wet=false,difficulty=1):Input{
  const profile=cornerSpeeds(track);
  const idx=Math.min(profile.length-1,Math.max(0,Math.floor((v.s+v.speed*.16)/track.spacing)));
  const target=Math.min(pace,profile[idx]*(wet?.9:1)*[.82,1,1.12,1.24][difficulty]);
  const steer=aiSteering(v,track,lane);
  return {gas:clamp((target-v.speed)*(.25+difficulty*.065)+.55,0,1),brake:clamp((v.speed-target)*.32,0,1),
    steer,lights:true,manual:false,gearUp:false,gearDown:false};
}

export interface Driver { trafficType?:'passenger'|'van'|'truck'; vote?:string; day?:boolean; ready?:boolean; synced?:boolean; displayReady?:boolean; build?:MyCar; id:string; name:string; car:number; slot:number; ack:number; state:State }
export type Phase = 'lobby'|'preparing'|'syncing'|'arming'|'countdown'|'race'|'results';
export interface TrafficHit {
  tick:number; dx:number; ds:number; vx:number; vs:number;
  force:number; panel:number; dents:State['dents'];
}
export type Reactions=Record<string,TrafficHit>;
export interface RoomState { raceId?:string; reactions?:Reactions; wet?:boolean; seed?:number; day?:boolean; prepareDeadlineAt?:number; startAt?:number; code:string; track:string; host:string; phase:Phase; tick:number; start:number; players:Driver[] }

export function ballot<T>(votes:T[], choices:T[], random=Math.random):T {
  const counts=new Map<T,number>();
  for(const value of votes) counts.set(value,(counts.get(value)??0)+1);
  const highest=Math.max(0,...counts.values());
  const candidates=highest>1 || votes.length===1
    ? choices.filter(value=>counts.get(value)===highest)
    : choices;
  return candidates[Math.floor(random()*candidates.length)];
}

// Panel indices are negative X, positive X, rear and nose in chassis coordinates.
export function dent(state:State,panel:number,energy:number){
  if(energy>0)state.panel=panel;
  state.damage=Math.min(1,state.damage+energy);
  const dents:[number,number,number,number]=[...state.dents];
  dents[panel]=Math.min(1,dents[panel]+energy*3);
  state.dents=dents;
}

export function resolveContacts(players:Driver[],track:Track){
  const edge=track.route.width/2-1;
  for(let i=0;i<players.length;i++) for(let j=i+1;j<players.length;j++){
    const a=players[i].state,b=players[j].state;
    const ds=b.s-a.s, dx=b.offset-a.offset;
    const lateral=2.04-Math.abs(dx), longitudinal=4.42-Math.abs(ds);
    if(lateral<=0 || longitudinal<=0) continue;
    const ramA=cars[players[i].car]?.id==='ramjet-omega',ramB=cars[players[j].car]?.id==='ramjet-omega';
    if(ramA!==ramB){
      const ram=ramA?a:b,other=ramA?b:a;
      const sideHit=lateral<longitudinal,dir=Math.sign(other.offset-ram.offset)||1;
      if(sideHit){
        other.offset=clamp(other.offset+dir*.22,-edge,edge);
        other.direction=clamp(other.direction+dir*.055,-1.45,1.45);
      }else{
        const forward=Math.sign(other.s-ram.s)||1;
        other.s+=forward*.9;
        if(forward>0)other.speed=Math.max(other.speed,ram.speed*.95);
      }
      other.impact=1;dent(other,sideHit?0:3,.06);
      continue;
    }
    const side=lateral<longitudinal;
    const direction=Math.sign(side?dx:ds)||1;
    const impulse=Math.max(0,direction*(side?a.slip-b.slip:a.speed-b.speed))*.61;
    const separation=direction*(side?lateral:longitudinal)*.5;
    const correction=clamp(separation,side?-.16:-.75,side?.16:.75);
    // Tick quantization can leave cars interpenetrating even when their relative
    // velocity is near zero. Keep the momentum response velocity-based, but let
    // the body panels register a small scrape from the actual overlap.
    const scrape=(Math.max(a.speed,b.speed)>8)?Math.min(1.5,(side?lateral:longitudinal)*.7):0;
    const contactImpulse=Math.max(impulse,scrape);
    if(side){
      a.offset=clamp(a.offset-correction,-edge,edge);
      b.offset=clamp(b.offset+correction,-edge,edge);
      const yawImpulse=Math.min(.045,impulse/Math.max(a.speed,b.speed,12));
      a.direction-=direction*yawImpulse;
      b.direction+=direction*yawImpulse;
      for(const v of [a,b]){v.slip=v.speed*Math.sin(v.direction);v.yaw=v.direction;}
    }else{
      a.s-=correction;
      b.s+=correction;
      a.speed=Math.max(0,a.speed-direction*impulse);
      b.speed=Math.max(0,b.speed+direction*impulse);
    }
    for(const state of [a,b]){
      state.impact=Math.max(state.impact,Math.min(1,contactImpulse/5));
      const positive=(state===a?direction:-direction)>0;
      dent(state,(side?0:2)+Number(positive),contactImpulse*.009);
    }
  }
}

// Stop the whole field at the first crossing, including overtakes within one tick.
export function finishFrame(players:Driver[],previous:number[],track:Track,tick:number){
  const line=finishDistance(track);
  let fraction=Infinity;
  let winner=-1;
  for(const [i,{state}] of players.entries()){
    if(state.s<line)continue;
    const crossing=(line-previous[i])/Math.max(1e-8,state.s-previous[i]);
    if(crossing<fraction){
      fraction=clamp(crossing,0,1);
      winner=i;
    }
  }
  if(winner<0)return false;
  for(const [i,{state}] of players.entries()){
    state.s=i===winner?line:Math.min(line-.000001,previous[i]+fraction*(state.s-previous[i]));
    state.finish=i===winner?Math.max(.000001,tick-1+fraction):0;
  }
  return true;
}
