import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {tracks,routes,angleDifference} from '../src/shared/tracks.ts';

assert.equal(routes.length,20,'Expected five road regions with four layouts each');
const minimums={c1:13000,b:24000,daikoku:16000,hakone:12000,iroha:9000,'iroha-0':12000};
for(const [id,minimum] of Object.entries(minimums)){
  const track=tracks.get(id);
  assert.ok(track,`Missing road layout ${id}`);
  assert.ok(track.length>=minimum,`${id} is too short: ${Math.round(track.length)} m`);
  console.log(id,`${(track.length/1000).toFixed(2)} km`);
}

// Keep visible bridge/tunnel/merge geometry aligned with mapped motorway
// spans. OSM way IDs and chainages are retained in data/route-features.json.
const mapped=JSON.parse(await readFile('data/route-features.json','utf8'));
assert.equal(mapped.license,'© OpenStreetMap contributors, ODbL 1.0');
function polylineChainage(anchors,origin){
  const meters=[0],scaleX=111320*Math.cos(origin[1]*Math.PI/180),scaleZ=110950;
  for(let i=1;i<anchors.length;i++){
    const a=anchors[i-1],b=anchors[i];
    meters.push(meters.at(-1)+Math.hypot((b[0]-a[0])*scaleX,(a[1]-b[1])*scaleZ));
  }
  return meters;
}
const primary=new Set(['c1','b','daikoku','hakone','iroha','iroha-0']);
for(const route of routes){
  const track=tracks.get(route.id),actual=route.features;
  let expected=[];
  if(primary.has(route.id)){
    expected=mapped.features.filter(feature=>feature.route===route.id);
  }else{
    const [base,indexText]=route.id.split('-'),index=Number(indexText);
    const climbing=base==='iroha'&&index!==1;
    const sourceId=climbing?'iroha-0':base;
    const sourceRoute=routes.find(candidate=>candidate.id===sourceId);
    const sourceTrack=tracks.get(sourceId);
    assert.ok(sourceRoute&&sourceTrack,`${route.id} has no mapped parent route ${sourceId}`);
    const sourceAnchors=sourceRoute.anchors,meters=polylineChainage(sourceAnchors,sourceRoute.origin);
    let start=0,end=sourceAnchors.length;
    if(climbing&&index===2)end=Math.floor(sourceAnchors.length*.8);
    else if(!climbing){
      start=index===2?Math.floor(sourceAnchors.length*.19):0;
      end=index===1?Math.ceil(sourceAnchors.length*.83):sourceAnchors.length;
    }
    const sourceScale=sourceTrack.length/meters.at(-1);
    const sourceStart=meters[start]*sourceScale,sourceEnd=meters[end-1]*sourceScale;
    const reverse=!climbing&&index!==1;
    for(const feature of mapped.features.filter(item=>item.route===sourceId)){
      const lo=Math.max(sourceStart,feature.fromMeters),hi=Math.min(sourceEnd,feature.toMeters);
      if(hi<=lo)continue;
      const from=(reverse?sourceEnd-hi:lo-sourceStart)/(sourceEnd-sourceStart)*track.length;
      const to=(reverse?sourceEnd-lo:hi-sourceStart)/(sourceEnd-sourceStart)*track.length;
      expected.push({...feature,fromMeters:from,toMeters:to});
    }
  }
  assert.equal(actual.length,expected.length,`${route.id} feature count differs from mapped OSM spans`);
  for(const feature of expected){
    const match=actual.find(([a,b,type])=>type===feature.type&&
      Math.abs(a*track.length-feature.fromMeters)<=35&&
      Math.abs(b*track.length-feature.toMeters)<=35);
    assert.ok(match,`${route.id} ${feature.type} at ${feature.fromMeters.toFixed(0)}-${feature.toMeters.toFixed(0)} m is not aligned with OSM ways ${feature.ways.join(',')}`);
  }
  console.log(`${route.id} mapped feature spans: ${expected.length} verified against OSM way references`);
}

// Count strong 180-degree direction changes in a 90 m window. Nearby maxima
// within 75 m belong to one turn. This is a reproducible geometry proxy, not
// the road authority's numbered hairpin inventory.
function hairpins(track){
  const turns=[];
  for(let s=45;s<track.length-45;s+=3){
    let angle=0;
    for(let at=s-45;at<s+45;at+=3)
      angle+=angleDifference(track.at(at).heading,track.at(at+3).heading);
    const magnitude=Math.abs(angle);
    if(magnitude<2.15)continue;
    const previous=turns.at(-1);
    if(previous&&s-previous.s<75){
      if(magnitude>previous.magnitude)turns[turns.length-1]={s,magnitude};
    }else turns.push({s,magnitude});
  }
  return turns.length;
}
const downhill=hairpins(tracks.get('iroha'));
const uphill=hairpins(tracks.get('iroha-0'));
assert.ok(downhill>=24,`First Iroha has only ${downhill} strong direction changes`);
assert.ok(uphill>=20,`Second Iroha has only ${uphill} strong direction changes`);
assert.ok(downhill+uphill>=48,`Combined Iroha direction changes: ${downhill+uphill}`);
console.log(`Iroha geometry proxy: downhill ${downhill}, uphill ${uphill}, total ${downhill+uphill} (official road count: 48)`);

// Check the transformed route anchors against the source OSM/OSRM centerlines.
// Point-to-segment distance avoids treating the source line's uneven node spacing
// as an error. Iroha's safety spacing pass has a slightly wider tolerance.
const source=JSON.parse(await readFile('data/roads.json','utf8'));
function distanceToSegment(point,a,b,origin){
  const scaleX=111320*Math.cos(origin[1]*Math.PI/180),scaleZ=110950;
  const px=(point[0]-origin[0])*scaleX,pz=(origin[1]-point[1])*scaleZ;
  const ax=(a[0]-origin[0])*scaleX,az=(origin[1]-a[1])*scaleZ;
  const bx=(b[0]-a[0])*scaleX,bz=(a[1]-b[1])*scaleZ;
  const length2=bx*bx+bz*bz;
  if(length2<1e-8)return Math.hypot(px-ax,pz-az);
  const t=Math.max(0,Math.min(1,((px-ax)*bx+(pz-az)*bz)/length2));
  return Math.hypot(px-ax-t*bx,pz-az-t*bz);
}
for(const route of routes){
  const base=route.region??route.id;
  const sourceId=base==='iroha'&&route.id!=='iroha'&&route.id!=='iroha-1'?'climb':base;
  const line=source[sourceId];
  assert.ok(line,`${route.id} has no source centerline ${sourceId}`);
  const distances=route.anchors.map(point=>{
    let nearest=Infinity;
    for(let i=1;i<line.length;i++)nearest=Math.min(nearest,distanceToSegment(point,line[i-1],line[i],route.origin));
    return nearest;
  }).sort((a,b)=>a-b);
  const p95=distances[Math.floor((distances.length-1)*.95)];
  const max=distances.at(-1);
  const limit=base==='iroha'?10:5;
  assert.ok(max<=limit,`${route.id} departs ${max.toFixed(1)} m from its source centerline (limit ${limit} m)`);
  console.log(`${route.id} centerline deviation: p95 ${p95.toFixed(1)} m, max ${max.toFixed(1)} m`);
}

// Check driving direction against the ordered source polyline. A route can be
// geometrically close while traversing the road backwards, so distance alone
// does not prove the correct race direction.
for(const route of routes){
  const base=route.region??route.id;
  const sourceId=base==='iroha'&&route.id!=='iroha'&&route.id!=='iroha-1'?'climb':base;
  const line=source[sourceId],scaleX=111320*Math.cos(route.origin[1]*Math.PI/180),scaleZ=110950;
  const stride=Math.max(1,Math.floor(route.anchors.length/60)),dots=[];
  for(let k=5;k<route.anchors.length-5;k+=stride){
    const point=route.anchors[k],prev=route.anchors[k-3],next=route.anchors[k+3];
    const rx=(next[0]-prev[0])*scaleX,rz=(prev[1]-next[1])*scaleZ;
    let nearest=Infinity,best=0;
    for(let i=1;i<line.length;i++){
      const ax=(line[i-1][0]-point[0])*scaleX,az=(point[1]-line[i-1][1])*scaleZ;
      const bx=(line[i][0]-line[i-1][0])*scaleX,bz=(line[i-1][1]-line[i][1])*scaleZ;
      const len2=bx*bx+bz*bz;
      const t=len2?Math.max(0,Math.min(1,-(ax*bx+az*bz)/len2)):0;
      const d=Math.hypot(ax+t*bx,az+t*bz);
      if(d<nearest){nearest=d;best=i;}
    }
    const a=line[best-1],b=line[best],sx=(b[0]-a[0])*scaleX,sz=(a[1]-b[1])*scaleZ;
    dots.push((rx*sx+rz*sz)/(Math.hypot(rx,rz)*Math.hypot(sx,sz)));
  }
  const alignment=dots.reduce((sum,value)=>sum+Math.abs(value),0)/dots.length;
  const sign=dots.reduce((sum,value)=>sum+value,0)>=0?1:-1;
  const expected=base==='iroha'&&route.id!=='iroha-1'?1:
    route.id===base||route.id.endsWith('-1')?1:-1;
  assert.ok(alignment>.96,`${route.id} heading only aligns ${alignment.toFixed(3)} with source road`);
  assert.equal(sign,expected,`${route.id} traverses its source road in the wrong direction`);
  console.log(`${route.id} source direction: ${sign>0?'forward':'reverse'}, alignment ${alignment.toFixed(3)}`);
}

// Elevation values are game-space heights sampled from the route source; the
// source centerline JSON contains no altitude channel. Verify derived variants
// preserve those heights and every route grade remains within road-like bounds.
for(const route of routes){
  const base=route.region??route.id,track=tracks.get(route.id);
  const mountain=route.environment==='mountain';
  const maxGrade=Math.max(...track.points.map(point=>Math.abs(point.grade)));
  const range=Math.max(...route.anchors.map(point=>point[2]))-Math.min(...route.anchors.map(point=>point[2]));
  assert.ok(maxGrade<=(mountain?.12:.03),`${route.id} has an implausible grade spike ${maxGrade.toFixed(3)}`);
  assert.ok(mountain?range>150:range<35,`${route.id} elevation range ${range.toFixed(1)} m does not match its terrain`);
  if(route.id!==base&&route.id!=='iroha-0'){
    const parentId=base==='iroha'&&route.id!=='iroha-1'?'iroha-0':base;
    const parent=routes.find(candidate=>candidate.id===parentId);
    const heights=new Map(parent.anchors.map(point=>[point[0]+','+point[1],point[2]]));
    for(const point of route.anchors){
      const height=heights.get(point[0]+','+point[1]);
      assert.ok(height!==undefined,`${route.id} anchor ${point[0]},${point[1]} is not on ${parentId}`);
      assert.ok(Math.abs(height-point[2])<.001,`${route.id} changed source elevation at ${point[0]},${point[1]}`);
    }
  }
  if(track.closed)assert.ok(Math.abs(route.anchors[0][2]-route.anchors.at(-1)[2])<.5,`${route.id} closed-loop elevation does not meet`);
  console.log(`${route.id} elevation: range ${range.toFixed(1)} m, max grade ${maxGrade.toFixed(3)}`);
}
