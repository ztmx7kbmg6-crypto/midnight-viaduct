import * as T from 'three';
import {RoundedBoxGeometry} from 'three/addons/geometries/RoundedBoxGeometry.js';
import {mergeGeometries} from 'three/addons/utils/BufferGeometryUtils.js';
import {paint} from './finish.js';

// Unranked delivery van. Batch the body by finish, leaving the axles independent.
export function van(frame:T.Group,tail:T.Material,head:T.Material,wheels:T.Group[],tires:T.Group[],truck=false){
  const enamel=paint(0xe4e5e1);
  const window=new T.MeshStandardMaterial({color:0x122031,metalness:.53,roughness:.14});
  const rubber=new T.MeshStandardMaterial({color:0x12141a,roughness:.82});
  const alloy=new T.MeshStandardMaterial({color:0xbac5ce,metalness:.71,roughness:.29});
  const stripe=new T.MeshStandardMaterial({color:0x237882});
  const batches=new Map<T.Material,T.BufferGeometry[]>();
  function part(mat:T.Material,x:number,y:number,z:number,w:number,h:number,d:number,r=.015){
    const geo=new RoundedBoxGeometry(w,h,d,1,r).translate(x,y,z);
    if(!batches.has(mat))batches.set(mat,[]);
    batches.get(mat)!.push(geo);
    return geo;
  }
  if(truck){
    part(enamel,0,.73,1.05,1.83,.97,2.18,.14);
    part(enamel,0,1.39,1.08,1.77,.94,2.05,.13);
    part(window,0,1.49,2.08,1.57,.62,.045,.02);
    part(alloy,0,1.25,-1.10,1.90,1.75,2.42,.08);
    part(rubber,0,.35,0,1.75,.22,4.38,.05);
    for(const side of [-1,1]){
      part(window,side*.892,1.51,1.19,.045,.60,1.24);
      part(stripe,side*.96,1.01,-1.1,.025,.13,2.33);
      part(tail,side*.72,.68,-2.19,.24,.18,.045);
      part(head,side*.64,.84,2.15,.38,.21,.04);
      for(const z of [-1.34,1.35]){
        const wheel=new T.Group(),spin=new T.Group();wheel.position.set(side*.85,.33,z);wheel.add(spin);frame.add(wheel);
        spin.add(new T.Mesh(new T.CylinderGeometry(.33,.33,.22,18).rotateZ(Math.PI/2),rubber),
          new T.Mesh(new T.CylinderGeometry(.20,.20,.23,16).rotateZ(Math.PI/2),alloy));
        wheels.push(wheel);tires.push(spin);
      }
    }
    for(const [mat,parts] of batches){frame.add(new T.Mesh(mergeGeometries(parts),mat));for(const geo of parts)geo.dispose();}
    return;
  }
  part(enamel,0,.73,0,1.83,.97,4.32,.145);
  part(enamel,0,1.33,-.26,1.78,1.04,3.77,.16);
  part(window,0,1.398,-2.14,1.59,.68,.048,.04);
  part(window,0,1.422,1.618,1.6,.68,.064,.035);
  part(rubber,0,.338,0,1.82,.2,4.41,.072);
  part(rubber,0,.72,2.146,.91,.31,.068);
  part(alloy,0,.91,-2.174,.64,.056,.04);
  part(tail,0,1.79,-2.118,.45,.041,.055);
  const canvas=document.createElement('canvas');canvas.width=256;canvas.height=128;
  const ctx=canvas.getContext('2d')!;
  ctx.fillStyle='#e5edd9';ctx.fillRect(0,0,256,128);
  ctx.textAlign='center';ctx.fillStyle='#1a3c2b';ctx.font='bold 32px sans-serif';ctx.fillText('品川  400',128,38);
  ctx.font='bold 68px monospace';ctx.fillText('25-07',128,108);
  const tex=new T.CanvasTexture(canvas);tex.colorSpace=T.SRGBColorSpace;
  const plate=new T.Mesh(new T.PlaneGeometry(.39,.193),new T.MeshBasicMaterial({map:tex}));
  plate.rotation.y=Math.PI;plate.position.set(0,.618,-2.17);frame.add(plate);
  for(const side of [-1,1]){
    part(window,side*.887,1.4,1.021,.055,.63,.993);
    part(rubber,side*.997,1.31,1.47,.255,.22,.148,.044);
    part(stripe,side*.916,.91,-.45,.025,.104,3.1);
    part(rubber,side*.918,1.022,.62,.025,.048,.225);
    part(rubber,side*.916,.79,.41,.015,.67,.016);
    part(tail,side*.774,.735,-2.153,.155,.488,.05);
    part(alloy,side*.774,.75,-2.183,.157,.056,.019);
    part(head,side*.655,.843,2.152,.408,.217,.037);
    for(const z of [-1.34,1.35]){
      const wheel=new T.Group(),spin=new T.Group();
      wheel.position.set(side*.855,.327,z);wheel.add(spin);frame.add(wheel);
      const tire=new T.Mesh(new T.CylinderGeometry(.327,.327,.215,24).rotateZ(Math.PI/2),rubber);
      const rim=new T.Mesh(new T.CylinderGeometry(.204,.204,.23,20).rotateZ(Math.PI/2),alloy);
      const cap=new T.Mesh(new T.BoxGeometry(.239,.047,.29),rubber);
      spin.add(tire,rim,cap);wheels.push(wheel);tires.push(spin);
    }
  }
  for(const [mat,parts] of batches){
    frame.add(new T.Mesh(mergeGeometries(parts),mat));
    for(const geo of parts)geo.dispose();
  }
}
