import roadData from './roads.json' with {type:'json'};
export type Point = [number, number, number];
type Anchor = [longitude: number, latitude: number, elevation: number];
export interface Route {
  region?:string;
  id: string;
  name: string;
  jp: string;
  tag: string;
  description: string;
  color: string;
  width: number;
  environment: 'city' | 'bay' | 'port' | 'mountain';
  origin: [number, number];
  anchors: Anchor[];
  features: Array<[number, number, 'tunnel' | 'bridge' | 'merge' | 'shelter']>;
}

export const routes: Route[] = [
  { id: 'c1', name: 'C1 Inner Loop', jp: '首都高・都心環状線', tag: 'URBAN CIRCUIT',
    description: '高架から低いトンネルへ。真夜中のビル群を抜けるテクニカルコース。',
    color: '#ff7843', width: 13, environment: 'city', origin: [139.752,35.658],
    anchors: roadData.c1 as Anchor[],
    features: [[0.32,0.376,'tunnel'],[0.790,0.872,'tunnel']] },
  { id: 'b', name: 'Bayshore Line', jp: '首都高・湾岸線', tag: 'HIGH SPEED',
    description: '港の灯りを背に、海上橋と長いストレートで最高速を競う。',
    color: '#54dbea', width: 17, environment: 'bay', origin: [139.773,35.601],
    anchors: roadData.b as Anchor[],
    features: [[0.106,0.193,'tunnel'],[0.399,0.478,'bridge'],[0.705,0.732,'bridge']] },
  { id: 'daikoku', name: 'Daikoku Junction', jp: '横羽線／大黒PA', tag: 'PORT SPRINT',
    description: '工業港の合流と大黒のランプを通り抜ける高速スプリント。',
    color: '#ffd179', width: 14, environment: 'port', origin: [139.657,35.475],
    anchors: roadData.daikoku as Anchor[],
    features: [[0.757,0.793,'merge'],[0.793,0.994,'bridge']] },
  { id: 'hakone', name: 'Hakone Gradient', jp: '箱根・ターンパイク風', tag: 'FAST DOWNHILL',
    description: '展望台から谷へ。大きな高低差と流れるような高速コーナー。',
    color: '#8ddf98', width: 11, environment: 'mountain', origin: [139.064,35.191],
    anchors: roadData.hakone as Anchor[],
    features: [[0.523,0.531,'bridge'],[0.686,0.698,'bridge'],[0.820,0.825,'bridge'],[0.967,0.971,'bridge']] },
  { id: 'iroha', name: 'Iroha Switchbacks', jp: '第一いろは坂・下り', tag: 'TECHNICAL TOUGE',
    description: 'ガードレールの向こうは谷。連続ヘアピンをドリフトでつなぐ。',
    color: '#db99f5', width: 7.5, environment: 'mountain', origin: [139.503,36.734],
    anchors: roadData.iroha as Anchor[],
    features: [[0.649,0.653,'bridge'],[0.653,0.658,'shelter'],[0.665,0.672,'bridge'],[0.682,0.688,'bridge'],[0.738,0.739,'bridge']] },
];

export function localPoint(lon: number, lat: number, elevation: number, origin: Route['origin']): Point {
  return [(lon - origin[0]) * 111320 * Math.cos(origin[1] * Math.PI / 180), elevation, (origin[1] - lat) * 110950];
}

export interface Sample { x: number; y: number; z: number; heading: number; grade: number }
export interface Track {
  route: Route;
  points: Sample[];
  length: number;
  spacing: number;
  closed: boolean;
  at(distance: number): Sample;
}

const wrapAngle = (angle: number) => Math.atan2(Math.sin(angle), Math.cos(angle));
const cubic = (a: number, b: number, c: number, d: number, t: number) =>
  b + 0.5 * t * ((c - a) + t * ((2*a - 5*b + 4*c - d) + t * (3*b - a - 3*c + d)));

export function makeTrack(route: Route): Track {
  const anchors = route.anchors.map(([lon,lat,y]) => localPoint(lon,lat,y,route.origin));
  const closed = route.id === 'c1' || route.id === 'c1-0';
  const count = anchors.length - 1;
  const get = (i: number) => anchors[closed ? ((i % count) + count) % count : Math.max(0, Math.min(count, i))];
  const dense: Point[] = [];
  const distances: number[] = [];
  let length = 0;
  for (let i = 0; i < count; i++) {
    const [a,b,c,d] = [get(i-1),get(i),get(i+1),get(i+2)];
    const divisions = Math.ceil(Math.hypot(c[0]-b[0], c[2]-b[2]) / 3);
    for (let step = 0; step < divisions + Number(i === count - 1); step++) {
      const t = step / divisions;
      const p = b.map((value, axis) => cubic(a[axis],value,c[axis],d[axis],t)) as Point;
      const previous = dense.at(-1);
      if (previous) length += Math.hypot(p[0]-previous[0], p[2]-previous[2]);
      dense.push(p);
      distances.push(length);
    }
  }
  const segments = Math.ceil(length / ((route.region??route.id)==='iroha'?1.5:3));
  const spacing = length / segments;
  const even: Point[] = [];
  let cursor = 0;
  for (let i = 0; i <= segments; i++) {
    const s = i * spacing;
    while (cursor < dense.length - 2 && distances[cursor+1] < s) cursor++;
    const t = (s - distances[cursor]) / (distances[cursor+1] - distances[cursor]);
    even.push(dense[cursor].map((v,j) => v + (dense[cursor+1][j]-v)*t) as Point);
  }
  const points = even.map(([x,y,z],i) => {
    const a = even[i-1] ?? (closed ? even[segments-1] : even[0]);
    const b = even[i+1] ?? (closed ? even[1] : even[segments]);
    return {x,y,z,heading: Math.atan2(b[0]-a[0],b[2]-a[2]),grade:(b[1]-a[1])/Math.hypot(b[0]-a[0],b[2]-a[2])};
  });
  return { route, points, length, spacing, closed,
    at(distance) {
      const s = closed ? ((distance % length)+length)%length : Math.max(0,Math.min(length,distance));
      const i = Math.min(segments-1, Math.floor(s/spacing));
      const t = s/spacing-i;
      const a = points[i], b = points[i+1];
      return {x:a.x+(b.x-a.x)*t,y:a.y+(b.y-a.y)*t,z:a.z+(b.z-a.z)*t,
        heading:a.heading+wrapAngle(b.heading-a.heading)*t,grade:a.grade+(b.grade-a.grade)*t};
    }
  };
}

const variants = [
  ['Outer Loop','霞が関外回り','銀座高速区間','芝公園スプリント'],
  ['Bay Return','臨海リバース','東雲アプローチ','羽田アプローチ'],
  ['Port Return','大黒逆走区間','鶴見ランプ','港湾ブリッジ'],
  ['Hakone Climb','箱根ヒルクライム','芦ノ湖リッジ','箱根パノラマ'],
  ['Iroha Climb','第二いろは坂・上り','日光七曲り','奥第二いろは坂・上り'],
];
const climbFeatures:[number,number,Route['features'][number][2]][]=[[2473,2539,'bridge'],
  [2971,3019,'bridge'],[9161,9181,'tunnel'],[9806,9848,'tunnel'],
  [9899,10831,'tunnel'],[11642,11671,'bridge']];
function anchorChainage(anchors:Anchor[],origin:Route['origin']){
  const meters=[0];
  for(let i=1;i<anchors.length;i++){
    const a=localPoint(...anchors[i-1],origin),b=localPoint(...anchors[i],origin);
    meters.push(meters[i-1]+Math.hypot(b[0]-a[0],b[2]-a[2]));
  }
  return meters;
}
function projectFeatures(
  features:Array<[number,number,Route['features'][number][2]]>,
  sourceLength:number,sourceStart:number,sourceEnd:number,reverse:boolean,targetLength:number,
){
  const span=sourceEnd-sourceStart;
  if(span<=0)return [] as Route['features'];
  return features.flatMap(([a,b,type])=>{
    const lo=Math.max(sourceStart,a*sourceLength),hi=Math.min(sourceEnd,b*sourceLength);
    if(hi<=lo)return [];
    const from=(reverse?sourceEnd-hi:lo-sourceStart)/span*targetLength;
    const to=(reverse?sourceEnd-lo:hi-sourceStart)/span*targetLength;
    return [[Math.max(0,from/targetLength),Math.min(1,to/targetLength),type] as Route['features'][number]];
  });
}
for(const [i,base] of [...routes].entries()){
  const [reverseName,...names]=variants[i];
  const n=base.anchors.length;
  const baseTrack=makeTrack(base),baseMeters=anchorChainage(base.anchors,base.origin);
  const sourceBaseMeters=baseMeters.at(-1)!;
  for(const [index,jp] of names.entries()){
    const reverse=index!==1;
    const start=index===2?Math.floor(n*.19):0,end=index===1?Math.ceil(n*.83):n;
    const climbing=base.id==='iroha'&&reverse;
    const climbEnd=climbing&&index===2?Math.floor(roadData.climb.length*.8):roadData.climb.length;
    const sourceAnchors=climbing?(roadData.climb as Anchor[]).slice(0,climbEnd):base.anchors;
    const anchors=climbing?sourceAnchors.slice().reverse():base.anchors.slice(start,end);
    if(reverse) anchors.reverse();
    const id=base.id+'-'+index;
    const provisional:Route={...base,id,anchors,features:[]};
    const targetLength=makeTrack(provisional).length;
    const sourceMeters=climbing?anchorChainage(sourceAnchors,base.origin):baseMeters;
    const sourceTotal=sourceMeters.at(-1)!;
    let features:Route['features'];
    if(climbing){
      // The OSM chainages below are measured on the full climb. Project them to
      // the matching full/partial climbing polyline while preserving direction.
      const fullClimb=makeTrack({...base,id:'iroha-0',anchors:roadData.climb as Anchor[],features:[]}).length;
      const fullClimbMeters=anchorChainage(roadData.climb as Anchor[],base.origin).at(-1)!;
      const sourceScale=fullClimb/fullClimbMeters;
      const sourceEnd=sourceMeters.at(-1)!*sourceScale;
      features=projectFeatures(climbFeatures.map(([from,to,type])=>[from/fullClimb,to/fullClimb,type]),
        fullClimb,0,sourceEnd,false,targetLength);
    }else{
      const sourceScale=baseTrack.length/sourceTotal;
      features=projectFeatures(base.features,baseTrack.length,baseMeters[start]*sourceScale,baseMeters[end-1]*sourceScale,reverse,targetLength);
    }
    routes.push({...base,region:base.id,id:base.id+'-'+index,jp,anchors,features,
      name:index===0?reverseName:base.name.split(' ')[0]+(index===1?' East':' West'),
      tag:index===0?'REVERSE':index===1?'SECTOR A':'SECTOR B',description:jp});
  }
}

// Keep route definitions cheap to import in the physics Worker. Build only the
// selected track there; iterating the registry still materializes all routes.
class TrackRegistry extends Map<string,Track> {
  override get size(){return routes.length;}
  override get(id:string){
    const cached=super.get(id);if(cached)return cached;
    const route=routes.find(item=>item.id===id);if(!route)return undefined;
    const track=makeTrack(route);super.set(id,track);return track;
  }
  override has(id:string){return super.has(id)||routes.some(route=>route.id===id);}
  override *keys():MapIterator<string>{for(const route of routes)yield route.id;}
  override *values():MapIterator<Track>{for(const route of routes)yield this.get(route.id)!;}
  override *entries():MapIterator<[string,Track]>{for(const route of routes)yield [route.id,this.get(route.id)!];}
  override [Symbol.iterator]():MapIterator<[string,Track]>{return this.entries();}
}
export const tracks=new TrackRegistry();
export const angleDifference = (from: number, to: number) => wrapAngle(to-from);
