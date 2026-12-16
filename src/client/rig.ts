import {mergeGeometries} from 'three/addons/utils/BufferGeometryUtils.js';
import * as T from 'three';
import {tireGeometry,tireMaterial} from './tire.js';
import {scanAxles} from './vehicle-transform.js';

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

function wheelAssembly(radius:number,side:number,spokes:number,width:number,compact:boolean){
  const hub=new T.Group();
  hub.rotation.order='YXZ';
  hub.userData.rollRadius=radius;
  const tire=tireMaterial();
  const alloy=new T.MeshStandardMaterial({color:0xc3c6cc,metalness:.86,roughness:.31});
  alloy.name='replacement-rim';
  hub.add(new T.Mesh(tireGeometry(radius,width,compact?40:64),tire));
  const face=width*.49;
  const rim=new T.Mesh(new T.TorusGeometry(radius*.75,.017,8,compact?32:56),alloy);
  rim.position.x=face*side;
  rim.rotation.y=Math.PI/2;
  hub.add(rim);
  const spoke=new T.BoxGeometry(.025,radius*.67,.035);
  for(let i=0;i<spokes;i++){
    const angle=i*Math.PI*2/spokes;
    const arm=new T.Mesh(spoke,alloy);
    arm.position.set(face*side,Math.cos(angle)*radius*.36,Math.sin(angle)*radius*.36);
    arm.rotation.x=angle;
    hub.add(arm);
  }
  const center=new T.Mesh(new T.CylinderGeometry(.055,.055,.05,16),alloy);
  center.rotation.z=Math.PI/2;
  center.position.x=(face+.013)*side;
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
    if(!parts.length){if(material!==led)material.dispose();continue;}
    root.add(new T.Mesh(mergeGeometries(parts),material));
    for(const part of parts)part.dispose();
  }
  return led;
}

export function rigCoupe(root:T.Group,id:string,wheels:T.Object3D[],rears:T.MeshPhysicalMaterial[],fronts:T.MeshPhysicalMaterial[],compact:boolean){
  const scan=scanAxles[id];
  const [width,front,rear,lamp,height]=profiles[id];
  const defaultRadius=width>.91?.382:.359;
  const halfTrack=scan?.width??width;
  const tireWidth=scan?.tireWidth??.235;
  const axles=[scan?.front??{z:front,radius:defaultRadius},scan?.rear??{z:-rear,radius:defaultRadius}];

  // Cut the original wheels in chassis coordinates, preserving the body UV atlas.
  // The scans have wheels in the same mesh as the body and can have several primitives.
  root.updateWorldMatrix(true,true);
  const meshParts:T.Mesh[]=[];
  root.traverse(part=>{if(part instanceof T.Mesh)meshParts.push(part);});
  const inverse=new T.Matrix4().copy(root.matrixWorld).invert();
  const point=new T.Vector3(),vertex=new T.Vector3();
  for(const body of meshParts){
    const geometry=body.geometry;
    const vertices=geometry.getAttribute('position');
    const index=geometry.getIndex();
    const kept:number[]=[];
    const transform=body.matrixWorld;
    const groups=geometry.groups.length?geometry.groups.slice():[{start:0,count:index?.count??vertices.count,materialIndex:0}];
    const hadGroups=geometry.groups.length>0;
    geometry.clearGroups();
    for(const group of groups){
      const start=kept.length;
      for(let i=group.start;i+2<group.start+group.count;i+=3){
        const a=index?index.getX(i):i,b=index?index.getX(i+1):i+1,c=index?index.getX(i+2):i+2;
        point.fromBufferAttribute(vertices,a).add(vertex.fromBufferAttribute(vertices,b)).add(vertex.fromBufferAttribute(vertices,c));
        point.multiplyScalar(1/3).applyMatrix4(transform);
        const axle=point.z>0?axles[0]:axles[1];
        const cutRadius=axle.radius+(scan ? .045 : .02);
        const withinArch=Math.hypot(point.y-axle.radius,point.z-axle.z)<cutRadius;
        if(withinArch&&Math.abs(point.x)>halfTrack-tireWidth*.92)continue;
        kept.push(a,b,c);
      }
      if(hadGroups)geometry.addGroup(start,kept.length-start,group.materialIndex);
    }
    geometry.setIndex(kept);
  }

  // Attach each wheel to an unscaled chassis, with its own axle and contact radius.
  const chassis=new T.Group();
  for(const axle of axles)for(const side of [-1,1]){
    const wheel=wheelAssembly(axle.radius,side,5+id.length%6,tireWidth,compact);
    wheel.position.set(side*halfTrack,axle.radius,axle.z);
    wheel.name='wheel_'+(axle.z>0?'f':'r')+(side>0?'l':'r');
    wheels.push(wheel);
    chassis.add(wheel);
    const well=new T.Mesh(new T.CircleGeometry(axle.radius+.032,40),new T.MeshBasicMaterial({color:0x0b0d10,side:T.DoubleSide}));
    well.rotation.y=Math.PI/2;
    well.position.set((halfTrack-tireWidth*.65)*side,axle.radius+.018,axle.z);
    chassis.add(well);
  }
  if(!scan||id==='db11'){
    const body=meshParts[0];
    rears.push(addLights(chassis,body,true,lamp,height));
    fronts.push(addLights(chassis,body,false,width*.73,.59));
  }
  // Cancel the normalized model's transform for the chassis-space attachments.
  chassis.matrixAutoUpdate=false;
  chassis.matrix.copy(inverse);
  root.add(chassis);
}
