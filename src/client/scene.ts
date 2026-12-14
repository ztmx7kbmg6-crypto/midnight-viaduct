import {mergeGeometries} from 'three/addons/utils/BufferGeometryUtils.js';
import coverage from './occupancy.json' with {type:'json'};
import * as T from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { DRACOLoader, DRACO_GLTF_CONFIG } from 'three/addons/loaders/DRACOLoader.js';
import { type Sample, type Track } from '../shared/tracks.js';

const textures=new T.TextureLoader();
const assetBase=import.meta.env.BASE_URL;
function surface(name:string,across:number,along:number){
  function load(channel:string){
    const map=textures.load(assetBase+'materials/'+name+'-'+channel+'.jpg');
    map.wrapS=map.wrapT=T.RepeatWrapping;
    map.repeat.set(across,along);
    map.anisotropy=8;
    if(channel==='Diffuse') map.colorSpace=T.SRGBColorSpace;
    return map;
  }
  return {map:load('Diffuse'),normalMap:load('nor_gl'),roughnessMap:load('Rough')};
}

const lampSpan = 36;
const box = (x:number,y:number,z:number) => new T.BoxGeometry(x,y,z);
const solid = (color:number,roughness=.78,metalness=.1) => new T.MeshStandardMaterial({color,roughness,metalness});
const luminous = (color:number,power=2) => new T.MeshBasicMaterial({color:new T.Color(color).multiplyScalar(power)});
const seed = (n:number) => { let state=n>>>0; return () => ((state=(Math.imul(state,1664525)+1013904223)>>>0)/4294967296); };
const point=(p:Sample,side:number,rise:number)=>new T.Vector3(p.x+Math.cos(p.heading)*side,p.y+rise,p.z-Math.sin(p.heading)*side);
type Item = [T.Vector3,number,T.Vector3, T.Color?];

function instances(geometry:T.BufferGeometry,material:T.Material,items:Item[],target:T.Group) {
  if (!items.length) { geometry.dispose(); return; }
  const mesh=new T.InstancedMesh(geometry,material,items.length);
  const d=new T.Object3D();
  items.forEach(([p,yaw,scale,color],i)=>{
    d.position.copy(p); d.rotation.y=yaw; d.scale.copy(scale); d.updateMatrix();
    mesh.setMatrixAt(i,d.matrix);
    if (color) mesh.setColorAt(i,color);
  });
  mesh.computeBoundingSphere();
  target.add(mesh);
}

function strip(points:Sample[],left:number,right:number,low:number,high:number,first:number,spacing:number) {
  const coords:number[]=[], uv:number[]=[], indices:number[]=[];
  points.forEach((p,i)=>{
    coords.push(...point(p,left,low).toArray(),...point(p,right,high).toArray());
    uv.push(0,(first+i)*spacing,1,(first+i)*spacing);
    const a=i*2;
    if (i>0) indices.push(a-2,a,a-1,a-1,a,a+1);
  });
  const geo=new T.BufferGeometry();
  geo.setAttribute('position',new T.Float32BufferAttribute(coords,3));
  geo.setAttribute('uv',new T.Float32BufferAttribute(uv,2));
  geo.setIndex(indices); geo.computeVertexNormals(); geo.computeBoundingSphere();
  return geo;
}

export interface Lamps { local:T.Vector3; beam:T.Vector3; illuminated:{value:number} }
export function buildLandscape(track:Track, headlight:Lamps) {
  const group=new T.Group();
  const reflections:T.Mesh[]=[];
  const road=new T.MeshStandardMaterial({...surface('asphalt_02',track.route.width/5,.2),normalScale:new T.Vector2(.44,.44),roughness:1,metalness:.12,side:T.DoubleSide});
  const water=new T.MeshStandardMaterial({color:0x1a293c,roughness:.25,metalness:.56});
  water.onBeforeCompile=shader=>{
    shader.vertexShader=shader.vertexShader.replace('#include <common>','#include <common>\nvarying vec2 waterUV;')
      .replace('#include <begin_vertex>','#include <begin_vertex>\nwaterUV=position.xy;');
    shader.fragmentShader=shader.fragmentShader.replace('#include <common>','#include <common>\nvarying vec2 waterUV;')
      .replace('#include <roughnessmap_fragment>',`#include <roughnessmap_fragment>
        float ripple=sin(waterUV.x*.061+waterUV.y*.67+sin(waterUV.x*.23)*1.6);
        ripple+=sin(waterUV.y*.40-waterUV.x*.059)*.70;
        roughnessFactor+=ripple*.073;
      `).replace('#include <normal_fragment_maps>',`#include <normal_fragment_maps>
        normal=normalize(normal+vec3(ripple*.028,0.,sin(waterUV.y*.27)*.032));
      `);
  };
  const night={value:1};
  const rainfall={value:0};
  const asphaltUniforms={rainfall,night, lampOffset:{value:lampSpan}, carPosition:{value:headlight.local}, carBeam:{value:headlight.beam}, lampsOn:headlight.illuminated };
  road.onBeforeCompile=(shader)=>{
    Object.assign(shader.uniforms,asphaltUniforms);
    shader.vertexShader=shader.vertexShader.replace('#include <common>','#include <common>\nvarying vec2 roadUV; varying vec3 roadWorld;')
      .replace('#include <begin_vertex>','#include <begin_vertex>\nroadUV = uv; roadWorld = (modelMatrix * vec4(position,1.)).xyz;');
    shader.fragmentShader=shader.fragmentShader.replace('#include <common>',`#include <common>
      varying vec2 roadUV; varying vec3 roadWorld;
      uniform float rainfall,night, lampOffset, lampsOn;
      uniform vec3 carPosition, carBeam;
      float hash(vec2 v){return fract(sin(dot(v,vec2(43.233,83.171)))*25928.54);}
    `).replace('#include <color_fragment>',`#include <color_fragment>
      float grain = hash(floor(vec2(roadUV.x*480.,roadUV.y*35.)));
      float cloud = .77 + .23*sin(roadUV.y*.77 + sin(roadUV.y*.082)*3.+roadUV.x*20.);
      diffuseColor.rgb *= (.61 + grain*.23) * cloud;
      float x = roadUV.x;
      float rut=abs(abs(fract(x*2.)-.5)-.124);
      float rubber=(1.-smoothstep(.012,.069,rut))*(.54+.36*sin(roadUV.y*.18+x*9.));
      diffuseColor.rgb*=1.-rubber*.49;
      float lines = max(1.-smoothstep(.004,.011,abs(x-.065)),1.-smoothstep(.004,.011,abs(x-.935)));
      float approach=mod(roadUV.y,690.);
      float junction=0.;
      ${junctions.map(s=>'junction=max(junction,1.-step(32.,abs(roadUV.y-'+(s-49).toFixed(1)+')));').join('\n')}
      float edge=.99-.128*smoothstep(10.,58.,approach);
      float hatch=step(edge,1.-x)*step(approach,60.)*step(.56,fract(approach*.42+x*6.));
      lines=max(lines,junction*(max(hatch,step(abs(1.-x-edge),.006)*step(approach,60.))));
      float center = (1.-smoothstep(.004,.009,abs(x-.5)))*step(.54,fract(roadUV.y/12.));
      diffuseColor.rgb = mix(diffuseColor.rgb,vec3(.49,.49,.46), max(lines*.68,center*.77));
    `).replace('#include <roughnessmap_fragment>',`#include <roughnessmap_fragment>
      float poolsMask=sin(roadUV.y*.25+sin(x*9.)*1.1)+sin(x*13.+roadUV.y*.11)+.42*sin(x*25.-roadUV.y*.28);
      float wet=rainfall*smoothstep(-.85,1.18,poolsMask+(.5-roughnessFactor)*.8);
      float paint=max(lines,center);
      roughnessFactor=mix(.75,.10,wet);
      diffuseColor.rgb*=1.-wet*.23*(1.-paint);
    `).replace('#include <emissivemap_fragment>',`#include <emissivemap_fragment>
      float period = abs(fract(roadUV.y/lampOffset+.5)-.5);
      float pools = exp(-period*period*32.)*.075;
      float reflection = exp(-period*period*10.)*exp(-pow((x-.77)*5.,2.))*cloud*.14;
      float cool = exp(-period*period*15.)*exp(-pow((x-.21)*7.,2.))*cloud*.045;
      vec3 ray=roadWorld-carPosition;
      float nearLights=smoothstep(.87,.992,dot(normalize(ray+vec3(.0001)),carBeam))*exp(-max(0.,length(ray)-4.)*.037)*lampsOn;
      totalEmissiveRadiance+=vec3(.74,.81,.88)*paint*nearLights*(.45+grain*.7);
      totalEmissiveRadiance += (vec3(1.,.366,.12)*(pools+reflection) + vec3(.18,.53,1.)*cool
        + vec3(.52,.66,.87)*nearLights*.22) * (.72 + grain*.28);
      totalEmissiveRadiance*=(.06+.94*night)*(.32+.68*rainfall);
    `);
  };
  const atlas=document.createElement('canvas');
  atlas.width=1024;
  atlas.height=1024;
  const context=atlas.getContext('2d')!;
  context.textAlign='center';
  context.textBaseline='middle';
  context.font='bold 84px sans-serif';
  const labels=['首都湾岸物流','東都電機','星空ホテル','明光不動産','新港倉庫','MIDNIGHT','光速通信','ベイサイド'];
  labels.forEach((text,i)=>{
    const y=i*128;
    context.fillStyle=['#052946','#430d2a','#19122f','#06403a'][i%4];
    context.fillRect(0,y,1024,128);
    context.strokeStyle=context.fillStyle=['#72ecff','#ff5689','#ffcb74','#7cffee'][i%4];
    context.lineWidth=4;
    context.strokeRect(8,y+7,1008,114);
    context.fillText(text,512,y+66);
  });
  const ads=new T.CanvasTexture(atlas);
  ads.colorSpace=T.SRGBColorSpace;
  const deckMaterial=new T.MeshStandardMaterial({...surface('concrete_wall_004',.6,.16),vertexColors:true,side:T.DoubleSide,roughness:.81});
  const adPanel=new T.MeshStandardMaterial({map:ads,emissiveMap:ads,emissive:0xffffff,emissiveIntensity:.66});
  const metal=surface('metal_plate_02',1,1);
  const checker=solid(0xffffff);
  checker.onBeforeCompile=shader=>{
    shader.vertexShader=shader.vertexShader.replace('#include <common>','#include <common>\nvarying vec2 barrelUV;')
      .replace('#include <begin_vertex>','#include <begin_vertex>\nbarrelUV=uv;');
    shader.fragmentShader=shader.fragmentShader.replace('#include <common>','#include <common>\nvarying vec2 barrelUV;')
      .replace('#include <color_fragment>',`#include <color_fragment>
        float row=floor(barrelUV.y*5.);
        float check=mod(row+floor(barrelUV.x*12.),2.);
        diffuseColor.rgb=row>=4.||row<1.?vec3(1.,.52,.012):mix(vec3(.8,.012,.004),vec3(.88),check);`);
  };
  const trim=new T.MeshStandardMaterial({...metal,roughness:.74,metalness:.34});
  const facade=surface('concrete_wall_004',.42,.42);
  const building=solid(0xa6a8a5,.73,.12);
  building.userData.cityTextures=[facade.map,facade.normalMap,facade.roughnessMap];
  building.onBeforeCompile=shader=>{
    shader.uniforms.facadeDiffuse={value:facade.map};
    shader.uniforms.facadeNormal={value:facade.normalMap};
    shader.uniforms.facadeRough={value:facade.roughnessMap};
    shader.uniforms.night=night;
    shader.uniforms.ads={value:ads};
    shader.vertexShader=shader.vertexShader.replace('#include <common>','#include <common>\nvarying vec3 buildingWorld;').replace('#include <begin_vertex>',`#include <begin_vertex>
      vec4 bWorld=vec4(position,1.);
      #ifdef USE_INSTANCING
        bWorld=instanceMatrix*bWorld;
      #endif
      buildingWorld=(modelMatrix*bWorld).xyz;
    `);
    shader.fragmentShader=shader.fragmentShader.replace('#include <common>',`#include <common>
      varying vec3 buildingWorld;
      uniform float night;
      uniform sampler2D ads;
      uniform sampler2D facadeDiffuse,facadeNormal,facadeRough;
      float winRand(vec2 p){return fract(sin(dot(p,vec2(83.71,13.181)))*42135.22);}
    `).replace('#include <color_fragment>',`#include <color_fragment>
      vec3 baseGeomNormal=normalize(cross(dFdx(buildingWorld),dFdy(buildingWorld))+vec3(.00001));
      vec3 facadeWeights=pow(abs(baseGeomNormal),vec3(5.));
      facadeWeights/=max(.0001,facadeWeights.x+facadeWeights.y+facadeWeights.z);
      vec2 facadeUvX=buildingWorld.zy*.42;
      vec2 facadeUvY=buildingWorld.xz*.42;
      vec2 facadeUvZ=buildingWorld.xy*.42;
      vec3 facadeColor=texture2D(facadeDiffuse,facadeUvX).rgb*facadeWeights.x
        +texture2D(facadeDiffuse,facadeUvY).rgb*facadeWeights.y
        +texture2D(facadeDiffuse,facadeUvZ).rgb*facadeWeights.z;
      diffuseColor.rgb*=mix(vec3(.77),facadeColor,.82);
    `).replace('#include <normal_fragment_maps>',`#include <normal_fragment_maps>
      vec3 normalX=texture2D(facadeNormal,facadeUvX).xyz*2.-1.;
      vec3 normalY=texture2D(facadeNormal,facadeUvY).xyz*2.-1.;
      vec3 normalZ=texture2D(facadeNormal,facadeUvZ).xyz*2.-1.;
      vec3 worldX=vec3(normalX.z*sign(baseGeomNormal.x),normalX.y,normalX.x*sign(baseGeomNormal.x));
      vec3 worldY=vec3(normalY.x,normalY.z*sign(baseGeomNormal.y),normalY.y*sign(baseGeomNormal.y));
      vec3 worldZ=vec3(normalZ.x*sign(baseGeomNormal.z),normalZ.y,normalZ.z*sign(baseGeomNormal.z));
      vec3 mappedWorld=normalize(worldX*facadeWeights.x+worldY*facadeWeights.y+worldZ*facadeWeights.z);
      normal=normalize(mix(normal,mat3(viewMatrix)*mappedWorld,.19));
    `).replace('#include <roughnessmap_fragment>',`#include <roughnessmap_fragment>
      float roughX=texture2D(facadeRough,facadeUvX).r;
      float roughY=texture2D(facadeRough,facadeUvY).r;
      float roughZ=texture2D(facadeRough,facadeUvZ).r;
      roughnessFactor=mix(roughnessFactor,roughX*facadeWeights.x+roughY*facadeWeights.y+roughZ*facadeWeights.z,.62);
    `).replace('#include <emissivemap_fragment>',`#include <emissivemap_fragment>
      vec3 dx=dFdx(buildingWorld), dy=dFdy(buildingWorld);
      vec3 n=abs(normalize(cross(dx,dy)+vec3(.00001)));
      vec2 w=vec2(n.x>n.z ? buildingWorld.z*.47 : buildingWorld.x*.47,buildingWorld.y*.33);
      vec2 f=fract(w);
      float rand=winRand(floor(w)+floor(buildingWorld.xz*.016)*21.);
      float glass = smoothstep(.13,.21,f.x)*(1.-smoothstep(.76,.83,f.x))*
        smoothstep(.20,.27,f.y)*(1.-smoothstep(.64,.74,f.y));
      vec3 warm=vec3(.77,.39,.16);
      vec3 cool=vec3(.19,.40,.62);
      vec3 eye=normalize(cameraPosition-buildingWorld);
      vec2 shift=vec2(n.x>n.z?eye.z:eye.x,eye.y);
      vec2 interior=f-shift*(.12+rand*.18);
      float back=step(.17,interior.x)*step(interior.x,.8)*step(.19,interior.y)*step(interior.y,.74);
      float blind=step(.6,fract(interior.y*12.))*step(rand,.65);
      float mullion=1.-smoothstep(.01,.04,abs(interior.x-.48));
      float depth=mix(.24,1.,back)*(1.-.53*mullion)*(1.-.42*blind);
      float office=step(.47,winRand(floor(buildingWorld.xz*.024)));
      float windowMask=mix(glass,step(.065,f.x)*step(.12,f.y),office)*(1.-n.y);
      float ribbon=step(.08,f.x)*step(.18,f.y)*step(f.y,.88);
      windowMask=mix(glass,ribbon,office)*(1.-n.y);
      diffuseColor.rgb*=mix(.92,.062,windowMask)*(.69+.31*smoothstep(-3.,23.,buildingWorld.y));
      vec3 reflected=mix(vec3(.045,.072,.12),vec3(.25,.47,.68),1.-night);
      float fresnel=pow(max(0.,1.-abs(dot(n,abs(eye)))),3.);
      totalEmissiveRadiance += windowMask*(reflected*(.09+fresnel*.42+rand*.067)+night*depth*step(.48,rand)*mix(warm,cool,step(.73,rand))*(.24+rand*.65));
      float along=n.x>n.z?buildingWorld.z:buildingWorld.x;
      float across=n.x>n.z?buildingWorld.x:buildingWorld.z;
      vec2 panel=vec2(along/26.,(buildingWorld.y-13.)/18.);
      float code=winRand(floor(panel)+floor(across*.25));
      vec2 uvSign=fract(panel);
      float billboard=step(.79,code)*step(.1,uvSign.x)*step(uvSign.x,.9)*step(uvSign.y,.22)*step(.8,1.-n.y);
      billboard*=step(12.,buildingWorld.y)*step(buildingWorld.y,69.);
      float label=floor(fract(code*37.)*8.);
      vec2 adUv=vec2((uvSign.x-.1)/.8,(label+.04+uvSign.y*4.12)/8.);
      if((n.x>n.z && eye.x>0.)||(n.z>=n.x && eye.z<0.))adUv.x=1.-adUv.x;
      vec3 signColor=texture2D(ads,adUv).rgb;
      totalEmissiveRadiance=mix(totalEmissiveRadiance,signColor*(.6+night*2.7),billboard);
    `);
  };
  const rail=new T.MeshStandardMaterial({...surface('metal_plate_02',.33,.51),roughness:.76,metalness:.84,side:T.DoubleSide});
  const wall=new T.MeshStandardMaterial({...surface('precast_concrete_wall',.65,.19),roughness:.96,side:T.DoubleSide});
  const pole=new T.MeshStandardMaterial({...surface('concrete_wall_004',1,3),roughness:.95});
  const amber=luminous(0xffab6b,3.8), cyan=luminous(0x78ccff,2.3), red=luminous(0xff263f,2.7);
  const forest=track.route.environment==='mountain';
  const tree=forest?new T.MeshStandardMaterial({...surface('forest_leaves_02',2,1),roughness:.92}):solid(0xffffff);
  const bark=forest?new T.MeshStandardMaterial({...surface('japanese_cedar_bark',1,4),roughness:.96}):solid(0x42372f);
  const terrain=new T.Mesh(new T.PlaneGeometry(26000,26000,64,64),track.route.environment==='bay' ? water : solid(0x20252e));
  terrain.rotation.x=-Math.PI/2; terrain.position.y=track.route.environment==='mountain' ? 10 : -1.5; group.add(terrain);
  const mountain=track.route.environment==='mountain';
  const region=track.route.region??track.route.id;
  const occupied=new Set<number>(region==='c1'?coverage.c1:region==='daikoku'?coverage.daikoku:[]);
  const cell=(x:number,z:number)=>Math.floor(x/20)*1024+Math.floor(z/20);
  const roads=new Map<number,Sample[]>();
  for(const p of track.points){
    const key=cell(p.x,p.z);
    occupied.add(key);
    if(!roads.has(key))roads.set(key,[]);
    roads.get(key)!.push(p);
  }
  function nearRoad(pos:{x:number,z:number},r:number){
    for(let x=Math.floor((pos.x-r)/20);x<=Math.floor((pos.x+r)/20);x++)
      for(let z=Math.floor((pos.z-r)/20);z<=Math.floor((pos.z+r)/20);z++)
        if(roads.get(x*1024+z)?.some(p=>(p.x-pos.x)**2+(p.z-pos.z)**2<=r*r))return true;
    return false;
  }
  const city=track.route.environment==='city' || track.route.environment==='port';
  const rng=seed(track.route.id.charCodeAt(0)*291);
  const sections:{chunk:T.Group;center:Sample}[]=[];
  const chunkSize=96;
  const signCanvas=document.createElement('canvas');
  signCanvas.width=512;
  signCanvas.height=128;
  const signContext=signCanvas.getContext('2d')!;
  signContext.fillStyle=mountain?'#323c4e':'#105341';
  signContext.fillRect(0,0,512,128);
  signContext.strokeStyle='#a7c5b5'; signContext.lineWidth=3;
  signContext.strokeRect(6,6,500,116);
  signContext.fillStyle='#f3edce';
  signContext.font='bold 36px sans-serif';
  signContext.fillText(track.route.jp,22,55);
  signContext.font='bold 22px sans-serif';
  signContext.fillText(track.route.name.toUpperCase(),22,95);
  signContext.font='bold 46px sans-serif';
  signContext.fillText('↑',444,80);
  const signTexture=new T.CanvasTexture(signCanvas);
  signTexture.colorSpace=T.SRGBColorSpace;
  const sign=new T.MeshStandardMaterial({map:signTexture,emissive:0x949d89,emissiveMap:signTexture,emissiveIntensity:.44,roughness:.72});
  sign.onBeforeCompile=shader=>{
    shader.uniforms.beamOrigin={value:headlight.local};
    shader.uniforms.beamDirection={value:headlight.beam};
    shader.uniforms.power=headlight.illuminated;
    shader.vertexShader=shader.vertexShader.replace('#include <common>',`#include <common>
      varying vec3 signPosition;`).replace('#include <begin_vertex>',`#include <begin_vertex>
      signPosition=(modelMatrix*vec4(position,1.)).xyz;`);
    shader.fragmentShader=shader.fragmentShader.replace('#include <common>',`#include <common>
      varying vec3 signPosition;
      uniform vec3 beamOrigin,beamDirection;
      uniform float power;`).replace('#include <emissivemap_fragment>',`#include <emissivemap_fragment>
      vec3 source=beamOrigin-signPosition;
      float beam=smoothstep(.93,.998,dot(-normalize(source),beamDirection));
      float retro=pow(max(0.,dot(normalize(source),normalize(cameraPosition-signPosition))),90.);
      totalEmissiveRadiance+=diffuseColor.rgb*power*retro*beam*2.4;
    `);
  };
  const signSpacing=960;
  const half=track.route.width/2;
  const featureAt=(s:number)=>track.route.features.find(([a,b])=>s/track.length>=a && s/track.length<=b)?.[2];
  const junctions:number[]=[];
  if(city)for(let s=78;s+24<track.length;s+=690){
    if(track.route.features.some(([a,b])=>a*track.length<s+24 && b*track.length>s-80))continue;
    junctions.push(s);
  }
  const setback=(s:number)=>{
    const crossing=78+690*Math.round((s-78)/690);
    if(!junctions.includes(crossing))return 0;
    const t=Math.max(0,Math.min(1,(23-Math.abs(s-crossing+19))/16));
    return 1.25*t*t*(3-2*t);
  };
  for (let first=0; first<track.points.length-1; first+=chunkSize) {
    const chunk=new T.Group(); group.add(chunk);
    const end=Math.min(first+chunkSize,track.points.length-1);
    const pts=track.points.slice(first,end+1);
    sections.push({chunk,center:pts[Math.floor(pts.length/2)]});
    const wet=new T.Mesh(strip(pts,-half,half,0,0,first,track.spacing),road);
    // Expand only the verge. Keep lane paint, UV scale and the playable edge fixed.
    const rightEdge=pts.map((p,i)=>{
      const extra=setback((first+i)*track.spacing);
      if(!extra)return p;
      const shifted=point(p,-extra,0);
      const pos=wet.geometry.getAttribute('position');
      const v=point(p,-half-extra,0);
      pos.setXYZ(i*2,v.x,v.y,v.z);
      wet.geometry.getAttribute('uv').setX(i*2,-extra/(2*half));
      return {...p,x:shifted.x,z:shifted.z};
    });
    wet.geometry.computeBoundingSphere();
    wet.geometry.computeVertexNormals();
    wet.receiveShadow=true; chunk.add(wet); reflections.push(wet);
    for (const side of [-1,1]) {
      if (mountain) {
        chunk.add(new T.Mesh(strip(pts,side*(half+.48),side*(half+.57),.42,.93,first,track.spacing),rail));
        chunk.add(new T.Mesh(strip(pts,side*(half+.43),side*(half+.65),.78,.94,first,track.spacing),rail));
        chunk.add(new T.Mesh(strip(pts,side*(half+.20),side*(half+.78),-.07,-1.4,first,track.spacing),wall));
        chunk.add(new T.Mesh(strip(pts,side*(half+.65),side*(half+.75),-1.4,-9,first,track.spacing),wall));
      } else {
        chunk.add(new T.Mesh(strip(side<0?rightEdge:pts,side*half,side*(half+.30),-.69,1.09,first,track.spacing),wall));
        chunk.add(new T.Mesh(strip(side<0?rightEdge:pts,side*(half-.08),side*(half+.36),1.09,1.12,first,track.spacing),rail));
      }
    }
    const poles:Item[]=[], amberItems:Item[]=[], coldItems:Item[]=[], redItems:Item[]=[], buildings:Item[]=[], trees:Item[]=[], trunks:Item[]=[];
    for (let s=Math.ceil(first*track.spacing/lampSpan)*lampSpan;s<end*track.spacing;s+=lampSpan) {
      const p=track.at(s), feature=featureAt(s);
      const side=s%72===0 ? -1 : 1;
      const poleSide=side*(half+(mountain?.48:.35)+(side<0?setback(s):0));
      if (feature!=='tunnel'&&feature!=='shelter') {
        poles.push([point(p,poleSide,3.9),p.heading,new T.Vector3(.18,7.8,.18)]);
        poles.push([point(p,poleSide-side*1.24,7.75),p.heading,new T.Vector3(2.5,.14,.14)]);
        amberItems.push([point(p,poleSide-side*2.2,7.64),p.heading,new T.Vector3(.92,.13,.43)]);
      } else {
        amberItems.push([point(p,side*(half-1.1),5.23),p.heading,new T.Vector3(.44,.22,3.5)]);
      }
      coldItems.push([point(p,-side*(half+.32+(side>0?setback(s):0)),.79),p.heading,new T.Vector3(.13,.16,.55)]);
      if (feature==='bridge'&&!mountain) {
        const pair=point(p,0,0);
        if (s%360===0) {
          for (const side of [-1,1]) {
            poles.push([point(p,side*(half+1.8),19),p.heading,new T.Vector3(1.8,39,2.1)]);
            redItems.push([point(p,side*(half+1.8),39),p.heading,new T.Vector3(.54,.39,.55)]);
            for (let i=1;i<6;i++) {
              const origin=point(p,side*(half+1.8),37-i*1.1);
              for(const direction of [-1,1]){
                // The chord on the inside of a bent deck cuts across the lane.
                // Place the shoe farther out until the low part of the stay clears the rail.
                const anchor=track.at(s+direction*i*19);
                let extra=.54;
                for(let j=1;j<=10;j++){
                  const t=j*.012,roadPoint=track.at(s+direction*i*19*(1-t));
                  const v=point(anchor,side*(half+extra),1.1).lerp(origin,t);
                  const lateral=side*((v.x-roadPoint.x)*Math.cos(roadPoint.heading)-(v.z-roadPoint.z)*Math.sin(roadPoint.heading));
                  extra+=Math.max(0,(half+.45-lateral)/(1-t));
                }
                const end=point(anchor,side*(half+extra),1.1);
                if(extra>.65)poles.push([point(anchor,side*(half+extra*.5),.91),anchor.heading,new T.Vector3(extra+.36,.39,.55)]);
                const cable=new T.Mesh(new T.CylinderGeometry(.13,.13,origin.distanceTo(end),5),rail);
                cable.position.copy(end).lerp(origin,.5);
                cable.quaternion.setFromUnitVectors(new T.Vector3(0,1,0),origin.clone().sub(end).normalize());
                chunk.add(cable);
              }
            }
          }
          poles.push([pair.add(new T.Vector3(0,24,0)),p.heading,new T.Vector3(track.route.width+5,1.6,1.45)]);
        }
      }
      if (s%72===0 && !mountain) poles.push([new T.Vector3(p.x,p.y*.5-1,p.z),p.heading,new T.Vector3(2.7,p.y+2,3.4)]);
      if (s%108===0 && feature==='merge') {
        const rampPoints=Array.from({length:50},(_,i)=>{
          const q=track.at(s+i*3), r=point(q,-half-4-Math.pow((49-i)/49,2)*23,-1);
          return {...q,x:r.x,y:r.y,z:r.z};
        });
        chunk.add(new T.Mesh(strip(rampPoints,-3,3,0,0,0,3),road));
      }
    }
    for (const [start,finish,feature] of track.route.features) if (feature==='tunnel') {
      const t=pts.filter((_,i)=>(first+i)*track.spacing>=start*track.length&&(first+i)*track.spacing<=finish*track.length);
      if (t.length>=2) {
        chunk.add(new T.Mesh(strip(t,-half,half,5.65,5.65,first,track.spacing),wall));
        for (const side of [-1,1]) chunk.add(new T.Mesh(strip(t,side*(half+.3),side*(half+.31),1.05,5.65,first,track.spacing),wall));
      }
    }
    for(const [start,finish,feature] of track.route.features){
      if(feature==='shelter'){
        const span=pts.filter((_,i)=>(first+i)*track.spacing>=start*track.length&&(first+i)*track.spacing<=finish*track.length);
        if(span.length>=2){
          chunk.add(new T.Mesh(strip(span,-half-.38,half+.38,5.45,5.45,first,track.spacing),wall));
          const from=start*track.length,to=finish*track.length;
          for(let s=Math.ceil(from/6)*6;s<=to;s+=6){
            const p=track.at(s);
            for(const side of [-1,1])poles.push([point(p,side*(half+.26),2.65),p.heading,new T.Vector3(.34,5.3,.38)]);
            poles.push([point(p,0,5.22),p.heading,new T.Vector3(track.route.width+.72,.30,.46)]);
          }
        }
      }else if(feature==='bridge'&&mountain){
        const span=pts.filter((_,i)=>(first+i)*track.spacing>=start*track.length&&(first+i)*track.spacing<=finish*track.length);
        if(span.length>=2){
          chunk.add(new T.Mesh(strip(span,-half-.12,-half+.2,-.35,-.78,first,track.spacing),wall));
          chunk.add(new T.Mesh(strip(span,half-.2,half+.12,-.78,-.35,first,track.spacing),wall));
          for(let s=Math.ceil(start*track.length/24)*24;s<=finish*track.length;s+=24){
            const p=track.at(s);
            poles.push([point(p,0,-3.1),p.heading,new T.Vector3(.9,4.8,track.route.width-1.25)]);
          }
        }
      }
    }
    const firstSign = (mountain ? 108 : 92);
    for(let s=firstSign+Math.max(0,Math.ceil((first*track.spacing-firstSign)/signSpacing))*signSpacing;s<end*track.spacing;s+=signSpacing){
      if(featureAt(s)==='tunnel'||featureAt(s)==='shelter') continue;
      const p=track.at(s);
      const width=mountain ? 4.9 : 6.3;
      const side=mountain ? -half*.59 : half*.33;
      const signCenter=point(p,side,mountain ? 4.8 : 6.2);
      const face=new T.Mesh(new T.PlaneGeometry(width,width*.25),sign);
      face.position.copy(signCenter);face.rotation.y=p.heading+Math.PI;
      chunk.add(face);
      poles.push([signCenter.clone().addScaledVector(new T.Vector3(Math.sin(p.heading),0,Math.cos(p.heading)),.1),p.heading,new T.Vector3(width,.16,.2)]);
      const y=mountain ? 2.36 : 3.12;
      poles.push([point(p,-half-.43,y),p.heading,new T.Vector3(.19,y*2,.20)]);
      if(!mountain) poles.push([point(p,half+.43,y),p.heading,new T.Vector3(.19,y*2,.20)]);
      poles.push([point(p,mountain ? -half*.54 : 0,y*2),p.heading,new T.Vector3(mountain ? half : 2*half+.95,.14,.22)]);
    }
    if(mountain) for(let i=first;i<end;i+=2) {
      const p=track.points[i];
      for(const side of [-1,1]) {
        poles.push([point(p,side*(half+.26),.36),p.heading,new T.Vector3(.105,.93,.115)]);
        if(i%6===0) amberItems.push([point(p,side*(half+.21),.85),p.heading,new T.Vector3(.085,.105,.07)]);
      }
    }
    for (let i=first; i<end; i+=6) {
      const p=track.points[i];
      for (const side of [-1,1]) {
        if (city) {
          for (let row=0;row<4;row++) {
            if (rng()<.18) continue;
            const x=12+rng()*17, z=10+rng()*21;
            const height=9+rng()*(row===0 ? 61 : 130);
            const base=p.y-15;
            const pos=point(p,side*(half+20+row*41+rng()*14),base+height*.5-p.y);
            // Reserve the rotated footprint against both surveyed buildings and the road.
            const radius=Math.hypot(x,z)/2;
            let blocked=false;
            for(let a=Math.floor((pos.x-radius)/20);a<=Math.floor((pos.x+radius)/20);a++){
              for(let b=Math.floor((pos.z-radius)/20);b<=Math.floor((pos.z+radius)/20);b++){
                if(occupied.has(a*1024+b))blocked=true;
              }
            }
            if(blocked)continue;
            occupied.add(cell(pos.x,pos.z));
            if (height>60 && rng()>.62) redItems.push([pos.clone().add(new T.Vector3(0,height*.5+.7,0)),0,new T.Vector3(.7,.32,.65)]);
            buildings.push([pos,p.heading+rng()*.8,new T.Vector3(x,height,z),new T.Color().setScalar(.57+rng()*.6)]);
          }
        }
        if (mountain) {
          for (let row=0;row<4;row++) {
            const pos=point(p,side*(half+4+row*7+rng()*6), (side>0 ? -4 : 2)*(row*.8+.4));
            const size=4+rng()*7;
            const angle=rng()*6,radius=size*.39;
            if(nearRoad(pos,half+radius+.65))continue;
            trunks.push([pos.clone().add(new T.Vector3(0,size*.07,0)),angle,new T.Vector3(.38,size*1.17,.38)]);
            const tint=new T.Color().setHSL(.25+.024*angle,.38+.045*row,.24+.022*angle);
            for(let layer=0;layer<3;layer++){
              const r=radius*(1-layer*.21);
              trees.push([pos.clone().add(new T.Vector3(0,size*(.36+.21*layer),0)),angle+.61*layer,
                new T.Vector3(r,size*.56,r),tint.clone().multiplyScalar(1+layer*.44)]);
            }
          }
        }
      }
    }
    if (!track.closed && first===0) {
      const p=track.at(track.length-12);
      for (const side of [-1,1]) coldItems.push([point(p,side*half,2),p.heading,new T.Vector3(.25,4,.25)]);
      amberItems.push([point(p,0,4.5),p.heading,new T.Vector3(half*2,.2,.24)]);
    }
    for(const material of [wall,rail]){
      const parts:T.BufferGeometry[]=[];
      for(const child of [...chunk.children]){
        if(!(child instanceof T.Mesh)||child.material!==material)continue;
        child.updateMatrix();
        parts.push(child.geometry.applyMatrix4(child.matrix));
        chunk.remove(child);
      }
      if(parts.length)chunk.add(new T.Mesh(mergeGeometries(parts),material));
      for(const geometry of parts)geometry.dispose();
    }
    if(city){
      const steel:Item[]=[], towers:Item[]=[], drums:Item[]=[];
      const start=first*track.spacing, stop=end*track.spacing;
      const part=(p:Sample,x:number,y:number,w:number,h:number,d:number,c:number,yaw=p.heading)=>{
        steel.push([point(p,x,y),yaw,new T.Vector3(w,h,d),new T.Color(c)]);
      };
      // Sliding acoustic panels with steel frames and open sight lines.
      for(let i=first;i<end;i++){
        const p=track.points[i], q=track.points[i+1], s=i*track.spacing;
        if(featureAt(s)==='tunnel')continue;
        for(const side of [-1,1]){
          const x=side*(half+.19);
          const frame=side<0?rightEdge[i-first]:p;
          if((Math.floor(s/92)+side+2)%4<2){
            part(frame,x,1.84,.11,1.55,.10,0x697581);
            const a=point(frame,x,0), b=point(side<0?rightEdge[i-first+1]:q,x,0);
            for(let j=0;j<9;j++){
              const v=a.clone().lerp(b,.5);v.y+=1.19+j*.168;
              steel.push([v,Math.atan2(b.x-a.x,b.z-a.z),new T.Vector3(.08,.108,a.distanceTo(b)+.03),new T.Color(j===8?0xbfc5cb:0x647582)]);
            }
          }else if(i%3===0)part(frame,side*(half-.17),.72,.12,.17,.42,0xe9a22a);
        }
      }
      for(let s=Math.ceil(start/34)*34;s<stop;s+=34){
        if(featureAt(s))continue;
        for(const side of [-1,1]){
          const k=Math.floor(s/34)*7+side*3+31;
          if(k%6===0||region==='daikoku'&&k%3!==0)continue;
          const p=track.at(s), x=side*(half+19+k%7), h=19+(k*13)%48;
          const base=point(p,x,h/2-10);
          if(nearRoad(base,half+18))continue;
          const round=k%5===0;
          (round?towers:buildings).push([base,p.heading,new T.Vector3(round?12:22,h+20,round?12:26),new T.Color([0xc6d1d9,0xc3ac97,0x869aab,0x5b6e7d][k%4])]);
          part(p,x,h+1.7,10,3.4,12,0x798598);
          part(p,x+3,h+4,3,1.3,5,0xb1b6b6);
          if(!round&&k%4===1){
            const g=new T.PlaneGeometry(16,2);
            const uv=g.getAttribute('uv'),row=Math.floor(k/4)%8;
            for(let j=0;j<uv.count;j++)uv.setY(j,1-(row+1-uv.getY(j))/8);
            const ad=new T.Mesh(g,adPanel);
            ad.position.copy(point(p,x,Math.min(15,h-3))).addScaledVector(new T.Vector3(Math.sin(p.heading),0,Math.cos(p.heading)),-13.55);
            ad.rotation.y=p.heading+Math.PI;
            part(p,x,Math.min(15,h-3),16.4,2.38,27,0x384350);
            chunk.add(ad);
          }
          if(!round){
            for(let y=1;y<=h;y+=6)part(p,x,y,22.55,.38,26.6,k%2?0x82898e:0xbcb6a7);
            for(const dx of [-10,10])part(p,x+dx,h*.5,1,h+1,26.3,0x9e9e9c);
          }
        }
      }
      // A curved elevated collector with a box girder, parapets and individual pier caps.
      for(const s of junctions){
        if(s<start||s>=stop)continue;
        const p=track.at(s);
        const span=(t:number)=>{
          const v=point(p,t,8.8+.0008*t*t).addScaledVector(new T.Vector3(Math.sin(p.heading),0,Math.cos(p.heading)),t*.68+.004*t*t);
          return {...p,x:v.x,y:v.y,z:v.z,heading:p.heading+Math.atan2(1,.68+.008*t)};
        };
        const path=Array.from({length:65},(_,i)=>span(i*4-128));
        const spans:T.BufferGeometry[]=[];
        function girder(x:number,y:number,w:number,h:number,c:number){
          const left=x-w/2,right=x+w/2,top=y+h/2,bottom=y-h/2;
          for(const coords of [[left,right,top,top],[right,left,bottom,bottom],[left,left,bottom,top],[right,right,top,bottom]]){
            const [u,v,a,b]=coords;
            const g=strip(path,u,v,a,b,0,4), rgb=new T.Color(c);
            const colors=new T.BufferAttribute(new Float32Array(path.length*6),3);
            for(let i=0;i<colors.count;i++)colors.setXYZ(i,rgb.r,rgb.g,rgb.b);
            g.setAttribute('color',colors);spans.push(g);
          }
        }
        girder(0,0,10,.62,0xb3b4ac);
        for(const side of [-1,1]){
          girder(side*3,-1,.85,1.6,0x465a59);
          girder(side*3,-1.79,1.35,.16,0x263739);
          girder(side*4.83,.82,.34,1.1,0x929897);
          girder(side*4.83,1.42,.39,.09,0xe4e2d5);
        }
        const deck=new T.Mesh(mergeGeometries(spans),deckMaterial);
        deck.castShadow=true;chunk.add(deck);
        for(const g of spans)g.dispose();
        for(let t=-124;t<=124;t+=4){
          const a=span(t);
          if(Math.abs(t)%36===16 && !nearRoad(a,half+4.8)){
            poles.push([point(a,0,-14),a.heading,new T.Vector3(2.6,23,2.8)]);
            part(a,0,-2.5,8.5,1.25,3,0xa3a49f);
          }
        }
        for(let j=0;j<3;j++){
          const q=track.at(s-20+j*.95);
          drums.push([point(q,-half-.5,.57),q.heading,new T.Vector3(.41,1.12,.41)]);
        }
      }
      instances(box(1,1,1),trim,steel,chunk);
      instances(new T.CylinderGeometry(1,1,1,32),building,towers,chunk);
      instances(new T.CylinderGeometry(1,1,1,24),checker,drums,chunk);
    }
    instances(box(1,1,1),pole,poles,chunk);
    instances(box(1,1,1),amber,amberItems,chunk);
    instances(box(1,1,1),cyan,coldItems,chunk);
    instances(box(1,1,1),red,redItems,chunk);
    instances(box(1,1,1),building,buildings,chunk);
    if(city)for(const obj of chunk.children)if(obj instanceof T.InstancedMesh && (obj.material===building||obj.material===trim)) obj.castShadow=true;
    if(trees.length){
      const crown=new T.IcosahedronGeometry(1,1);
      const vertices=crown.getAttribute('position');
      for(let i=0;i<vertices.count;i++){
        const x=vertices.getX(i),y=vertices.getY(i),z=vertices.getZ(i);
        const r=.82+.17*Math.sin(52*x+23*y+61*z);
        vertices.setXYZ(i,x*r,y*.51,z*r);
      }
      crown.computeVertexNormals();
      instances(crown,tree,trees,chunk);
      chunk.children.at(-1)!.userData.plants='crown';
    }
    instances(box(1,1,1),bark,trunks,chunk);
    if(trunks.length)chunk.children.at(-1)!.userData.plants='trunk';
  }
  return {group,reflections,building,mountain,track,terrain,red,night,rainfall,ads,sections};
}

type CityManifest = { tiles:{ file:string; x:number; z:number }[] };
export class CityAssets {
  private draco = new DRACOLoader().setDecoderPath(DRACO_GLTF_CONFIG).setWorkerLimit(2);
  private loader = new GLTFLoader().setDRACOLoader(this.draco);
  private records:CityManifest['tiles']=[];
  private loaded=new Map<string,T.Object3D>();
  private pending=new Set<string>();
  private used=new Set<string>();
  private failed=new Set<string>();
  readonly group=new T.Group();
  active=true;
  constructor(readonly route:string, readonly material:T.Material, readonly beacon:T.Material, readonly elevation?:(x:number,z:number)=>number) {
    fetch(assetBase+'city/'+route+'/manifest.json').then(async response=>{
      if (response.ok && response.headers.get('Content-Type')?.includes('json')) this.records=(await response.json() as CityManifest).tiles;
    }).catch(()=>{});
  }
  update(x:number,z:number,maxDistance=760,maxTiles=24) {
    if (!this.records.length) return;
    const closest=this.records.map(record=>({record,dist:Math.hypot(record.x-x,record.z-z)})).filter(v=>v.dist<maxDistance).sort((a,b)=>a.dist-b.dist).slice(0,maxTiles);
    this.used=new Set(closest.map(v=>v.record.file));
    for (const [key,model] of this.loaded) if (!this.used.has(key)) {
      this.group.remove(model);
      model.traverse(o=>{ if(o instanceof T.Mesh) o.geometry.dispose(); });
      this.loaded.delete(key);
    }
    for (const {record:{file,x,z}} of closest) {
      if (this.pending.size>=3) break;
      if (this.pending.has(file)||this.loaded.has(file)||this.failed.has(file)) continue;
      this.pending.add(file);
      this.loader.load(assetBase+'city/'+this.route+'/'+file,gltf=>{
        gltf.scene.traverse(o=>{
          if(o instanceof T.Mesh) {
            for (const m of Array.isArray(o.material)?o.material:[o.material]) m.dispose();
            o.material=this.material;
          }
        });
        if(this.elevation){
          const base=new T.Box3().setFromObject(gltf.scene).min.y;
          if(Number.isFinite(base))gltf.scene.position.y=this.elevation(x,z)-base;
        }
        if (this.active && this.used.has(file)) {
          const top=new T.Box3().setFromObject(gltf.scene);
          if(top.max.y-top.min.y>52){
            let highest=-Infinity;
            const summit=new T.Vector3();
            const vertex=new T.Vector3();
            gltf.scene.traverse(child=>{
              if(!(child instanceof T.Mesh))return;
              const positions=child.geometry.getAttribute('position');
              for(let i=0;i<positions.count;i++){
                vertex.fromBufferAttribute(positions,i).applyMatrix4(child.matrixWorld);
                if(vertex.y>highest){
                  highest=vertex.y;
                  summit.copy(vertex);
                }
              }
            });
            const marker=new T.Mesh(new T.SphereGeometry(.42,6,4),this.beacon);
            marker.position.copy(gltf.scene.worldToLocal(summit));
            marker.position.y+=.45;
            gltf.scene.add(marker);
          }
          this.loaded.set(file,gltf.scene); this.group.add(gltf.scene);
        } else gltf.scene.traverse(o=>{if(o instanceof T.Mesh) o.geometry.dispose();});
        this.pending.delete(file);
        if (!this.active && this.pending.size===0) this.draco.dispose();
      },undefined,()=>{
        this.pending.delete(file); this.failed.add(file);
        if (!this.active && this.pending.size===0) this.draco.dispose();
      });
    }
  }
  dispose() {
    this.active=false;
    if (this.pending.size===0) this.draco.dispose();
  }
}

interface TerrainData { x:number; z:number; cols:number; rows:number; step:number; heights:number[] }
export async function loadTerrain(id:string,world:ReturnType<typeof buildLandscape>) {
  const response=await fetch(assetBase+'terrain/'+id+'.json');
  if (!response.ok) throw new Error('Terrain unavailable');
  const {x,z,cols,rows,step,heights}=await response.json() as TerrainData;
  if (!world.group.parent) return;
  // Carve a continuous clearance envelope around the active road, including both arms
  // of each hairpin. A coarse DEM quad can otherwise bridge over the lower carriageway.
  for(const p of world.track.points){
    const a=Math.floor((p.x-x)/step),b=Math.floor((p.z-z)/step);
    for(let i=a-1;i<=a+2;i++)for(let j=b-1;j<=b+2;j++){
      if(i<0||j<0||i>=cols||j>=rows)continue;
      if(Math.hypot(x+i*step-p.x,z+j*step-p.z)<step*1.5+9){
        const k=j*cols+i;
        heights[k]=Math.min(heights[k],Math.floor((p.y-2.5)*10));
      }
    }
  }
  const geometry=new T.PlaneGeometry((cols-1)*step,(rows-1)*step,cols-1,rows-1);
  geometry.rotateX(-Math.PI/2);
  const pos=geometry.getAttribute('position');
  const colors=new Float32Array(pos.count*3);
  const foliage=new T.Color(0x708875), grass=new T.Color(0x94a682), rock=new T.Color(0x848581);
  const sample=(i:number)=>heights[Math.max(0,Math.min(heights.length-1,i))]/10;
  for(let i=0;i<pos.count;i++){
    const px=x+(i%cols)*step,pz=z+Math.floor(i/cols)*step;
    pos.setXYZ(i,px,sample(i),pz);
    const slope=Math.hypot(sample(i+1)-sample(i-1),sample(i+cols)-sample(i-cols))/(step*2);
    const pattern=Math.cos(px*.037+Math.cos(pz*.023))*Math.sin(pz*.030);
    const color=foliage.clone().lerp(grass,pattern*.31+.31).lerp(rock,Math.min(.65,Math.max(0,slope-.36)));
    color.toArray(colors,i*3);
  }
  geometry.setAttribute('color',new T.BufferAttribute(colors,3));
  geometry.computeVertexNormals();
  geometry.computeBoundingSphere();
  const ground=new T.Mesh(geometry,new T.MeshStandardMaterial({...surface('forest_ground_04',cols*1.5,rows*1.5),vertexColors:true,roughness:.95}));
  let minimumHeight=Infinity;
  for(const height of heights)minimumHeight=Math.min(minimumHeight,height);
  world.terrain.position.y=minimumHeight/10-2;
  world.group.add(ground);
  const elevation=(px:number,pz:number) => {
    const gx=Math.max(0,Math.min(cols-1.001,(px-x)/step));
    const gz=Math.max(0,Math.min(rows-1.001,(pz-z)/step));
    const i=Math.floor(gx), j=Math.floor(gz);
    const fx=gx-i, fz=gz-j;
    const a=sample(j*cols+i)*(1-fx)+sample(j*cols+i+1)*fx;
    const b=sample((j+1)*cols+i)*(1-fx)+sample((j+1)*cols+i+1)*fx;
    return a*(1-fz)+b*fz;
  };
  for(const {chunk} of world.sections){
    const trunks=chunk.children.find(o=>o.userData.plants==='trunk') as T.InstancedMesh|undefined;
    const crowns=chunk.children.find(o=>o.userData.plants==='crown') as T.InstancedMesh|undefined;
    if(!trunks||!crowns)continue;
    const m=new T.Matrix4();
    for(let i=0;i<trunks.count;i++){
      trunks.getMatrixAt(i,m);
      const shift=elevation(m.elements[12],m.elements[14])-m.elements[13]+m.elements[5]*.08;
      m.elements[13]+=shift;
      trunks.setMatrixAt(i,m);
      for(let j=i*3;j<i*3+3;j++){
        crowns.getMatrixAt(j,m);m.elements[13]+=shift;crowns.setMatrixAt(j,m);
      }
    }
    for(const mesh of [trunks,crowns]){mesh.instanceMatrix.needsUpdate=true;mesh.computeBoundingSphere();}
  }
  return elevation;
}
