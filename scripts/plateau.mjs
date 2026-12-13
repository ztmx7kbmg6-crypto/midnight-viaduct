import { NodeIO, Document } from '@gltf-transform/core';
import { KHRDracoMeshCompression } from '@gltf-transform/extensions';
import { draco, weld, dedup } from '@gltf-transform/functions';
import codec from 'draco3dgltf';
import { mkdir, rename, writeFile } from 'node:fs/promises';
import { localPoint, tracks } from '../src/shared/tracks.ts';

const area = {c1:['13101','13102','13103'],b:['14131','13108','13109','13111','13123'],daikoku:['13111','14131','14132','14101','14102','14103'],hakone:['14382']};
const selected = process.argv.slice(2);
if (selected.some(id=>!Object.hasOwn(area,id))) throw new Error('Use c1, b, daikoku, hakone or omit arguments.');
const base='https://api.plateauview.mlit.go.jp/datacatalog/3dtiles/';
const io=new NodeIO().registerExtensions([KHRDracoMeshCompression]).registerDependencies({
  'draco3d.decoder':await codec.createDecoderModule(),
  'draco3d.encoder':await codec.createEncoderModule(),
});
const RAD = Math.PI/180;
const A = 6378137, E = 0.00669437999014;
const approximateGeoid = 36;
async function download(url,format) {
  for (let i=0;i<3;i++) {
    try {
      const r=await fetch(url,{signal:AbortSignal.timeout(26000)});
      if (!r.ok) throw new Error('HTTP '+r.status);
      return {body:await r[format](),url:r.url};
    } catch(e) {
      if (i===2) throw new Error('PLATEAU download failed '+url,{cause:e});
      await new Promise(r=>setTimeout(r,500*(i+1)));
    }
  }
}
function ecef(lon,lat) {
  const n=A/Math.sqrt(1-E*Math.sin(lat)**2);
  return [n*Math.cos(lat)*Math.cos(lon),n*Math.cos(lat)*Math.sin(lon),n*(1-E)*Math.sin(lat)];
}
function matrixAt(lon,lat) {
  return [[-Math.sin(lon),Math.cos(lon),0],
    [Math.cos(lat)*Math.cos(lon),Math.cos(lat)*Math.sin(lon),Math.sin(lat)],
    [Math.sin(lat)*Math.cos(lon),Math.sin(lat)*Math.sin(lon),-Math.cos(lat)]];
}
function dot(a,b) {return a[0]*b[0]+a[1]*b[1]+a[2]*b[2];}
function splitB3dm(bytes) {
  if (bytes.toString('ascii',0,4)!=='b3dm') throw new Error('Expected PLATEAU B3DM');
  const lengths=[12,16,20,24].map(i=>bytes.readUInt32LE(i));
  const table=lengths[0] ? JSON.parse(bytes.toString('utf8',28,28+lengths[0]).replace(/\0+$/,'')) : {};
  const glb=bytes.subarray(28+lengths.reduce((a,b)=>a+b,0));
  const header=JSON.parse(glb.toString('utf8',20,20+glb.readUInt32LE(12)).trim());
  return {glb,center:header.extensions?.CESIUM_RTC?.center ?? table.RTC_CENTER ?? [0,0,0]};
}
async function gather(url,track,nodes,out,used) {
  if (used.has(url)) return;
  used.add(url);
  const {body,url:resolved}=await download(url,'json');
  const corners = region => [
    localPoint(region[0]/RAD,region[3]/RAD,0,track.route.origin),
    localPoint(region[2]/RAD,region[1]/RAD,0,track.route.origin),
  ];
  const overlaps = (region,range)=>!region || (() => {
    const [[x0,,z0],[x1,,z1]]=corners(region);
    return nodes.some(p=>p.x>x0-range&&p.x<x1+range&&p.z>z0-range&&p.z<z1+range);
  })();
  async function walk(node) {
    if (node.transform && node.transform.some((v,i)=>v!==Number(i%5===0))) throw new Error('Unexpected source tile transform at '+resolved);
    if (!overlaps(node.boundingVolume?.region,450)) return;
    const c=node.content;
    if (c?.uri && overlaps(c.boundingVolume?.region ?? node.boundingVolume?.region,360)) {
      const uri=new URL(c.uri,resolved).href;
      if (uri.endsWith('.json')) await gather(uri,track,nodes,out,used);
      else if (uri.endsWith('.b3dm')) out.set(uri,uri);
    }
    for (const child of node.children??[]) await walk(child);
  }
  await walk(body.root);
}
function clipGroups(batch,positions,corridor,edge) {
  const boxes=new Map();
  const count=positions.length/3;
  for (let i=0;i<count;i++) {
    const id=batch?.[i] ?? 0, x=positions[i*3],z=positions[i*3+2];
    const b=boxes.get(id) ?? [Infinity,Infinity,-Infinity,-Infinity];
    b[0]=Math.min(b[0],x); b[1]=Math.min(b[1],z); b[2]=Math.max(b[2],x); b[3]=Math.max(b[3],z);
    boxes.set(id,b);
  }
  const accepted=new Set();
  for (const [id,[x0,z0,x1,z1]] of boxes) {
    const inside=(p,margin)=>p.x>x0-margin&&p.x<x1+margin&&p.z>z0-margin&&p.z<z1+margin;
    if (corridor.some(p=>inside(p,480)) && !corridor.some(p=>inside(p,edge))) accepted.add(id);
  }
  return accepted;
}
async function convert(url,track,origin,matrix) {
  const {body}=await download(url,'arrayBuffer');
  const {glb,center}=splitB3dm(Buffer.from(body));
  const json=await io.binaryToJSON(glb);
  for (const key of ['extensionsUsed','extensionsRequired']) json.json[key]=json.json[key]?.filter(name=>name!=='CESIUM_RTC');
  if(json.json.extensions) delete json.json.extensions.CESIUM_RTC;
  const d=await io.readJSON(json);
  const out=new Document(), buffer=out.createBuffer(), scene=out.createScene(), mesh=out.createMesh();
  const bounds=[Infinity,Infinity,-Infinity,-Infinity];
  const corridor=track.points;
  for (const primitive of d.getRoot().listMeshes().flatMap(m=>m.listPrimitives())) {
    const source=primitive.getAttribute('POSITION').getArray();
    const xyz=new Float32Array(source.length);
    const normals=primitive.getAttribute('NORMAL')?.getArray();
    const transformedNormals=normals && new Float32Array(normals.length);
    for (let i=0;i<source.length;i+=3) {
      const p=[source[i]+center[0]-origin[0],-source[i+2]+center[1]-origin[1],source[i+1]+center[2]-origin[2]];
      xyz[i]=dot(matrix[0],p);
      xyz[i+1]=dot(matrix[1],p)-approximateGeoid+(xyz[i]**2+dot(matrix[2],p)**2)/(2*A);
      xyz[i+2]=dot(matrix[2],p);
      if (normals) {
        const n=[normals[i],-normals[i+2],normals[i+1]];
        for (let j=0;j<3;j++) transformedNormals[i+j]=dot(matrix[j],n);
      }
    }
    const ids=primitive.getAttribute('_BATCHID')?.getArray();
    const groups=clipGroups(ids,xyz,corridor,track.route.width/2+4);
    const indices=primitive.getIndices()?.getArray() ?? Array.from({length:source.length/3},(_,i)=>i);
    const mapping=new Map(), verts=[], faces=[], norm=[];
    for (let i=0;i<indices.length;i+=3) {
      const a=indices[i],b=indices[i+1],c=indices[i+2];
      if (!groups.has(ids?.[a]??0)) continue;
      for (const vertex of [a,b,c]) {
        if (!mapping.has(vertex)) {
          const j=vertex*3, [x,y,z]=xyz.subarray(j,j+3);
          mapping.set(vertex,verts.length/3);
          verts.push(x,y,z);
          if (transformedNormals) norm.push(...transformedNormals.subarray(j,j+3));
          bounds[0]=Math.min(bounds[0],x); bounds[1]=Math.min(bounds[1],z);
          bounds[2]=Math.max(bounds[2],x); bounds[3]=Math.max(bounds[3],z);
        }
        faces.push(mapping.get(vertex));
      }
    }
    if (!faces.length) continue;
    const accessor=(type,array)=>out.createAccessor().setType(type).setArray(array).setBuffer(buffer);
    const p=out.createPrimitive().setIndices(accessor('SCALAR',new Uint32Array(faces))).setAttribute('POSITION',accessor('VEC3',new Float32Array(verts)));
    if (norm.length) p.setAttribute('NORMAL',accessor('VEC3',new Float32Array(norm)));
    mesh.addPrimitive(p);
  }
  if (!mesh.listPrimitives().length) return null;
  const x=Math.round((bounds[0]+bounds[2])/2), z=Math.round((bounds[1]+bounds[3])/2);
  for (const p of mesh.listPrimitives()) {
    const a=p.getAttribute('POSITION').getArray();
    for (let i=0;i<a.length;i+=3) { a[i]-=x; a[i+2]-=z; }
  }
  scene.addChild(out.createNode().setMesh(mesh).setTranslation([x,0,z]));
  await out.transform(weld(),dedup(),draco({quantizePosition:14,quantizeNormal:9,encodeSpeed:7,decodeSpeed:8}));
  return {bytes:await io.writeBinary(out),x,z};
}
for (const id of selected.length ? selected : Object.keys(area)) {
  const track=tracks.get(id), nodes=track.points.filter((_,i)=>i%13===0), urls=new Map();
  const sources=area[id].map(ward=>base+ward+'-bldg-lod1-texture-latest/tileset.json');
  await Promise.all(sources.map(url=>gather(url,track,nodes,urls,new Set())));
  const [lon,lat]=track.route.origin.map(v=>v*RAD);
  const origin=ecef(lon,lat),matrix=matrixAt(lon,lat), queue=[...urls.keys()].sort(), tiles=[];
  console.log(id,queue.length,'candidate tiles');
  const path='public/city/'+id;
  await mkdir(path,{recursive:true});
  let cursor=0;
  await Promise.all(Array.from({length:5},async()=>{
    while (cursor<queue.length) {
      const i=cursor++, url=queue[i];
      const data=await convert(url,track,origin,matrix);
      if (!data) continue;
      const hash=(await import('node:crypto')).createHash('sha256').update(data.bytes).digest('hex').slice(0,14);
      const file='tile-'+hash+'.glb';
      await writeFile(path+'/'+file,data.bytes);
      tiles.push({file,x:data.x,z:data.z,source:url});
    }
  }));
  if (!tiles.length) throw new Error('No PLATEAU tiles extracted for '+id);
  const manifest={attribution:'国土交通省 Project PLATEAU 3D都市モデルを加工して使用',license:'https://www.mlit.go.jp/plateau/site-policy/',sources,tiles:tiles.sort((a,b)=>a.file.localeCompare(b.file))};
  await writeFile(path+'/manifest.json.tmp',JSON.stringify(manifest,null,2)+'\n');
  await rename(path+'/manifest.json.tmp',path+'/manifest.json');
  console.log(id,tiles.length,'GLB tiles written');
}

await import('./occupancy.mjs');
