import {readFile,writeFile} from 'node:fs/promises';
import {NodeIO} from '@gltf-transform/core';
import {KHRDracoMeshCompression} from '@gltf-transform/extensions';
import codec from 'draco3dgltf';
const io=new NodeIO().registerExtensions([KHRDracoMeshCompression]).registerDependencies({
  'draco3d.decoder':await codec.createDecoderModule()
});
const regions={};
for(const region of ['c1','daikoku']){
  const dir='public/city/'+region+'/';
  const manifest=JSON.parse(await readFile(dir+'manifest.json','utf8'));
  const cells=new Set();
  for(const tile of manifest.tiles){
    const doc=await io.read(dir+tile.file);
    for(const mesh of doc.getRoot().listMeshes())for(const primitive of mesh.listPrimitives()){
      const xyz=primitive.getAttribute('POSITION').getArray();
      for(let i=0;i<xyz.length;i+=3){
        const x=Math.floor((xyz[i]+tile.x)/20);
        const z=Math.floor((xyz[i+2]+tile.z)/20);
        cells.add(x*1024+z);
      }
    }
  }
  regions[region]=[...cells].sort((a,b)=>a-b);
  console.log(region,cells.size);
}
await writeFile('src/client/occupancy.json',JSON.stringify(regions)+'\n');
