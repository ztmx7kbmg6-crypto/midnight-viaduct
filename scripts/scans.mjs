import {NodeIO} from '@gltf-transform/core';
import {draco} from '@gltf-transform/functions';
import {KHRDracoMeshCompression,ALL_EXTENSIONS} from '@gltf-transform/extensions';
import codec from 'draco3dgltf';
import {writeFile} from 'node:fs/promises';
const jobs=[
 ['g500','40570e04d85642c886b0ff64ca9b44dd','000-030','Mercedes-Benz G500 (2018)','arttujulin','mercedes-benz-g500-2018-40570e04d85642c886b0ff64ca9b44dd'],
 ['4runner','83a93bf7d87d4b21aae16a65b9014f65','000-032','Day 57: Toyota 4runner','alban','day-57-toyota-4runner-83a93bf7d87d4b21aae16a65b9014f65'],
 ['mustang-scan','d4074b785cf04718b1f91326779ac16e','000-023','Day 124: Mustang','alban','day-124-mustang-d4074b785cf04718b1f91326779ac16e'],
];
const io=new NodeIO().registerExtensions([...ALL_EXTENSIONS]).registerDependencies({'draco3d.decoder':await codec.createDecoderModule(),'draco3d.encoder':await codec.createEncoderModule()});
for(const [id,uid,path,title,author,slug] of jobs){
 const response=await fetch('https://huggingface.co/datasets/allenai/objaverse/resolve/main/glbs/'+path+'/'+uid+'.glb');
 if(!response.ok)throw Error(id+' '+response.status);
 const bytes=new Uint8Array(await response.arrayBuffer());
 const raw=await io.binaryToJSON(bytes), extras=raw.json.asset.extras;
 if(!extras.license.startsWith('CC-BY-4.0')||!extras.author.toLowerCase().startsWith(author.toLowerCase()+' (')||extras.title!==title)throw Error('Unexpected or unverified CC BY attribution '+id);
 const doc=await io.readJSON(raw);
 doc.getRoot().listScenes()[0].setName(id);
 doc.getRoot().listScenes()[0].setExtras({creator:extras.author,license:'CC BY 4.0',attribution:extras.author,title:extras.title,source:'https://sketchfab.com/3d-models/'+slug,objaverse:'https://huggingface.co/datasets/allenai/objaverse'});
 await doc.transform(draco({quantizePosition:14,quantizeNormal:9,encodeSpeed:6,decodeSpeed:8}));
 const out=await io.writeBinary(doc);
 await writeFile('public/vehicles/'+id+'.glb',out);
 console.log(id,bytes.length,out.length,extras.author,extras.title,extras.license);
}
