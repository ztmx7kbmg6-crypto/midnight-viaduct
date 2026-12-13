// ODbL centreline data. Resample in local metres before smoothing so uneven OSM
// node density doesn't change the radius of switchbacks.
import {readFile,writeFile} from 'node:fs/promises';
import {createGsiDemSampler} from './gsi-dem.mjs';
const roads=JSON.parse(await readFile('data/roads.json','utf8'));
const sampleDem=createGsiDemSampler();
const result={};
for(const [id,points] of Object.entries(roads)){
  const loop=id==='c1', mountain=['iroha','climb','hakone'].includes(id);
  const dx=111320*Math.cos(points[0][1]*Math.PI/180);
  const d=[0];
  for(let i=1;i<points.length;i++){
    const step=Math.hypot((points[i][0]-points[i-1][0])*dx,(points[i][1]-points[i-1][1])*110950);
    d.push(d[i-1]+step);
  }
  const length=d.at(-1), count=Math.ceil(length/(mountain?5:12));
  let j=1;
  const line=[];
  for(let i=0;i<=count;i++){
    const s=length*i/count;
    while(j<d.length-1&&(d[j]<s||d[j]===d[j-1]))j++;
    const f=(s-d[j-1])/Math.max(1e-8,d[j]-d[j-1]);
    line.push(points[j-1].map((x,k)=>x+f*(points[j][k]-x)));
  }
  const smoothed=line.map((_,i)=>{
    const t=i/count;
    const p=[0,1].map(k=>{
      let sum=0,w=0;
      for(let j=-5;j<=5;j++){
        const q=loop?(i+j+count)%count:Math.max(0,Math.min(count,i+j));
        const weight=Math.exp(-.5*(j/(mountain?1.22:1.75))**2);
        sum+=weight*line[q][k];w+=weight;
      }
      return +(sum/w).toFixed(7);
    });
    const oldHeight=id==='iroha'?1280-492*t:id==='climb'?788+492*t:id==='hakone'?990-926*t:18+4*Math.sin(t*8*Math.PI);
    return [...p,oldHeight];
  });
  // Keep sufficient separation between adjacent legs for collision geometry.
  if(id==='iroha'||id==='climb'){
    const coords=smoothed;
    for(let pass=0;pass<10;pass++){
      const delta=coords.map(()=>[0,0]);
      for(let i=0;i<coords.length;i++){
        for(let j=i+4;j<Math.min(i+230,coords.length);j++){
          const x=(coords[i][0]-coords[j][0])*dx,z=(coords[i][1]-coords[j][1])*110950;
          if(Math.abs(x)>17||Math.abs(z)>17)continue;
          const length=Math.hypot(x,z);
          const scale=Math.max(0,16.2-length)*.17/Math.max(.01,length);
          delta[i][0]+=x*scale;delta[j][0]-=x*scale;
          delta[i][1]+=z*scale;delta[j][1]-=z*scale;
        }
      }
      for(let i=1;i<coords.length-1;i++)for(const k of [0,1]){
        coords[i][k]+=(delta[i][k]*.5+.25*(delta[i-1][k]+delta[i+1][k]))/(k?110950:dx);
      }
    }
    for(const p of coords)for(const i of [0,1])p[i]=+p[i].toFixed(7);
  }
  if(mountain){
    // Sample official GSI elevation data at the final smoothed road alignment.
    // A 45 m Gaussian window suppresses DEM raster noise before grade limiting.
    const ground=[];
    const coords=smoothed;
    for(let i=0;i<coords.length;i++){
      const lon=coords[i][0],lat=coords[i][1],sample=await sampleDem(lon,lat);
      ground.push(sample?.meters??smoothed[i][2]);
    }
    let profile=ground.map((_,i)=>{
      let value=0,total=0;
      for(let j=-9;j<=9;j++){
        const k=Math.max(0,Math.min(ground.length-1,i+j));
        const w=Math.exp(-.5*(j/4.2)**2); value+=ground[k]*w;total+=w;
      }
      return value/total;
    });
    // The mapped Iroha climb passes through a long tunnel around 9.8–10.8 km.
    // Retain the previous road datum there and blend over 900 m at each end.
    if(id==='climb'){
      const tunnelStart=9806,tunnelEnd=10831,blend=900;
      for(let i=0;i<profile.length;i++){
        const s=i*length/(profile.length-1),old=smoothed[i][2];
        const d=s<tunnelStart?tunnelStart-s:s>tunnelEnd?s-tunnelEnd:0;
        const keep=d===0?1:Math.max(0,1-d/blend);
        profile[i]=profile[i]*(1-keep)+old*keep;
      }
    }
    // Limit the road's longitudinal grade to 9% to avoid DEM spikes and
    // impossible jumps; run forward and backward for a continuous profile.
    const segmentMeters=(i)=>Math.hypot((coords[i][0]-coords[i-1][0])*dx,(coords[i][1]-coords[i-1][1])*110950);
    for(let i=1;i<profile.length;i++){
      const maxDelta=segmentMeters(i)*.09;
      profile[i]=Math.max(profile[i-1]-maxDelta,Math.min(profile[i-1]+maxDelta,profile[i]));
    }
    for(let i=profile.length-2;i>=0;i--){
      const maxDelta=segmentMeters(i+1)*.09;
      profile[i]=Math.max(profile[i+1]-maxDelta,Math.min(profile[i+1]+maxDelta,profile[i]));
    }
    result[id]=coords.map((p,i)=>[p[0],p[1],+profile[i].toFixed(2)]);
  }else result[id]=smoothed.map(p=>[p[0],p[1],+p[2].toFixed(2)]);
  console.log(id,length.toFixed(0),count);
}
for(const path of ['src/shared/roads.json','public/roads.json'])await writeFile(path,JSON.stringify(result)+'\n');
