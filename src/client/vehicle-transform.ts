import * as T from 'three';

const dimensions:Record<string,number>={g500:4.6,'4runner':4.9};
const realScans=new Set(['458','g500','4runner','mustang-scan']);
const scannedAxles:Record<string,[number,number,number]>={
  g500:[.88,1.42,.39],
  '4runner':[.83,1.39,.39],
  'mustang-scan':[.79,1.36,.36],
};

/** Four x/y/z/radius tuples for photogrammetry meshes whose wheel geometry is fused. */
export function scanWheelCenters(id:string){
  const [halfTrack,axle,radius]=scannedAxles[id]??[0,0,0];
  return new Float32Array([
    -halfTrack,radius,axle,radius, halfTrack,radius,axle,radius,
    -halfTrack,radius,-axle,radius, halfTrack,radius,-axle,radius,
  ]);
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
