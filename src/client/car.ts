import type {MyCar} from '../shared/career.js';
import {van} from './van.js';
import {vehicle,release,paint as finish,carbon as fiber,hasMinimumVehicleAsset} from './finish.js';
import * as T from 'three';
import { cars, pose, wheelAngle, type State } from '../shared/physics.js';
import { type Track } from '../shared/tracks.js';
import {scanWheelCenters} from './vehicle-transform.js';

const bodyRings = [
  [-2.22,.90,.57,.22,.13],[-2.04,1.03,.91,.20,.17],[-1.55,1.08,.95,.19,.08],[-.98,1.01,.89,.17,.10],
  [.85,.99,.81,.15,.17],[1.5,1.04,.75,.16,.19],[2.02,1.01,.64,.20,.19],[2.20,.88,.50,.22,.20],
];
function shell(rings:number[][]) {
  const vertices:number[]=[], indices:number[]=[];
  for (const [z,w,top,low,bevel] of rings) {
    for (const [x,y] of [[-w*.8,low],[-w,low+.10],[-w,top-bevel],[-w*.77,top],[w*.77,top],[w,top-bevel],[w,low+.10],[w*.8,low]]) vertices.push(x,y,z);
  }
  for (let j=0;j<rings.length-1;j++) for (let i=0;i<8;i++) {
    const a=j*8+i,b=j*8+(i+1)%8;
    indices.push(a,a+8,b,b,a+8,b+8);
  }
  for (let i=1;i<7;i++) {
    const far=(rings.length-1)*8;
    indices.push(0,i,i+1,far,far+i+1,far+i);
  }
  const geometry=new T.BufferGeometry().setAttribute('position',new T.Float32BufferAttribute(vertices,3));
  geometry.setIndex(indices); geometry.computeVertexNormals(); return geometry;
}
function mesh(parent:T.Object3D,geometry:T.BufferGeometry,material:T.Material,x:number,y:number,z:number) {
  const m=new T.Mesh(geometry,material); m.position.set(x,y,z); parent.add(m); return m;
}
const metal=(color:number,metalness=.55,roughness=.44)=>new T.MeshStandardMaterial({color,metalness,roughness});
const light=(color:number,power:number)=>new T.MeshBasicMaterial({color:new T.Color(color).multiplyScalar(power)});
const tireGeometry=new T.CylinderGeometry(.37,.37,.245,26);
tireGeometry.rotateZ(Math.PI/2);
const discGeometry=new T.CylinderGeometry(.265,.265,.029,24);
discGeometry.rotateZ(Math.PI/2);
const gradient=(color:string)=>{
  const canvas=document.createElement('canvas');
  canvas.width=64; canvas.height=64;
  const context=canvas.getContext('2d')!;
  const g=context.createRadialGradient(32,32,0,32,32,31);
  g.addColorStop(0,color); g.addColorStop(1,'transparent');
  context.fillStyle=g; context.fillRect(0,0,64,64);
  const texture=new T.CanvasTexture(canvas);
  texture.colorSpace=T.SRGBColorSpace;
  return texture;
};
let redGlow:T.Texture|undefined, shadowGlow:T.Texture|undefined;
export class VisualCar {
  readonly object=new T.Group();
  readonly frame=new T.Group();
  private extras=new T.Group();
  private jetFlames:T.Mesh[]=[];
  private wheels:T.Group[]=[];
  private tires:T.Group[]=[];
  private brake=light(0xff131e,2.9);
  private brakeGlows:T.MeshBasicMaterial[]=[];
  private head=light(0xd1edff,3.6);
  private shadow:T.Mesh;
  private rotor=metal(0x605e58,.81,.31);
  private dents={value:new T.Vector4()};
  private inverseFrame={value:new T.Matrix4()};
  private scanWheels={value:new Float32Array(16)};
  private wheelSpin={value:0};
  private wheelSteer={value:0};
  private bindPanels(root:T.Object3D){
    root.traverse(o=>{
      if(!(o instanceof T.Mesh) || !(o.material instanceof T.MeshPhysicalMaterial))return;
      const material=o.material as T.MeshPhysicalMaterial;
      material.onBeforeCompile=shader=>{
        shader.uniforms.crush=this.dents;
        shader.uniforms.toFrame=this.inverseFrame;
        shader.uniforms.scanWheels=this.scanWheels;
        shader.uniforms.wheelSpin=this.wheelSpin;
        shader.uniforms.wheelSteer=this.wheelSteer;
        shader.vertexShader=shader.vertexShader.replace('#include <common>',`#include <common>
          uniform vec4 crush;
          uniform mat4 toFrame;
          uniform vec4 scanWheels[4];
          uniform float wheelSpin;
          uniform float wheelSteer;
          varying float panelWear;
          varying vec2 wearCoord;
          float wheelMask(vec3 relative,float radius){
            float radial=length(relative.yz);
            return step(.1,radius)*smoothstep(.055,.12,radial)*(1.-smoothstep(radius+.012,radius+.058,radial))
              *(1.-smoothstep(.145,.23,abs(relative.x)));
          }
          vec3 rotateScanWheel(vec3 point,vec4 wheel,float spin,float steer){
            vec3 relative=point-wheel.xyz;
            float mask=wheelMask(relative,wheel.w);
            float direction=wheel.z>0.?steer:0.;
            float c=cos(direction),s=sin(direction);
            vec3 steered=vec3(c*relative.x+s*relative.z,relative.y,-s*relative.x+c*relative.z);
            c=cos(spin);s=sin(spin);
            vec3 rolled=vec3(steered.x,c*steered.y-s*steered.z,s*steered.y+c*steered.z);
            return point+mask*(rolled-relative);
          }
          vec3 rotateScanNormal(vec3 point,vec3 n,vec4 wheel,float spin,float steer){
            vec3 relative=point-wheel.xyz;
            float mask=wheelMask(relative,wheel.w);
            float direction=wheel.z>0.?steer:0.;
            float c=cos(direction),s=sin(direction);
            vec3 steered=vec3(c*n.x+s*n.z,n.y,-s*n.x+c*n.z);
            c=cos(spin);s=sin(spin);
            vec3 rolled=vec3(steered.x,c*steered.y-s*steered.z,s*steered.y+c*steered.z);
            return normalize(mix(n,rolled,mask));
          }
        `).replace('#include <begin_vertex>',`#include <begin_vertex>
          mat4 chassis=toFrame*modelMatrix;
          vec3 sourcePanel=(chassis*vec4(position,1.)).xyz;
          vec3 panel=sourcePanel;
          for(int i=0;i<4;i++)panel=rotateScanWheel(panel,scanWheels[i],wheelSpin,wheelSteer);
          float side=panel.x<0.?crush.x:crush.y;
          float endDamage=panel.z<0.?crush.z:crush.w;
          float bodyHeight=smoothstep(.16,.36,panel.y)*(1.-smoothstep(1.08,1.4,panel.y));
          float sideZone=smoothstep(.64,.92,abs(panel.x))*(1.-smoothstep(1.34,1.92,abs(panel.z)))*bodyHeight;
          float endZone=smoothstep(1.62,2.08,abs(panel.z))*bodyHeight;
          float fold=.94+.06*sin(panel.y*24.+panel.z*5.+panel.x*9.);
          panelWear=clamp(max(side*sideZone,endDamage*endZone),0.,1.);
          wearCoord=panel.xz;
          vec3 delta=vec3(-sign(panel.x)*side*.075*sideZone,
            side*.008*sin(panel.z*18.)*sideZone,
            -sign(panel.z)*endDamage*.12*endZone);
          transformed+=inverse(mat3(chassis))*(panel-sourcePanel+delta*fold);
        `).replace('#include <beginnormal_vertex>',`#include <beginnormal_vertex>
          mat4 normalChassis=toFrame*modelMatrix;
          vec3 normalPanelPosition=(normalChassis*vec4(position,1.)).xyz;
          vec3 normalPanel=normalize(mat3(normalChassis)*normal);
          for(int i=0;i<4;i++)normalPanel=rotateScanNormal(normalPanelPosition,normalPanel,scanWheels[i],wheelSpin,wheelSteer);
          objectNormal=normalize(inverse(mat3(normalChassis))*normalPanel);
        `);
        shader.fragmentShader=shader.fragmentShader.replace('#include <common>',`#include <common>
          varying float panelWear;
          varying vec2 wearCoord;
        `).replace('#include <color_fragment>',`#include <color_fragment>
          float grit=fract(sin(dot(floor(wearCoord*63.),vec2(12.9898,78.233)))*43758.5453);
          float visibleWear=pow(max(panelWear,0.),.62);
          float scratchNoise=fract(sin(dot(floor(wearCoord*vec2(10.,73.)),vec2(12.9898,78.233)))*43758.5453);
          float scratches=step(.965,scratchNoise)*smoothstep(.02,.15,panelWear);
          float scrape=visibleWear*(.44+.16*grit)+scratches*.55;
          diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.16,.17,.18),min(.72,scrape*.72));
        `).replace('#include <roughnessmap_fragment>',`#include <roughnessmap_fragment>
          roughnessFactor=mix(roughnessFactor,.9,visibleWear*.68);
        `);
      };
    });
  }
  private retired=false;
  private onImported?: (vehicle:VisualCar)=>void;
  private imported?:Awaited<ReturnType<typeof vehicle>>;
  private compact=false;
  private modelRequest=0;
  private index:number;
  private build?:MyCar;
  constructor(index:number,commercial:false|'van'|'truck'=false,onImported?:(vehicle:VisualCar)=>void,compact=false,build?:MyCar) {
    this.index=index;this.build=build;
    this.compact=compact;
    this.onImported=onImported;
    this.object.add(this.frame);
    if(commercial){
      shadowGlow??=gradient('#02030aeb');
      const mat=new T.MeshBasicMaterial({map:shadowGlow,transparent:true,depthWrite:false});
      this.shadow=mesh(this.object,new T.PlaneGeometry(3.2,5.8),mat,0,.02,0);
      van(this.frame,this.brake,this.head,this.wheels,this.tires,commercial==='truck');
      this.bindPanels(this.frame);
      return;
    }
    const cfg=cars[index];
    this.scanWheels.value.set(scanWheelCenters(cfg.id));
    const paint=finish(build?parseInt(build.paint.slice(1),16):cfg.color);
    const carbon=fiber(), accent=metal(0x2a3039,.76,.3), rubber=metal(0x14151a,.01,.93);
    const window=metal(0x142435,.62,.24); window.side=T.DoubleSide;
    const silver=metal(0xa7b4c8,.77,.29);
    const rings=bodyRings.map(r=>r.slice());
    if (index===1) for (const row of rings) row[2]+=.07;
    if (index===2) for (const row of rings) { row[1]*=1.045; row[2]-=.065; }
    mesh(this.frame,shell(rings),paint,0,0,0);
    mesh(this.frame,shell([[-1.57,.84,.93,.72,.13],[-.73,.74,1.37,.82,.06],[.36,.71,1.38,.79,.055],[.99,.87,.86,.69,.08]]),window,0,0,0);
    mesh(this.frame,new T.BoxGeometry(1.19,.045,1.08),paint,0,1.381,-.17);
    mesh(this.frame,new T.BoxGeometry(1.75,.125,.31),carbon,0,.22,-2.12);
    mesh(this.frame,new T.BoxGeometry(1.75,.09,.25),carbon,0,.235,2.10);
    mesh(this.frame,new T.BoxGeometry(1.55,.24,.15),carbon,0,.555,-2.19);
    mesh(this.frame,new T.BoxGeometry(.93,.16,.06),carbon,0,.41,2.16);
    mesh(this.frame,new T.BoxGeometry(.31,.12,.035),silver,0,.535,-2.283);
    const plate=document.createElement('canvas'); plate.width=128; plate.height=48;
    const ctx=plate.getContext('2d')!;
    ctx.fillStyle='#eaeae1'; ctx.fillRect(0,0,128,48); ctx.fillStyle='#1c3230'; ctx.font='bold 23px monospace'; ctx.textAlign='center';
    ctx.fillText(['RZ  61','V6  42','RS  05'][index%3],64,34);
    const texture=new T.CanvasTexture(plate); texture.colorSpace=T.SRGBColorSpace;
    const plaque=mesh(this.frame,new T.PlaneGeometry(.29,.105),new T.MeshBasicMaterial({map:texture}),0,.535,-2.305);
    plaque.rotation.y=Math.PI;
    redGlow ??= gradient('#ff0626bb');
    shadowGlow ??= gradient('#02030aeb');
    const shadowMat=new T.MeshBasicMaterial({map:shadowGlow,transparent:true,depthWrite:false,polygonOffset:true,polygonOffsetFactor:-1});
    this.shadow=mesh(this.object,new T.PlaneGeometry(3.5,5.8),shadowMat,0,.014,0);
    this.shadow.rotation.x=-Math.PI/2;
    for (const sign of [-1,1]) {
      const rear=mesh(this.frame,new T.BoxGeometry(.50,.083,.082),this.brake,sign*.64,.640,-2.26);
      rear.rotation.y=sign*.13;
      mesh(this.frame,new T.BoxGeometry(.25,.024,.077),this.brake,sign*.62,.589,-2.275);
      const front=mesh(this.frame,new T.BoxGeometry(.54,.064,.09),this.head,sign*.65,.54,2.126);
      front.rotation.y=-sign*.14;
      mesh(this.frame,new T.BoxGeometry(.28,.14,.17),paint,sign*1.025,1.045,.44);
      mesh(this.frame,new T.BoxGeometry(.85,.04,.12),accent,sign*.51,.96,-1.91);
      if (index!==2) mesh(this.frame,new T.BoxGeometry(.09,.23,.17),carbon,sign*.55,.855,-1.92);
      mesh(this.frame,new T.BoxGeometry(.095,.095,2.4),carbon,sign*.995,.253,-.03);
      const exhaust=mesh(this.frame,new T.CylinderGeometry(.075,.077,.28,16),accent,sign*.64,.31,-2.12);
      exhaust.rotation.x=Math.PI/2;
      const glow=new T.MeshBasicMaterial({map:redGlow,transparent:true,opacity:.27,depthWrite:false,blending:T.AdditiveBlending,side:T.DoubleSide});
      this.brakeGlows.push(glow);
      mesh(this.frame,new T.PlaneGeometry(1.3,.65),glow,sign*.67,.635,-2.30).rotation.y=Math.PI;
      for (const z of [-1.38,1.35]) {
        const wheel=new T.Group(), spin=new T.Group();
        wheel.position.set(sign*.98,.38,z); this.frame.add(wheel); wheel.add(spin);
        mesh(spin,tireGeometry,rubber,0,0,0); mesh(spin,discGeometry,this.rotor,sign*.123,0,0);
        for (let i=0;i<8;i++) {
          const theta=i*Math.PI/4;
          mesh(spin,new T.BoxGeometry(.034,.18,.032),silver,sign*.145,Math.cos(theta)*.15,Math.sin(theta)*.15).rotation.x=theta;
        }
        mesh(spin,new T.BoxGeometry(.035,.087,.087),accent,sign*.148,0,0);
        this.wheels.push(wheel); this.tires.push(spin);
      }
    }
    this.frame.add(this.extras);
    const parts=build?.parts;
    if(parts){
      const trim=metal(0x242934,.65,.36);
      if(parts.body>0){
        mesh(this.extras,new T.BoxGeometry(1.93+parts.body*.10,.07,.36),trim,0,.19,2.21);
        for(const sign of [-1,1])mesh(this.extras,new T.BoxGeometry(.08+parts.body*.045,.10,2.4),trim,sign*1.04,.21,0);
      }
      if(parts.wing>0){
        const height=1.0+parts.wing*.14;
        for(const x of [-.63,.63])mesh(this.extras,new T.BoxGeometry(.07,height-.86,.14),trim,x,(height+.86)/2,-1.91);
        mesh(this.extras,new T.BoxGeometry(1.65+parts.wing*.12,.075,.23+parts.wing*.045),trim,0,height,-1.94);
      }
      if(parts.wheels>0){
        const rim=metal([0,0x444953,0xc49b48,0x171a20][parts.wheels],.74,.29);
        for(const x of [-1.13,1.13])for(const z of [-1.38,1.35]){
          const cap=mesh(this.extras,new T.CylinderGeometry(.19,.19,.023,12),rim,x,.38,z);cap.rotation.z=Math.PI/2;
        }
      }
      if(parts.neon>0){
        const neon=light([0,0x168cff,0xff1935,0xb541ff,0x23ff72,0xe4f6ff][parts.neon],3);
        for(const x of [-.91,.91])mesh(this.extras,new T.BoxGeometry(.045,.035,2.45),neon,x,.15,0);
      }
    }
    if(cfg.id==='ramjet-omega'){
      const armor=metal(0x353c4f,.8,.26),gold=metal(0xd99c35,.7,.25),flame=light(0x36aaff,5);
      const spike=mesh(this.extras,new T.ConeGeometry(.77,2.15,3),armor,0,.52,2.78);
      spike.rotation.x=Math.PI/2;
      for(const x of [-.76,.76]){
        const jet=mesh(this.extras,new T.CylinderGeometry(.29,.34,.86,14),armor,x,.48,-2.35);jet.rotation.x=Math.PI/2;
        const ring=mesh(this.extras,new T.TorusGeometry(.29,.055,8,18),gold,x,.48,-2.79);
        const f=mesh(this.extras,new T.ConeGeometry(.22,1.15,12),flame,x,.48,-3.28);f.rotation.x=-Math.PI/2;this.jetFlames.push(f);
      }
    }
    this.bindPanels(this.frame);
    for(const x of [-.89,.89])for(const z of [-1.36,1.36]){
      const patch=mesh(this.shadow,new T.PlaneGeometry(.96,1.44),shadowMat,x,-z,.009);
      patch.renderOrder=1;
    }
    if(cfg.id!=='ramjet-omega')void this.loadModel(cfg.id,cfg.color,this.compact);
  }
  private async loadModel(id:string,color:number,minimum:boolean){
    const request=++this.modelRequest;
    try{
      const model=await vehicle(id,color,minimum,this.build?parseInt(this.build.paint.slice(1),16):undefined,this.build?.upgrades.aero??0);
      if(this.retired||request!==this.modelRequest){release(model.root);return;}
      if(this.imported){this.imported.root.removeFromParent();release(this.imported.root);this.imported=undefined;}
      this.imported=model;
      this.bindPanels(model.root);
      for(const wheel of model.wheels){
        wheel.rotation.order='YXZ';
        const brake=wheel.getObjectByName('brake');
        if(brake instanceof T.Mesh){brake.material=this.rotor;continue;}
        const disc=mesh(wheel,discGeometry,this.rotor,0,0,0);
        disc.geometry=discGeometry.clone();
      }
      for(const child of this.frame.children)if(child!==this.extras)child.visible=false;
      model.root.visible=true;
      this.frame.add(model.root);
      this.onImported?.(this);
    }catch(error){
      if(request===this.modelRequest)console.error(id,error);
    }
  }
  setCompact(compact:boolean){
    if(this.compact===compact)return;
    this.compact=compact;
    const cfg=cars[this.index];
    if(hasMinimumVehicleAsset(cfg.id)){
      if(this.imported){
        this.imported.root.removeFromParent();
        release(this.imported.root);
        this.imported=undefined;
        for(const child of this.frame.children)child.visible=true;
      }
      void this.loadModel(cfg.id,cfg.color,compact);
    }
  }
  update(v:State,track:Track,elapsed:number,dt:number) {
    if(this.imported){
      for(const wheel of this.imported.wheels){
        wheel.rotation.x+=(this.imported.root.rotation.y===0?1:-1)*v.speed*dt/.356;
        if(wheel.name.startsWith('wheel_f'))wheel.rotation.y=wheelAngle(v.steer,v.speed);
      }
      if(this.imported.wheels.length===0&&this.scanWheels.value[3]>0){
        this.wheelSpin.value=(this.wheelSpin.value+v.speed*dt/this.scanWheels.value[3])%(Math.PI*2);
        this.wheelSteer.value=wheelAngle(v.steer,v.speed);
      }
      for(const m of this.imported.rears)m.emissiveIntensity=v.braking?6:v.lights?2:.12;
      for(const m of this.imported.fronts)m.emissiveIntensity=v.lights?4:0;
    }
    for(const f of this.jetFlames)f.scale.set(.75+v.throttle*.25,.5+v.throttle*2,.75+v.throttle*.25);
    const p=pose(v,track);
    this.object.position.set(p.x,p.y,p.z); this.object.rotation.y=p.heading;
    this.frame.rotation.x=-p.grade-v.pitch*.67; this.frame.rotation.z=-v.roll;
    this.frame.updateWorldMatrix(true,false);
    this.inverseFrame.value.copy(this.frame.matrixWorld).invert();
    this.dents.value.fromArray(v.dents);
    this.rotor.emissive.setRGB(1,.065,.003).multiplyScalar(4.7*Math.pow(v.heat,2.6));
    this.shadow.position.y=.025-v.heave;
    this.shadow.rotation.x=-Math.PI/2-p.grade;
    for (let i=0;i<this.wheels.length;i++) {
      this.wheels[i].rotation.y=i%2===1 ? wheelAngle(v.steer,v.speed) : 0;
      this.tires[i].rotation.x+=v.speed*dt/.37;
    }
    this.brake.color.setHex(0xff1728).multiplyScalar(v.braking ? 5 : v.lights ? 2.7 : .25);
    this.head.color.setHex(0xc7e9ff).multiplyScalar(v.lights ? 3.3 : .08);
    for (const glow of this.brakeGlows) glow.opacity=v.braking ? .65 : v.lights ? .3 : 0;
    return p;
  }
  dispose() {
    this.retired=true;
    this.modelRequest++;
    if(this.imported){
      this.imported.root.removeFromParent();
      release(this.imported.root);
    }
    this.object.removeFromParent();
    this.object.traverse(o=>{
      if (o instanceof T.Mesh) {
        if (![tireGeometry,discGeometry].includes(o.geometry)) o.geometry.dispose();
        const m=o.material as T.MeshBasicMaterial;
        if (m.map && m.map!==shadowGlow && m.map!==redGlow) m.map.dispose();
        m.dispose();
      }
    });
  }
}
