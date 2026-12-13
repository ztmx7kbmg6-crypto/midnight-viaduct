// Test the actual triangulated scenery against oriented boxes covering the driving surface.
import * as T from 'three';
import assert from 'node:assert/strict';
import {NodeIO} from '@gltf-transform/core';
import {KHRDracoMeshCompression} from '@gltf-transform/extensions';
import codec from 'draco3dgltf';
import {readFile} from 'node:fs/promises';
import {tracks} from '../src/shared/tracks.ts';
import {buildLandscape,loadTerrain} from '../src/client/scene.ts';
T.TextureLoader.prototype.load=()=>new T.Texture();
globalThis.document={createElement:()=>({getContext:()=>({strokeRect(){},fillText(){},fillRect(){}})})};
const io=new NodeIO().registerExtensions([KHRDracoMeshCompression]).registerDependencies({'draco3d.decoder':await codec.createDecoderModule()});
const triangle=new T.Triangle(), local=new T.Triangle(), bounds=new T.Box3();
globalThis.fetch=async path=>({ok:true,json:async()=>JSON.parse(await readFile('public'+path,'utf8'))});
const checks=[];
for(const [id,track] of tracks){
  const region=track.route.region??id;
  const grid=new Map(), hits=new Map();
  const visit=(minX,maxX,minZ,maxZ,fn)=>{
    for(let x=Math.floor(minX/20);x<=Math.floor(maxX/20);x++)
      for(let z=Math.floor(minZ/20);z<=Math.floor(maxZ/20);z++)fn(x*65536+z);
  };
  const half=track.route.width/2-.25;
  const volume=new T.Box3(new T.Vector3(-half,.25,-track.spacing/2),new T.Vector3(half,3.8,track.spacing/2));
  for(let i=0;i<track.points.length-1;i++){
    const s=(i+.5)*track.spacing,p=track.at(s),r=half+2;
    const transform=new T.Matrix4().makeRotationY(p.heading).setPosition(p.x,p.y,p.z).invert();
    const segment={s,transform};
    visit(p.x-r,p.x+r,p.z-r,p.z+r,key=>{
      if(!grid.has(key))grid.set(key,[]);
      grid.get(key).push(segment);
    });
  }
  const seen=new Set();
  function inspect(xyz,index,matrix,name){
    assert(index.length>0 && index.length%3===0,name);
    seen.add(name);
    for(let i=0;i<index.length;i+=3){
      triangle.a.fromArray(xyz,index[i]*3).applyMatrix4(matrix);
      triangle.b.fromArray(xyz,index[i+1]*3).applyMatrix4(matrix);
      triangle.c.fromArray(xyz,index[i+2]*3).applyMatrix4(matrix);
      bounds.setFromPoints([triangle.a,triangle.b,triangle.c]);
      visit(bounds.min.x,bounds.max.x,bounds.min.z,bounds.max.z,key=>{
        const cells=grid.get(key);
        if(!cells)return;
        for(const {transform,s} of cells){
          local.a.copy(triangle.a).applyMatrix4(transform);
          local.b.copy(triangle.b).applyMatrix4(transform);
          local.c.copy(triangle.c).applyMatrix4(transform);
          if(volume.intersectsTriangle(local)){
            if(process.env.DEBUG_CLEAR && !hits.has(name))console.log(id,name,s,local,triangle);
            if(!hits.has(name))hits.set(name,new Set());
            hits.get(name).add(Math.round(s));
          }
        }
      });
    }
  }
  const world=buildLandscape(track,{local:new T.Vector3(),beam:new T.Vector3(),illuminated:{value:1}});
  new T.Group().add(world.group);
  const elevation=world.mountain?await loadTerrain(region,world):undefined;
  world.group.updateMatrixWorld(true);
  world.group.traverse(o=>{
    if(!o.isMesh)return;
    const geom=o.geometry;
    const index=geom.index?.array??Array.from({length:geom.attributes.position.count},(_,i)=>i);
    if(o.isInstancedMesh){
      const matrix=new T.Matrix4(),size=new T.Vector3();
      for(let i=0;i<o.count;i++){
        o.getMatrixAt(i,matrix);size.setFromMatrixScale(matrix);
        if(geom.type==='CylinderGeometry'&&o.material!==world.building){
          inspect(geom.attributes.position.array,index,matrix.premultiply(o.matrixWorld),'barrel');continue;
        }
        if(o.userData.plants==='crown'){
          inspect(geom.attributes.position.array,index,matrix.premultiply(o.matrixWorld),'tree');continue;
        }
        if(o.material!==world.building && !(geom.type==='BoxGeometry'&&size.y>1.2))continue;
        inspect(geom.attributes.position.array,index,matrix.premultiply(o.matrixWorld),o.material===world.building?'office':'support');
      }
    }else if(o.material.vertexColors || (geom.type==='BufferGeometry'&&o.material.map&&!world.reflections.includes(o)))inspect(geom.attributes.position.array,index,o.matrixWorld,geom.type==='PlaneGeometry'?'terrain':o.material.vertexColors?'deck':'barrier');
  });
  const required=['barrier','support'];
  if(world.mountain)required.push('terrain','tree');
  if(['city','port'].includes(track.route.environment))required.push('deck','office','barrel');
  for(const name of required)assert(seen.has(name),id+' missing '+name);
  checks.push({id,region,inspect,hits,elevation,seen});
}
for(const region of ['c1','daikoku','b','hakone']){
  const dir='public/city/'+region+'/';
  const {tiles}=JSON.parse(await readFile(dir+'manifest.json','utf8'));
  assert(tiles.length>0,region);
  for(const tile of tiles){
    const doc=await io.read(dir+tile.file);
    for(const node of doc.getRoot().listNodes())for(const prim of node.getMesh()?.listPrimitives()??[]){
      for(const test of checks)if(test.region===region){
        const matrix=new T.Matrix4().fromArray(node.getWorldMatrix());
        const positions=prim.getAttribute('POSITION').getArray();
        if(test.elevation){
          let bottom=Infinity;
          for(let i=1;i<positions.length;i+=3)bottom=Math.min(bottom,positions[i]+matrix.elements[13]);
          matrix.elements[13]+=test.elevation(tile.x,tile.z)-bottom;
        }
        test.inspect(positions,prim.getIndices().getArray(),matrix,tile.file);
      }
    }
  }
}
assert.equal(checks.length,20);
for(const {id,hits,region,seen} of checks){
  if(region!=='iroha')assert([...seen].some(name=>name.endsWith('.glb')),id+' missing city geometry');
  console.log(id,hits.size?Array.from(hits,([k,v])=>[k,v.size,[...v].slice(0,3)]):'clear');
  if(hits.size)process.exitCode=1;
}
