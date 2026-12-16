import * as T from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { HDRLoader } from 'three/addons/loaders/HDRLoader.js';
import { buildLandscape, CityAssets, loadTerrain } from './scene.js';
import { VisualCar } from './car.js';
import { setVehicleDetail } from './vehicle-detail.js';
import { cars, pose, type Driver, type State } from '../shared/physics.js';
import type { Track } from '../shared/tracks.js';

const assetBase=import.meta.env.BASE_URL;
const glowShader={
  uniforms:{tDiffuse:{value:null},pace:{value:0},lowCost:{value:0},focus:{value:new T.Vector2(.5,.49)}},
  vertexShader:`varying vec2 vUv; void main(){vUv=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
  fragmentShader:`uniform sampler2D tDiffuse; uniform float pace,lowCost; uniform vec2 focus; varying vec2 vUv;
    void main(){
      vec2 vec=vUv-focus;
      float edge=smoothstep(.16,.66,length(vec));
      float strength=pace*.055*edge;
      vec3 center=texture2D(tDiffuse,vUv).rgb;
      vec3 c=center;
      if(lowCost>.5){
        if(pace>.24)c=mix(center,texture2D(tDiffuse,vUv-vec*strength).rgb,.25);
      }else{
        c=center*.32;
        for(int i=1;i<5;i++){float t=float(i)*.25;c+=texture2D(tDiffuse,vUv-vec*t*strength).rgb*.17;}
      }
      float fringe=smoothstep(.63,.9,pace)*edge*.004;
      c.r+=.28*(texture2D(tDiffuse,vUv+vec*fringe).r-texture2D(tDiffuse,vUv).r);
      c.b+=.28*(texture2D(tDiffuse,vUv-vec*fringe).b-texture2D(tDiffuse,vUv).b);
      float grain=fract(sin(dot(gl_FragCoord.xy,vec2(12.9898,78.233)))*43758.54)-.5;
      c=max(vec3(0.),c*mix(vec3(.95,1.,1.05),vec3(1.06,1.,.95),smoothstep(.08,.8,c.g))+grain*.003);
      c*=1.-.31*pow(length(vec),1.9);
      gl_FragColor=vec4(c,1.);
    }`,
};
function sky() {
  const geo=new T.SphereGeometry(2400,30,20);
  return new T.Mesh(geo,new T.ShaderMaterial({
    side:T.BackSide,depthWrite:false,
    vertexShader:`varying vec3 direction;
      void main(){direction=position;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
    fragmentShader:`varying vec3 direction;
      void main(){
        vec3 d=normalize(direction); float h=smoothstep(-.13,.46,d.y);
        float streak=pow(max(0.,dot(d,normalize(vec3(-.34,.14,.8)))),12.);
        vec3 night=mix(vec3(.057,.070,.10),vec3(.007,.012,.029),h);
        vec3 moonDirection=normalize(vec3(.15,.24,-.84));
        float m=dot(d,moonDirection);
        vec3 glow=pow(max(m,0.),270.)*vec3(.027,.04,.066);
        gl_FragColor=vec4(night+vec3(.065,.029,.026)*streak*(1.-h)+glow,1.);
      }`,
  }));
}
type Particle={position:T.Vector3; v:T.Vector3; age:number; ttl:number; type:number};
class Particles {
  private readonly count=380;
  private readonly store:Particle[]=Array.from({length:this.count},()=>({position:new T.Vector3(),v:new T.Vector3(),age:1,ttl:0,type:0}));
  private cursor=0;
  private readonly geo=new T.BufferGeometry();
  private readonly pos=new T.BufferAttribute(new Float32Array(this.count*3),3).setUsage(T.DynamicDrawUsage);
  private readonly life=new T.BufferAttribute(new Float32Array(this.count),1).setUsage(T.DynamicDrawUsage);
  private readonly kind=new T.BufferAttribute(new Float32Array(this.count),1).setUsage(T.DynamicDrawUsage);
  private readonly nominal={value:1};
  readonly mesh:T.Points;
  constructor() {
    this.geo.setAttribute('position',this.pos).setAttribute('life',this.life).setAttribute('kind',this.kind);
    this.mesh=new T.Points(this.geo,new T.ShaderMaterial({
      uniforms:{dpi:this.nominal},transparent:true,depthWrite:false,
      vertexShader:`attribute float life,kind; varying float alpha,mode; uniform float dpi;
        void main(){alpha=life;mode=kind;vec4 m=modelViewMatrix*vec4(position,1.);
        float size=kind<.5 ? (65.+(1.-life)*101.) : kind<1.5 ? 15. : 24.;
        gl_PointSize=clamp(size*dpi/max(1.,-m.z),1.,53.);
        gl_Position=projectionMatrix*m;}`,
      fragmentShader:`varying float alpha,mode;
        void main(){vec2 uv=gl_PointCoord-.5; float r=length(uv);
        float a=1.-smoothstep(.06,.49,r);
        vec3 color=mode<.5 ? vec3(.5,.55,.60) : mode<1.5 ? vec3(3.,1.28,.15) : vec3(1.95,.03,.07);
        gl_FragColor=vec4(color,a*alpha*(mode<.5 ? .22 : .76));}`,
    }));
    this.mesh.frustumCulled=false;
  }
  emit(position:T.Vector3,forward:T.Vector3,state:State) {
    const drifting=state.slide>.18 && state.speed>9;
    const sparks=state.impact>.17;
    const trail=state.lights&&state.speed>29;
    const type=sparks ? 1 : drifting ? 0 : 2;
    if (!sparks&&!drifting&&!trail) return;
    for(let i=0;i<(sparks ? 5 : 2);i++){
      const p=this.store[this.cursor++%this.count];
      const side=sparks&&state.panel<2?(state.panel===0?-1:1):(i%2===0?-1:1);
      const contact=state.panel===3?2.12:state.panel===2?-2.12:Math.random()*2-1;
      p.position.copy(position).addScaledVector(forward,sparks?contact:-2.1);
      const arm=side*(sparks&&state.panel<2?1:.65);
      p.position.x+=forward.z*arm;p.position.z-=forward.x*arm;
      p.position.y+=type===2 ? .66 : .30;
      p.v.set((Math.random()-.5)*5,type===1 ? 1+Math.random()*4 : .34,(Math.random()-.5)*5).addScaledVector(forward,type===1 ? -6 : 1);
      if(type===2) p.v.set(0,0,0);
      p.age=0; p.ttl=type===0 ? .85+Math.random()*.37 : type===1 ? .32+Math.random()*.23 : .24;
      p.type=type;
    }
  }
  clear(){for(const p of this.store)p.age=p.ttl;}
  update(dt:number,scale:number) {
    this.nominal.value=scale;
    this.store.forEach((p,i)=>{
      p.age+=dt;
      if (p.age>=p.ttl) {this.life.setX(i,0);return;}
      if(p.type===1) p.v.y-=dt*10;
      p.position.addScaledVector(p.v,dt);
      this.pos.setXYZ(i,p.position.x,p.position.y,p.position.z);
      this.life.setX(i,1-p.age/p.ttl); this.kind.setX(i,p.type);
    });
    this.pos.needsUpdate=this.life.needsUpdate=this.kind.needsUpdate=true;
  }
}

export class GameRender {
  private renderer:T.WebGLRenderer;
  private scene=new T.Scene();
  private camera=new T.PerspectiveCamera(58,1,.16,2550);
  private composer:EffectComposer;
  private reflection:import('three/addons/postprocessing/SSRPass.js').SSRPass|null=null;
  private reflectionRequest=0;
  private simple:RenderPass;
  private bloom:UnrealBloomPass;
  private speedPass:ShaderPass;
  private world?:ReturnType<typeof buildLandscape>;
  private city?:CityAssets;
  private sky=sky();
  private skies=new Map<boolean,T.Texture>();
  private capture=new T.WebGLCubeRenderTarget(128,{type:T.HalfFloatType});
  private probe=new T.CubeCamera(.3,440,this.capture);
  private lastCapture=-Infinity;
  private daylight=false;
  private reflect(time:number,position:T.Vector3,local:string){
    // PERFORMANCE uses the HDR environment already assigned to the scene and
    // skips the six-view local cube capture. That capture multiplies GPU work
    // across every online client; HIGH and ULTRA retain moving-city reflections.
    if(this.quick)return;
    if(time-this.lastCapture<(this.ultra?85:190))return;
    const subject=this.visual.get(local)!.vehicle.object;
    const visible=subject.visible;
    subject.visible=false;
    this.probe.position.copy(position).y+=1.18;
    try{
      this.probe.update(this.renderer,this.scene);
      this.lastCapture=time;
    }finally{subject.visible=visible;}
    for(const {vehicle} of this.visual.values()){
      vehicle.frame.traverse(o=>{
        if(o instanceof T.Mesh && o.material instanceof T.MeshPhysicalMaterial){
          if(!o.material.envMap){
            o.material.envMap=this.capture.texture;
            o.material.needsUpdate=true;
          }
          o.material.envMapIntensity=this.daylight?1.02:1.85;
        }
      });
    }
  }
  private visual=new Map<string,{vehicle:VisualCar; index:number;buildKey?:string}>();
  private headlight={local:new T.Vector3(),beam:new T.Vector3(0,0,1),illuminated:{value:1}};
  private particles=new Particles();
  private headlights=[new T.SpotLight(0xffe7c9,1050,78,.39,.72,2),new T.SpotLight(0xffe7c9,1050,78,.39,.72,2)];
  private headlightTargets=[new T.Object3D(),new T.Object3D()];
  private focus=new T.Vector3();
  private previousCar=new T.Vector3();
  private lastWidth=0;
  private lastHeight=0;
  private quick=new URLSearchParams(location.search).get('quality')==='low'||matchMedia('(pointer:coarse)').matches;
  private minimum=false;
  private quality=!this.quick;
  private ultra=false;
  private pixelScale=1;
  private stableFps=false;
  private frameTargetMs=1000/60;
  private scaleCap=1;
  private stableSlowFrames=0;
  private stableFastFrames=0;
  private lastCity=0;
  private lastParticle=0;
  private track!:Track;
  private rear=new T.PerspectiveCamera(22,4.4,.25,330);
  private rearBuffer=new T.WebGLRenderTarget(352,80,{type:T.HalfFloatType});
  private screen=new T.OrthographicCamera(-1,1,1,-1,0,2);
  private display=new T.Mesh(new T.PlaneGeometry(2,2),new T.MeshBasicMaterial({map:this.rearBuffer.texture,side:T.DoubleSide}));
  private mirror=document.getElementById('mirror')!;
  private markers=document.getElementById('rivals')!;
  private lastRear=-Infinity;
  private lastLabels=-Infinity;
  private wet=false;
  private clouds?:T.Texture;
  setWeather(wet:boolean){
    this.wet=wet;
    this.setDay(this.daylight);
    this.makeReflection();
    this.lastWidth=0;
  }
  private rearView(time:number,car:T.Vector3,heading:number,grade:number,local:Driver,drivers:Driver[]){
    const renderer=this.renderer;
    if(time-this.lastRear>(this.minimum?120:this.stableFps?85:this.quick?65:38)){
      this.lastRear=time;
      const backward=new T.Vector3(-Math.sin(heading),-grade,-Math.cos(heading));
      this.rear.position.copy(car).addScaledVector(backward,1.9);
      this.rear.position.y+=1.58;
      this.rear.lookAt(this.rear.position.clone().addScaledVector(backward,20).add(new T.Vector3(0,-1.15,0)));
      const visible=new Map<T.Object3D,boolean>();
      for(const [id,{vehicle}] of this.visual){
        visible.set(vehicle.object,vehicle.object.visible);
        vehicle.object.visible=id!==local.id;
      }
      const shadows=renderer.shadowMap.autoUpdate;
      renderer.shadowMap.autoUpdate=false;
      renderer.setRenderTarget(this.rearBuffer);
      renderer.render(this.scene,this.rear);
      renderer.setRenderTarget(null);
      renderer.shadowMap.autoUpdate=shadows;
      for(const [obj,show] of visible)obj.visible=show;
    }
    const box=this.mirror.getBoundingClientRect();
    const x=box.left,y=this.lastHeight-box.bottom;
    renderer.setScissorTest(true);
    renderer.setScissor(x,y,box.width,box.height);
    renderer.setViewport(x,y,box.width,box.height);
    this.display.scale.x=-1;
    this.display.position.z=-1;
    renderer.render(this.display,this.screen);
    renderer.setScissorTest(false);
    renderer.setViewport(0,0,this.lastWidth,this.lastHeight);
    if(time-this.lastLabels<32)return;
    this.lastLabels=time;
    const labels=drivers.filter(d=>d!==local&&d.slot>=0).sort((a,b)=>b.state.s-a.state.s);
    const placed:{x:number,y:number}[]=[];
    while(this.markers.childElementCount>labels.length)this.markers.lastChild!.remove();
    for(const [i,d] of labels.entries()){
      const tag=this.markers.children[i] as HTMLElement??this.markers.appendChild(document.createElement('span'));
      const gap=d.state.s-local.state.s, loc=this.visual.get(d.id)!.vehicle.object.position;
      const ndc=loc.clone().add(new T.Vector3(0,2.1,0)).project(this.camera);
      const rear=gap< -2.2||gap<1.2&&Math.abs(ndc.x)>1;
      tag.hidden=!rear&&(gap>200||ndc.z>1||ndc.z< -1||Math.abs(ndc.x)>1.05);
      if(tag.hidden)continue;
      tag.className=rear?'behind':'ahead';
      tag.textContent=d.name+'  '+Math.round(Math.abs(gap))+' m';
      let x=rear?.5-(d.state.offset-local.state.offset)/this.track.route.width*.7:(ndc.x+1)*.5;
      x=Math.min(.9,Math.max(.1,x));
      if(rear){
        const side=Math.sign(d.state.offset-local.state.offset);
        x=.5-side*(.166+Math.min(.13,Math.abs(d.state.offset-local.state.offset)*.026));
        if(Math.abs(d.state.offset-local.state.offset)<1.4)x=local.state.offset<0?.677:.323;
      }
      const pixels=this.lastWidth*x;
      let y=rear?this.lastHeight*.85:Math.max(95,(1-ndc.y)*this.lastHeight*.5);
      while(placed.some(p=>Math.abs(p.x-pixels)<126&&Math.abs(y-p.y)<35))y-=36;
      placed.push({x:pixels,y});
      tag.style.left=pixels+'px';tag.style.top=y+'px';
    }
  }
  private sun=new T.DirectionalLight(0xfff1d9,0);
  setDay(day:boolean){
    this.daylight=day;
    this.lastCapture=-Infinity;
    this.sun.intensity=day?(this.wet?.65:2.25):0;
    this.renderer.shadowMap.enabled=day&&!this.minimum;
    this.renderer.toneMappingExposure=day?.72:.93;
    if(this.bloom)this.bloom.strength=day?.035:.22;
    const hdr=this.wet&&this.clouds?this.clouds:this.skies.get(day);
    this.sky.visible=!day&&!hdr;
    this.scene.background=hdr??new T.Color(day?0x9dccef:0x101524);
    this.scene.backgroundIntensity=this.wet?(day?.65:.075):(day?.64:.45);
    this.scene.environment=hdr??null;
    this.scene.fog=new T.FogExp2(day?0xc4d5e1:0x232635,this.wet?.0038:day?.00155:.0034);
    this.scene.environmentIntensity=this.wet?(day?.94:.23):day?.76:.19;
  }
  cameraMode=0;
  constructor(private canvas:HTMLCanvasElement){
    this.renderer=new T.WebGLRenderer({canvas,antialias:false,powerPreference:'high-performance'});
    this.renderer.toneMapping=T.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure=.93;
    this.scene.fog=new T.FogExp2(0x232635,.0034);
    this.scene.add(this.sky,this.particles.mesh,...this.headlights,...this.headlightTargets);
    this.headlights.forEach((lamp,i)=>{lamp.target=this.headlightTargets[i];lamp.castShadow=false;});
    this.scene.add(new T.HemisphereLight(0x9aa9df,0x3b2532,1.58));
    const moon=new T.DirectionalLight(0xaeb6f1,1.3); moon.position.set(30,70,-40);
    const warm=new T.DirectionalLight(0xff9b65,1.45); warm.position.set(-45,34,30);
    this.sun.castShadow=true;
    this.sun.shadow.mapSize.set(2048,2048);
    Object.assign(this.sun.shadow.camera,{left:-93,right:93,top:93,bottom:-93,near:.5,far:400});
    this.sun.shadow.camera.updateProjectionMatrix();
    this.sun.shadow.normalBias=.07;
    this.scene.add(this.sun.target);
    this.sun.position.set(45,65,12);
    this.scene.add(moon,warm,this.sun);
    const loader=new HDRLoader();
    loader.load(assetBase+'materials/overcast_soil_puresky.hdr',texture=>{
      texture.mapping=T.EquirectangularReflectionMapping;
      this.clouds=texture;
      if(this.wet)this.setDay(this.daylight);
    });
    for(const day of [false,true]){
      const file=day?'kloofendal_48d_partly_cloudy_puresky':'qwantani_night_puresky';
      loader.load(assetBase+'materials/'+file+'.hdr',texture=>{
        texture.mapping=T.EquirectangularReflectionMapping;
        this.skies.set(day,texture);
        if(day===this.daylight)this.setDay(day);
      });
    }
    this.setDay(false);
    this.composer=new EffectComposer(this.renderer);
    this.simple=new RenderPass(this.scene,this.camera);
    this.bloom=new UnrealBloomPass(new T.Vector2(1,1),.44,.32,1.02);
    this.speedPass=new ShaderPass(glowShader);
    this.bloom.enabled=!this.quick;
    this.speedPass.uniforms.lowCost.value=Number(this.quick);
    this.composer.addPass(this.simple);
    this.composer.addPass(this.bloom);
    this.composer.addPass(this.speedPass);
    this.composer.addPass(new OutputPass());
    this.resize();
  }
  private async makeReflection(){
    const request=++this.reflectionRequest;
    if(this.reflection) {
      this.composer.removePass(this.reflection); this.reflection.dispose(); this.reflection=null;
    }
    this.simple.enabled=true;
    if(this.quality && this.world && this.wet && !this.stableFps) {
      try{
        const {SSRPass}=await import('three/addons/postprocessing/SSRPass.js');
        if(request!==this.reflectionRequest||!this.quality||!this.wet||!this.world||this.stableFps)return;
        this.reflection=new SSRPass({renderer:this.renderer,scene:this.scene,camera:this.camera,width:1,height:1,selects:this.world.reflections,groundReflector:null});
        this.reflection.resolutionScale=this.ultra?.8:.5;
        this.reflection.maxDistance=42;
        this.reflection.opacity=.37;
        this.reflection.thickness=.26;
        this.reflection.blur=true;
        this.composer.insertPass(this.reflection,0);
      }catch(error){
        if(request===this.reflectionRequest)console.warn('Screen-space reflections unavailable',error);
      }
    }
    this.simple.enabled=!this.reflection;
  }
  get preset(){return this.minimum?'minimum':this.quick?'performance':this.ultra?'ultra':'high';}
  setFrameMode(value:string){
    const fps=Number(value);this.frameTargetMs=1000/([30,60,90,120].includes(fps)?fps:60);
    this.stableFps=fps===30;this.stableSlowFrames=0;this.stableFastFrames=0;
    this.bloom.enabled=!this.quick&&!this.stableFps;this.speedPass.uniforms.lowCost.value=Number(this.quick||this.stableFps);void this.makeReflection();
  }
  setQuality(value:string){
    const wasQuick=this.quick;
    this.minimum=value==='minimum';
    this.quick=this.minimum||value==='performance';
    this.ultra=value==='ultra';
    this.quality=!this.quick;
    this.bloom.enabled=!this.quick&&!this.stableFps;
    this.speedPass.uniforms.lowCost.value=Number(this.quick||this.stableFps);
    this.rearBuffer.setSize(this.minimum?224:352,this.minimum?56:80);
    for(const {vehicle} of this.visual.values()){
      vehicle.setCompact(this.quick);
      this.applyVehicleDetail(vehicle);
    }
    if(this.quick&&!wasQuick)for(const {vehicle} of this.visual.values())vehicle.frame.traverse(o=>{
      if(o instanceof T.Mesh&&o.material instanceof T.MeshPhysicalMaterial&&o.material.envMap===this.capture.texture){
        o.material.envMap=null;o.material.needsUpdate=true;
      }
    });
    this.makeReflection();
    this.lastWidth=0;
  }
  private applyVehicleDetail(vehicle:VisualCar){
    setVehicleDetail(vehicle.frame,this.minimum);
  }
  use(track:Track){
    if(this.track===track) return;
    this.track=track;
    this.city?.dispose();
    if(this.world) {
      this.world.ads.dispose();
      this.world.group.removeFromParent();
      const materials=new Set<T.Material>();
      this.world.group.traverse(o=>{
        if(o instanceof T.Mesh){o.geometry.dispose(); (Array.isArray(o.material)?o.material:[o.material]).forEach(m=>materials.add(m));}
      });
      materials.forEach(m=>{if(m instanceof T.MeshStandardMaterial){
          m.map?.dispose();
          m.normalMap?.dispose();
          m.roughnessMap?.dispose();
        }for(const texture of (m.userData.cityTextures??[]) as T.Texture[])texture.dispose();m.dispose();});
    }
    this.world=buildLandscape(track,this.headlight);
    this.scene.add(this.world.group);
    this.city=undefined;
    const world=this.world;
    const region=track.route.region??track.route.id;
    if(world.mountain){
      void loadTerrain(region,world).then(elevation=>{
        if(this.world===world && elevation && region==='hakone'){
          this.city=new CityAssets(region,world.building,world.red,elevation);
          world.group.add(this.city.group);
        }
      }).catch(error=>console.warn(error));
    } else {
      this.city=new CityAssets(region,world.building,world.red);
      world.group.add(this.city.group);
    }
    this.makeReflection(); this.lastWidth=0; this.lastCity=0;
    this.particles.clear();
    this.focus.set(0,0,0);
  }
  private resize(){
    const width=this.canvas.clientWidth, height=this.canvas.clientHeight;
    if (width===0 || height===0 || (width===this.lastWidth && height===this.lastHeight)) return;
    this.renderer.transmissionResolutionScale=this.quick?.35:this.ultra?1:.6;
    this.lastWidth=width;this.lastHeight=height;
    this.pixelScale=this.minimum ? .58 : this.quick ? .72 : Math.min(devicePixelRatio,this.ultra ? 2 : 1.16,Math.sqrt((this.ultra?4200000:1900000)/(width*height)));
    this.scaleCap=this.pixelScale;
    this.renderer.setPixelRatio(this.pixelScale);this.renderer.setSize(width,height,false);
    this.composer.setPixelRatio(this.pixelScale);this.composer.setSize(width,height);
    this.camera.aspect=width/height; this.camera.updateProjectionMatrix();
  }
  draw(drivers:Driver[],local:Driver,menu:boolean,time:number,dt:number,displayMs=0){
    // Adapt to actual frame time at every FPS target. A dropped frame is
    // quantized by the display refresh rate, so use a short moving budget.
    if(dt>0&&dt<.25){
      const budget=Math.max(this.frameTargetMs,displayMs);
      if(dt*1000>budget*1.22){this.stableSlowFrames++;this.stableFastFrames=0;}
      else if(dt*1000<budget*1.08){this.stableFastFrames++;this.stableSlowFrames=Math.max(0,this.stableSlowFrames-1);}
      else{this.stableSlowFrames=Math.max(0,this.stableSlowFrames-1);this.stableFastFrames=0;}
      let scale=this.pixelScale;
      if(this.stableSlowFrames>=5){scale=Math.max(.32,scale*.84);this.stableSlowFrames=0;}
      else if(this.stableFastFrames>=180){scale=Math.min(this.scaleCap,scale*1.05);this.stableFastFrames=0;}
      if(Math.abs(scale-this.pixelScale)>.005){
        this.pixelScale=scale;
        if(this.reflection)this.reflection.enabled=scale>=.72;
        this.bloom.enabled=!this.quick&&!this.stableFps&&scale>=.60;
        this.speedPass.uniforms.lowCost.value=Number(this.quick||this.stableFps||scale<.72);
        const w=this.canvas.clientWidth,h=this.canvas.clientHeight;
        this.renderer.setPixelRatio(scale);this.renderer.setSize(w,h,false);
        this.composer.setPixelRatio(scale);this.composer.setSize(w,h);
      }
    }
    this.resize();
    const ids=new Set(drivers.map(d=>d.id));
    for(const [id,v] of this.visual) if(!ids.has(id)){v.vehicle.dispose(); this.visual.delete(id);}
    const elapsed=time/1000;
    for(const d of drivers){
      let v=this.visual.get(d.id);
      const buildKey=d.build?JSON.stringify(d.build):undefined;
      if(!v||v.index!==d.car||v.buildKey!==buildKey){
        v?.vehicle.dispose();
        v={vehicle:new VisualCar(d.car,d.slot===-1&&d.trafficType&&d.trafficType!=='passenger'?d.trafficType:false,vehicle=>this.applyVehicleDetail(vehicle),this.quick,d.build),index:d.car,buildKey}; this.visual.set(d.id,v); this.scene.add(v.vehicle.object);
        this.applyVehicleDetail(v.vehicle);
      }
      v.vehicle.object.visible=(menu||d.state.s>=local.state.s-3.5||d.state.s<local.state.s-10)&&!(d.id===local.id&&!menu&&this.cameraMode===2);
      v.vehicle.update(d.state,this.track,elapsed,dt);
      if(!menu && (d.slot>=0||d.state.impact>.17) && time-this.lastParticle>22 && (d.state.speed>5||d.state.impact>.17)){
        const loc=v.vehicle.object.position;
        this.particles.emit(loc,new T.Vector3(Math.sin(v.vehicle.object.rotation.y),0,Math.cos(v.vehicle.object.rotation.y)),d.state);
      }
    }
    if(time-this.lastParticle>22) this.lastParticle=time;
    const p=pose(local.state,this.track), center=this.track.at(local.state.s);
    const lead=this.track.at(local.state.s+20);
    this.sun.target.position.set(lead.x,lead.y,lead.z);
    this.sun.position.copy(this.sun.target.position).add(new T.Vector3(84,151,36));
    const viewHeading=menu?center.heading:p.heading;
    const car=new T.Vector3(p.x,p.y,p.z), forward=new T.Vector3(Math.sin(viewHeading),0,Math.cos(viewHeading));
    const sideways=new T.Vector3(forward.z,0,-forward.x);
    const pace=local.state.speed/98;
    const shake = menu ? 0 : pace*.105+local.state.impact*.21;
    const cameraMode=menu ? 0 : this.cameraMode;
    const desired=car.clone().addScaledVector(forward,menu ? -7.0 : [-6.6,-5.5,1.31][cameraMode]);
    desired.addScaledVector(sideways,menu ? -3.15 : 0);
    desired.y+=menu ? 2.65 : [2.54,2.32,1.07][cameraMode];
    desired.x+=Math.sin(elapsed*43)*shake;
    desired.y+=Math.sin(elapsed*56)*shake*.56;
    const target=new T.Vector3(lead.x,lead.y+(menu ? 3.05 : cameraMode===2 ? 1.28 : .46),lead.z);
    if(menu) target.addScaledVector(sideways,this.camera.aspect>1.2 ? 11.5 : 6.7);
    else {
      target.copy(car).addScaledVector(forward,17);
      target.y+=17*center.grade+(cameraMode===2?1.15:.65);
      desired.y+=center.grade*[-6.6,-5.5,1.31][cameraMode];
    }
    if(this.focus.lengthSq()===0 || this.camera.position.distanceTo(desired)>36 || menu){
      this.camera.position.copy(desired); this.focus.copy(target);
    } else {
      // Damp yaw independently from translation. At 300 km/h smoothing the entire
      // world position would leave the camera another five metres behind the car.
      const delta=car.clone().sub(this.previousCar);
      this.camera.position.add(delta).lerp(desired,1-Math.exp(-dt*19));
      this.focus.add(delta).lerp(target,1-Math.exp(-dt*17));
    }
    this.previousCar.copy(car);
    this.camera.lookAt(this.focus);
    const fov=(menu ? 54 : [53,66,72][cameraMode])+pace*14;
    if(Math.abs(this.camera.fov-fov)>.10){this.camera.fov+=.12*(fov-this.camera.fov); this.camera.updateProjectionMatrix();}
    this.sky.position.copy(this.camera.position);
    this.headlight.local.copy(car).y+=.57;
    this.headlight.beam.set(Math.sin(p.heading),-.032,Math.cos(p.heading)).normalize();
    const lampsOn=!menu&&!this.daylight&&local.state.lights;
    this.headlight.illuminated.value=lampsOn?1:0;
    const across=new T.Vector3(this.headlight.beam.z,0,-this.headlight.beam.x);
    for(let i=0;i<this.headlights.length;i++){
      const lamp=this.headlights[i],target=this.headlightTargets[i];
      lamp.visible=lampsOn;
      lamp.position.copy(this.headlight.local).addScaledVector(this.headlight.beam,1.35).addScaledVector(across,i===0?-.46:.46);
      target.position.copy(lamp.position).addScaledVector(this.headlight.beam,44);
      target.position.y-=.68;
      target.updateMatrixWorld();
    }
    if(time-this.lastCity>200){
      const cityRange=this.quick||this.stableFps||this.pixelScale<.72?(menu?520:local.state.speed>68?500:local.state.speed>42?610:700):760;
      const cityTiles=this.quick||this.stableFps||this.pixelScale<.72?(menu?10:local.state.speed>68?8:local.state.speed>42?12:16):24;
      // Minimum keeps the detailed roadside silhouettes generated by the track,
      // while streaming only the nearest PLATEAU tiles. Those tiles are the
      // heaviest mobile geometry and distant ones contribute little at speed.
      const minimumRange=this.minimum?(menu?350:local.state.speed>68?360:local.state.speed>42?440:540):cityRange;
      const minimumTiles=this.minimum?(menu?5:local.state.speed>68?4:local.state.speed>42?6:8):cityTiles;
      this.city?.update(p.x,p.z,minimumRange,minimumTiles);this.lastCity=time;
    }
    this.particles.update(dt,this.pixelScale);
    this.speedPass.uniforms.pace.value=menu ? 0 : pace;
    if(this.world){
      const distanceLimit=this.daylight?1500:870;
      for(const {chunk,center} of this.world.sections){
        chunk.visible=Math.hypot(p.x-center.x,p.z-center.z)<distanceLimit+230;
      }
      this.world.night.value=this.daylight?0:1;
      this.world.rainfall.value=this.wet?1:0;
      this.world.red.color.setHex(0xff2033).multiplyScalar((.5+.5*Math.cos(elapsed*3.6))**6*5+.12);
    }
    this.reflect(time,car,local.id);
    this.composer.render(dt);
    if(!menu)this.rearView(time,car,p.heading,p.grade,local,drivers);
    else this.lastRear=-Infinity;
  }
}
