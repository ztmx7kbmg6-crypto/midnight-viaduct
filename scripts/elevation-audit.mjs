import assert from 'node:assert/strict';
import {mkdir,writeFile} from 'node:fs/promises';
import {tracks} from '../src/shared/tracks.ts';
import {createGsiDemSampler} from './gsi-dem.mjs';

const accessed=new Date().toISOString().slice(0,10);
const elevation=createGsiDemSampler();
const samples=[];
for(const id of ['hakone','iroha','iroha-0']){
  const track=tracks.get(id);
  const stride=Math.max(1,Math.floor(30/track.spacing));
  let valid=0;
  for(let i=0;i<track.points.length;i+=stride){
    const p=track.points[i];
    const lon=track.route.origin[0]+p.x/(111320*Math.cos(track.route.origin[1]*Math.PI/180));
    const lat=track.route.origin[1]-p.z/110950;
    const ground=await elevation(lon,lat);
    if(!ground)continue;
    valid++;
    samples.push({route:id,s:Math.round(i*track.spacing),lon:Number(lon.toFixed(7)),lat:Number(lat.toFixed(7)),roadM:Number(p.y.toFixed(2)),demM:Number(ground.meters.toFixed(2)),deltaM:Number((p.y-ground.meters).toFixed(2)),source:ground.source,zoom:ground.zoom});
  }
  assert.ok(valid>track.length/40,`${id}: too few DEM samples (${valid})`);
  console.log(`${id}: ${valid} DEM samples`);
}
assert.ok(samples.length>1000,'Expected dense mountain centerline sampling');
const output={source:'Geospatial Information Authority of Japan elevation tiles',sourceUrl:'https://maps.gsi.go.jp/development/ichiran.html',accessed,license:'国土地理院コンテンツ利用規約に基づく標高タイル加工・出典明示',intervalMeters:30,samples};
await mkdir('data',{recursive:true});
await writeFile('data/elevation-audit.json',JSON.stringify(output)+'\n');
for(const id of ['hakone','iroha','iroha-0']){
  const values=samples.filter(sample=>sample.route===id).map(sample=>sample.deltaM).sort((a,b)=>a-b);
  const abs=values.map(Math.abs).sort((a,b)=>a-b);
  const mean=values.reduce((sum,value)=>sum+value,0)/values.length;
  console.log(`${id}: road minus DEM mean ${mean.toFixed(1)} m, median ${values[Math.floor(values.length/2)].toFixed(1)} m, |delta| p90 ${abs[Math.floor(abs.length*.9)].toFixed(1)} m`);
}
console.log(`Wrote ${samples.length} raw ground-elevation comparisons to data/elevation-audit.json`);
