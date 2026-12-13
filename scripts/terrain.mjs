import { PNG } from 'pngjs';
import { mkdir, writeFile } from 'node:fs/promises';
import { tracks } from '../src/shared/tracks.ts';

const zoom=14, pixels=256*2**zoom;
const source='https://cyberjapandata.gsi.go.jp/xyz/dem_png';
const step=20;
const elevationTiles=new Map();
function tile(x,y){
  const key=x+'/'+y;
  if(!elevationTiles.has(key))elevationTiles.set(key,(async()=>{
    for(let attempt=0;attempt<3;attempt++){
      try {
        const response=await fetch(source+'/'+zoom+'/'+key+'.png',{signal:AbortSignal.timeout(25000)});
        if(response.status===404)return null;
        if(!response.ok)throw new Error('HTTP '+response.status);
        return PNG.sync.read(Buffer.from(await response.arrayBuffer()));
      }catch(error){if(attempt===2)throw new Error('Terrain tile '+key,{cause:error});}
    }
  })());
  return elevationTiles.get(key);
}
function mercator(lon,lat){
  const angle=lat*Math.PI/180;
  return [(lon+180)/360*pixels,(1-Math.asinh(Math.tan(angle))/Math.PI)/2*pixels];
}
function pixelAt(x,y){
  const px=Math.floor(x),py=Math.floor(y);
  return tile(Math.floor(px/256),Math.floor(py/256)).then(img=>{
    if(!img)return 0;
    const i=((py%256)*256+px%256)*4;
    const n=img.data[i]*65536+img.data[i+1]*256+img.data[i+2];
    return n===8388608 ? 0 : (n<8388608 ? n : n-16777216)*.01;
  });
}
for(const id of ['hakone','iroha']){
  const track=tracks.get(id);
  const [lon,lat]=track.route.origin;
  const near=(id==="iroha"?[...track.points,...tracks.get("iroha-0").points]:track.points).filter((_,i)=>i%3===0||i===track.points.length-1);
  const space=1250;
  const x=Math.floor((Math.min(...near.map(p=>p.x))-space)/step)*step;
  const z=Math.floor((Math.min(...near.map(p=>p.z))-space)/step)*step;
  const cols=1+Math.ceil((Math.max(...near.map(p=>p.x))+space-x)/step);
  const rows=1+Math.ceil((Math.max(...near.map(p=>p.z))+space-z)/step);
  const lookup=(x,z)=>pixelAt(...mercator(lon+x/(111320*Math.cos(lat*Math.PI/180)),lat-z/110950));
  const heights=await Promise.all(Array.from({length:rows*cols},async(_,i)=>{
    const px=x+(i%cols)*step, pz=z+Math.floor(i/cols)*step;
    let distance2=Infinity, roadY=track.points[0].y;
    for(const p of near){
      const squared=(p.x-px)**2+(p.z-pz)**2;
      if(squared<distance2){distance2=squared;roadY=p.y;}
    }
    const d=Math.sqrt(distance2), raw=await lookup(px,pz);
    const nearRoad=roadY-1.2;
    const offRoad=raw;
    const influence=Math.max(0,Math.min(1,(d-28)/172));
    return Math.round((nearRoad+(offRoad-nearRoad)*influence*influence*(3-2*influence))*10);
  }));
  await mkdir('public/terrain',{recursive:true});
  await writeFile('public/terrain/'+id+'.json',JSON.stringify({x,z,cols,rows,step,heights,source,attribution:'国土地理院 標高タイル（DEM10B）を加工して使用'})+'\n');
  console.log(id,cols,rows,'terrain grid ready');
}
