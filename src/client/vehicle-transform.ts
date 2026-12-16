import * as T from 'three';

const dimensions:Record<string,number>={g500:4.6,'4runner':4.9};
const realScans=new Set(['458','g500','4runner','mustang-scan']);
type Axle = { z:number; radius:number };
export const scanAxles:Record<string,{width:number; tireWidth:number; front:Axle; rear:Axle}>={
  g500:{width:.793,tireWidth:.265,front:{z:1.46,radius:.393},rear:{z:-1.265,radius:.398}},
  '4runner':{width:.791,tireWidth:.312,front:{z:1.64,radius:.397},rear:{z:-1.255,radius:.397}},
  'mustang-scan':{width:.802,tireWidth:.244,front:{z:1.295,radius:.366},rear:{z:-1.225,radius:.365}},
  db11:{width:.82,tireWidth:.246,front:{z:1.34,radius:.35},rear:{z:-1.32,radius:.354}},
};

/** Chassis-space centers for the wheels fused into each original scan. */
export function scanWheelCenters(id:string) {
  const scan=scanAxles[id];
  if(!scan)return new Float32Array(16);
  return new Float32Array([scan.front,scan.rear].flatMap(({z,radius})=>
    [-scan.width,scan.width].flatMap(x=>[x,radius,z,radius])));
}

/** Aligns an imported vehicle's forward axis with +Z, centers it, and puts its tires on y=0. */
export function normalizeVehicle(root:T.Object3D,id:string){
  if(realScans.has(id))root.rotation.y=id==='g500'?-Math.PI/2:Math.PI;
  root.updateMatrixWorld(true);
  const bounds=new T.Box3().setFromObject(root,true);
  const size=bounds.getSize(new T.Vector3());
  const center=bounds.getCenter(new T.Vector3());
  const scale=(dimensions[id]??4.48)/size.z;
  root.scale.setScalar(scale);
  root.position.set(-center.x,-bounds.min.y,-center.z).multiplyScalar(scale);
  root.updateMatrixWorld(true);
  return root;
}
