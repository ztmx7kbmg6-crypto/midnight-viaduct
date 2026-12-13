import {PNG} from 'pngjs';

const datasets=[['dem5a_png',15],['dem5b_png',15],['dem5c_png',15],['dem_png',14]];
export function createGsiDemSampler(){
  const cache=new Map();
  function tile(source,zoom,x,y){
    const key=source+'/'+zoom+'/'+x+'/'+y;
    if(!cache.has(key))cache.set(key,(async()=>{
      for(let attempt=0;attempt<3;attempt++){
        try{
          const response=await fetch(`https://cyberjapandata.gsi.go.jp/xyz/${key}.png`,{signal:AbortSignal.timeout(25000)});
          if(response.status===404)return null;
          if(!response.ok)throw new Error('HTTP '+response.status);
          return PNG.sync.read(Buffer.from(await response.arrayBuffer()));
        }catch(error){if(attempt===2)throw new Error('GSI elevation tile '+key,{cause:error});}
      }
      return null;
    })());
    return cache.get(key);
  }
  return async function sample(lon,lat){
    for(const [source,zoom] of datasets){
      const pixels=256*2**zoom;
      const px=(lon+180)/360*pixels;
      const py=(1-Math.asinh(Math.tan(lat*Math.PI/180))/Math.PI)/2*pixels;
      const ix=Math.floor(px),iy=Math.floor(py),tileX=Math.floor(ix/256),tileY=Math.floor(iy/256);
      const image=await tile(source,zoom,tileX,tileY);
      if(!image)continue;
      const index=((iy%256)*image.width+ix%256)*4;
      const encoded=image.data[index]*65536+image.data[index+1]*256+image.data[index+2];
      if(encoded===8388608)continue;
      return {meters:(encoded<8388608?encoded:encoded-16777216)*.01,source,zoom};
    }
    return null;
  };
}
