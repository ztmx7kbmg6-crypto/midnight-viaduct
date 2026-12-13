import {mergeGeometries} from 'three/addons/utils/BufferGeometryUtils.js';
import * as T from 'three';

// Wheel track half-width, front and rear axle distances, lamp offset and height (metres).
const profiles:Record<string,number[]>={
  'db11':[.825,1.33,1.30,.612,.72],
  'g500':[.96,1.42,1.47,.64,.88],
  '4runner':[.90,1.34,1.38,.61,.82],
  'mustang-scan':[.90,1.34,1.44,.61,.79],
  '1970s-japanese-coupe':[.77,1.45,1.24,.56,.86],
  '1980s-wedge-sports-car':[.90,1.18,1.32,.65,.69],
  '1990s-supercar':[.79,1.31,1.40,.57,.78],
  '1990s-tuner-coupe':[1.02,1.28,1.27,.73,.88],
  'blue-rally-hatchback':[.88,1.33,1.48,.72,.99],
  'drift-sedan':[.81,1.38,1.22,.55,.74],
  'electric-hypercar':[.85,1.26,1.45,.66,.77],
  'grand-tourer-coupe':[.85,1.39,1.36,.68,.81],
  'group-b-rally-car':[.94,1.24,1.33,.73,.88],
  'gt-race-car':[.83,1.28,1.42,.63,.74],
  'jdm-tuner-sports-car':[.80,1.25,1.25,.59,.76],
  'modern-muscle-car':[.80,1.33,1.30,.55,.84],
  'orange-drift-car':[.79,1.32,1.24,.52,.73],
  'purple-sports-car':[.80,1.26,1.36,.57,.81],
  'rally-sedan':[.75,1.30,1.27,.61,.78],
  'silver-sports-car':[.82,1.24,1.39,.57,.77],
  'white-sports-car':[.80,1.23,1.45,.60,.84],
  'widebody-drift-car':[.83,1.26,1.30,.58,.76],
  'widebody-supercar':[1.01,1.26,1.31,.62,.78],
  'yellow-sports-car':[.81,1.23,1.42,.55,.80],
};

function wheelAssembly(radius:number,side:number,spokes:number){
  const hub=new T.Group();
  hub.rotation.order='YXZ';
  const tire=new T.MeshStandardMaterial({color:0x17191c,roughness:.82});
  const alloy=new T.MeshStandardMaterial({color:0xc3c6cc,metalness:.94,roughness:.23});
  const ring=new T.Mesh(new T.TorusGeometry(radius-.056,.056,10,48),tire);
  ring.rotation.y=Math.PI/2;
  ring.position.x=.093*side;
  hub.add(ring);
  const tread=new T.Mesh(new T.CylinderGeometry(radius,radius,.235,48,1,true),tire);
  tread.rotation.z=Math.PI/2;
  hub.add(tread);
  const rim=new T.Mesh(new T.TorusGeometry(radius-.101,.017,8,48),alloy);
  rim.position.x=.133*side;
  rim.rotation.y=Math.PI/2;
  hub.add(rim);
  const spoke=new T.BoxGeometry(.042,radius-.108,.033);
  for(let i=0;i<spokes;i++){
    const angle=i*Math.PI*2/spokes;
    const arm=new T.Mesh(spoke,alloy);
    arm.position.set(.132*side,Math.cos(angle)*.125,Math.sin(angle)*.125);
    arm.rotation.x=angle;
    hub.add(arm);
  }
  const center=new T.Mesh(new T.CylinderGeometry(.055,.055,.05,16),alloy);
  center.rotation.z=Math.PI/2;
  center.position.x=.145*side;
  hub.add(center);
  // Each axle rotates independently, but its fixed parts can share two draw calls.
  for(const material of [alloy,tire]){
    const parts:T.BufferGeometry[]=[];
    for(const child of [...hub.children]){
      if(!(child instanceof T.Mesh)||child.material!==material)continue;
      child.updateMatrix();
      parts.push(child.geometry.clone().applyMatrix4(child.matrix));
      child.geometry.dispose();
      hub.remove(child);
    }
    hub.add(new T.Mesh(mergeGeometries(parts),material));
    for(const geometry of parts)geometry.dispose();
  }
  return hub;
}

function addLights(root:T.Group,body:T.Mesh,rear:boolean,x:number,y:number){
  const sign=rear?-1:1;
  const led=new T.MeshPhysicalMaterial({color:0xffffff,emissive:rear?0xff0612:0xd1efff,emissiveIntensity:2});
  const lens=new T.MeshPhysicalMaterial({color:rear?0xff4751:0xe2f5ff,transmission:.86,thickness:.008,ior:1.49,roughness:.06});
  const reflector=new T.MeshStandardMaterial({color:0xa5acb3,metalness:.91,roughness:.15});
  const ray=new T.Raycaster();
  const groups=[reflector,led,lens].map(material=>({material,parts:[] as T.BufferGeometry[]}));
  const sizes=[[.042,.072,.045,0],[.034,.041,.012,.027],[.041,.064,.01,.04]];
  for(const side of [-1,1]){
    for(let i=-4;i<=4;i++){
      const u=side*(x+i*.04);
      const height=y+Math.abs(i)*.004;
      ray.set(new T.Vector3(u,height,sign*3),new T.Vector3(0,0,-sign));
      const hit=ray.intersectObject(body,false)[0];
      if(!hit||Math.abs(hit.point.z)<1.55)continue;
      groups.forEach(({parts},j)=>{
        const [w,h,d,offset]=sizes[j];
        const part=new T.BoxGeometry(w,h,d);
        parts.push(part.translate(u,height,hit.point.z+sign*offset));
      });
    }
  }
  for(const {parts,material} of groups){
    if(!parts.length)throw Error('No lamp surface found');
    root.add(new T.Mesh(mergeGeometries(parts),material));
    for(const part of parts)part.dispose();
  }
  return led;
}

export function rigCoupe(root:T.Group,id:string,wheels:T.Object3D[],rears:T.MeshPhysicalMaterial[],fronts:T.MeshPhysicalMaterial[]){
  const [width,front,rear,lamp,height]=profiles[id];
  const body=root.children[0] as T.Mesh;
  const geometry=body.geometry;
  geometry.applyMatrix4(body.matrixWorld);
  root.position.setScalar(0);
  root.scale.setScalar(1);
  root.updateMatrixWorld(true);
  const radius=width>.91?.382:.359;
  const vertices=geometry.getAttribute('position');
  const index=geometry.getIndex();
  const kept:number[]=[];
  const point=new T.Vector3();
  // Remove the fused wheels while retaining the fenders and the original UV atlas.
  for(let i=0;i<(index?.count??vertices.count);i+=3){
    const face=[i,i+1,i+2].map(n=>index?index.getX(n):n);
    point.setScalar(0);
    for(const n of face){
      point.x+=vertices.getX(n)/3;
      point.y+=vertices.getY(n)/3;
      point.z+=vertices.getZ(n)/3;
    }
    const dz=point.z-(point.z>0?front:-rear);
    if(Math.abs(point.x)>width-.21 && Math.hypot(point.y-radius,dz)<radius+.012)continue;
    kept.push(...face);
  }
  geometry.setIndex(kept);
  geometry.computeBoundingSphere();
  for(const z of [front,-rear])for(const side of [-1,1]){
    const wheel=wheelAssembly(radius,side,5+id.length%6);
    wheel.position.set(side*width,radius,z);
    wheel.name='wheel_'+(z>0?'f':'r')+(side>0?'l':'r');
    wheels.push(wheel);
    root.add(wheel);
    const well=new T.Mesh(new T.CircleGeometry(radius+.03,40),new T.MeshBasicMaterial({color:0x070809,side:T.DoubleSide}));
    well.rotation.y=Math.PI/2;
    well.position.set((width-.16)*side,radius+.02,z);
    root.add(well);
  }
  rears.push(addLights(root,body,true,lamp,height));
  fronts.push(addLights(root,body,false,width*.73,.59));
}
