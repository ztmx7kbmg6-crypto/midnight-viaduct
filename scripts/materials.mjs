import {mkdir,writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
const folder='public/materials';
await mkdir(folder,{recursive:true});
async function get(url){
  const response=await fetch(url,{headers:{'User-Agent':'MidnightViaduct/1.0 asset preparation'}});
  if(!response.ok) throw Error(response.status+' '+url);
  return response;
}
for(const name of ['asphalt_02','precast_concrete_wall','metal_plate_02','concrete_wall_004','japanese_cedar_bark','forest_ground_04','forest_leaves_02']){
  if(process.argv.length>2&&!process.argv.includes(name))continue;
  const maps=await (await get('https://api.polyhaven.com/files/'+name)).json();
  const size=name==='asphalt_02'?'2k':'1k';
  await Promise.all(['Diffuse','nor_gl','Rough'].map(async key=>{
    const asset=maps[key][size].jpg;
    const bytes=Buffer.from(await (await get(asset.url)).arrayBuffer());
    if(createHash('md5').update(bytes).digest('hex')!==asset.md5) throw Error(asset.url);
    await writeFile(folder+'/'+name+'-'+key+'.jpg',bytes);
    console.log(asset.url);
  }));
}
for(const name of ['kloofendal_48d_partly_cloudy_puresky','qwantani_night_puresky','overcast_soil_puresky']){
  if(process.argv.length>2&&!process.argv.includes(name))continue;
  const url='https://dl.polyhaven.org/file/ph-assets/HDRIs/hdr/1k/'+name+'_1k.hdr';
  await writeFile(folder+'/'+name+'.hdr',Buffer.from(await (await get(url)).arrayBuffer()));
}
