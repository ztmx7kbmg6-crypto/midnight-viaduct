import {rigCoupe} from './rig.js';
import * as T from 'three';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {DRACOLoader,DRACO_GLTF_CONFIG} from 'three/addons/loaders/DRACOLoader.js';
import {normalizeVehicle} from './vehicle-transform.js';

const decoder=new DRACOLoader().setDecoderPath(DRACO_GLTF_CONFIG).setWorkerLimit(2);
const loader=new GLTFLoader().setDRACOLoader(decoder);
const assetBase=import.meta.env.BASE_URL;
const vehicleAssets:Record<string,string>={ray:'1970s-japanese-coupe',zen:'1980s-wedge-sports-car',oni:'1990s-supercar'};
const minimumVehicleAssets=new Set(['458','g500','4runner','mustang-scan']);
export const hasMinimumVehicleAsset=(id:string)=>minimumVehicleAssets.has(vehicleAssets[id]??id);
function pattern(carbon:boolean,rough=false){
  const size=512;
  const data=new Uint8Array(size*size*4);
  for(let i=0;i<size*size;i++){
    const x=i%size,y=Math.floor(i/size);
    const warp=(Math.floor(x/8)+Math.floor(y/8))%4<2;
    const slope=42*Math.sin((warp?x:y)*Math.PI/4);
    const grain=()=>Math.random()*30-15;
    const red=carbon?(warp?slope:0):grain();
    const green=carbon?(warp?0:slope):grain();
    data.set([128+red,rough?145+slope:128+green,251,255],i*4);
  }
  const map=new T.DataTexture(data,size,size);
  map.wrapS=map.wrapT=T.RepeatWrapping;
  map.repeat.set(10,10);
  map.generateMipmaps=true;
  map.minFilter=T.LinearMipmapLinearFilter;
  map.needsUpdate=true;
  return map;
}
const flakes=pattern(false);
const weave=pattern(true);
const satin=pattern(true,true);
export function paint(color:number){
  return new T.MeshPhysicalMaterial({color,metalness:.85,roughness:.26,clearcoat:1,clearcoatRoughness:.03,normalMap:flakes,side:T.DoubleSide});
}
export function carbon(){
  return new T.MeshPhysicalMaterial({color:0x292d34,normalMap:weave,roughnessMap:satin,roughness:.68,clearcoat:.65});
}
export function release(root:T.Object3D){
  root.traverse(o=>{
    if(!(o instanceof T.Mesh))return;
    o.geometry.dispose();
    for(const m of Array.isArray(o.material)?o.material:[o.material]){
      for(const v of Object.values(m)) if(v instanceof T.Texture && v!==flakes && v!==weave && v!==satin)v.dispose();
      m.dispose();
    }
  });
}
export async function vehicle(id:string,color:number,minimum=false,customPaint?:number,aero=0){
  const asset=vehicleAssets[id]??id;
  const variant=minimum&&minimumVehicleAssets.has(asset)?'minimum/':'';
  let root=(await loader.loadAsync(assetBase+'vehicles/'+variant+asset+'.glb')).scene;
  const scan=['db11','g500','4runner','mustang-scan'].includes(asset);
  const real=['458','g500','4runner','mustang-scan'].includes(asset);
  normalizeVehicle(root,asset);
  const wheels:T.Object3D[]=[];
  const rears:T.MeshPhysicalMaterial[]=[], fronts:T.MeshPhysicalMaterial[]=[];
  root.traverse(o=>{
    if(/^wheel_[fr][lr]$/.test(o.name)) wheels.push(o);
    if(!(o instanceof T.Mesh))return;
    const m=o.material as T.MeshStandardMaterial;
    if(scan){
      const finish=paint(customPaint??0xffffff);
      finish.map=m.map;
      finish.roughness=.39;
      o.material=finish;
    }else if(!real){
      const body=paint(customPaint??0xffffff);
      body.map=m.map;
      if(m.normalMap)body.normalMap=m.normalMap;
      body.clearcoatNormalMap=flakes;
      body.roughnessMap=m.roughnessMap;
      body.metalnessMap=m.metalnessMap;
      body.roughness=.73;
      o.material=body;
    }else if(m.name==='Body_Color'||o.name==='body')o.material=paint(customPaint??color);
    else if(o.name.startsWith('rim_')){
      o.material=new T.MeshStandardMaterial({metalness:.95,roughness:.21,color:0xd6dbe2});
    }else if(o.name==='glass'){
      o.material=new T.MeshPhysicalMaterial({color:0x8299b1,roughness:.07,ior:1.52,transmission:.68,thickness:.015});
    }else if(m.name==='Carbon_Fiber')o.material=carbon();
    else if(asset==='458'&&/Taillight_Glass|Projector_Glass/.test(m.name)){
      const rear=m.name==='Taillight_Glass';
      const lens=new T.MeshPhysicalMaterial({color:rear?0xb51219:0xf3faff,transmission:.56,ior:1.5,roughness:.08,emissive:rear?0xff0310:0xcceaff});
      (rear?rears:fronts).push(lens);
      o.material=lens;
    }
  });
  if(!real)rigCoupe(root,asset,wheels,rears,fronts);
  if(aero>0){
    const wing=new T.Group(),carbonMat=carbon();
    const part=(w:number,h:number,d:number,x:number,y:number,z:number)=>{
      const m=new T.Mesh(new T.BoxGeometry(w,h,d),carbonMat);m.position.set(x,y,z);wing.add(m);
    };
    const height=id==='g500'||id==='4runner'?1.9:1.12;
    for(const x of [-.56,.56])part(.055,.25,.11,x,height,-1.75);
    part(1.83+aero*.07,.07,.32,0,height+.15,-1.76);
    for(const x of [-.93,.93])part(.045,.18,.35,x,height+.18,-1.76);
    const assembly=new T.Group();assembly.add(root,wing);root=assembly;
  }
  return {root,wheels,rears,fronts};
}
