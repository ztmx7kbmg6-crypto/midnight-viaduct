import {mkdir,writeFile} from 'node:fs/promises';
const cars='1990s-tuner-coupe 1970s-japanese-coupe 1980s-wedge-sports-car 1990s-supercar blue-rally-hatchback drift-sedan electric-hypercar grand-tourer-coupe group-b-rally-car gt-race-car jdm-tuner-sports-car modern-muscle-car orange-drift-car purple-sports-car rally-sedan silver-sports-car widebody-drift-car widebody-supercar yellow-sports-car white-sports-car'.split(' ');
await mkdir('public/vehicles',{recursive:true});
for(const id of cars){
  const response=await fetch('https://mint.gg/free-3d-models/download/'+id);
  const bytes=Buffer.from(await response.arrayBuffer());
  if(bytes.toString('ascii',0,4)!=='glTF')throw Error(id+' '+response.status);
  await writeFile('public/vehicles/'+id+'.glb',bytes);
}
