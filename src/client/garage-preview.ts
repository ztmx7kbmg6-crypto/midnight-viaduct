import type {MyCar} from '../shared/career.js';
import * as T from 'three';
import {cars} from '../shared/physics.js';
import {release,vehicle} from './finish.js';
import {VisualCar} from './car.js';

/** A single-model, side-on viewer. It renders only after a car is selected. */
export class GaragePreview {
  private readonly renderer:T.WebGLRenderer;
  private readonly scene=new T.Scene();
  private readonly camera=new T.OrthographicCamera(-3.2,3.2,2.2,-2.2,.1,80);
  private model:T.Object3D|null=null;
  private special:VisualCar|null=null;
  private request=0;
  private disposed=false;
  private width=0;
  private height=0;
  private currentIndex=3;
  private build?:MyCar;
  private readonly observer:ResizeObserver;

  constructor(private readonly canvas:HTMLCanvasElement,private compact=false){
    this.scene.background=new T.Color(0x10141c);
    this.renderer=new T.WebGLRenderer({canvas,alpha:false,antialias:true,powerPreference:'low-power'});
    this.renderer.outputColorSpace=T.SRGBColorSpace;
    this.renderer.toneMapping=T.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure=1.05;
    this.scene.add(new T.HemisphereLight(0xc8d9ed,0x25222b,2.05));
    const key=new T.DirectionalLight(0xffe1bd,3.2);key.position.set(5,8,4);this.scene.add(key);
    const rim=new T.DirectionalLight(0x76baff,2.1);rim.position.set(-5,4,-5);this.scene.add(rim);
    const fill=new T.DirectionalLight(0xffffff,1.15);fill.position.set(1,2,-7);this.scene.add(fill);
    const floor=new T.Mesh(new T.PlaneGeometry(200,200),new T.MeshStandardMaterial({color:0x151923,roughness:.82,metalness:.08}));
    floor.rotation.x=-Math.PI/2;floor.position.y=-.025;this.scene.add(floor);
    const line=new T.Mesh(new T.PlaneGeometry(200,.018),new T.MeshBasicMaterial({color:0xff7650,transparent:true,opacity:.55}));
    line.rotation.x=-Math.PI/2;line.position.y=.002;this.scene.add(line);
    this.camera.position.set(12,3.0,0);this.camera.lookAt(0,.78,0);
    this.observer=new ResizeObserver(()=>this.resize());this.observer.observe(canvas);
    this.resize();
  }

  async select(index:number,build?:MyCar){
    this.build=build;
    const token=++this.request;
    this.currentIndex=index;
    const cfg=cars[index];
    const label=document.getElementById('garage-car-name');if(label)label.textContent=build?.name??cfg.name;
    const spec=document.getElementById('car-spec');if(spec)spec.textContent=cfg.type+'   /   '+Math.round(cfg.top*3.6)+' KM/H';
    const status=document.getElementById('garage-loading');
    if(status){status.hidden=false;status.textContent='車両モデルを読み込み中...';}
    try{
      if(cfg.id==='ramjet-omega'){
        if(this.special){this.special.dispose();this.special=null;this.model=null;}
        else if(this.model){this.scene.remove(this.model);release(this.model);this.model=null;}
        this.special=new VisualCar(index,false,undefined,this.compact,build);
        this.model=this.special.object;this.scene.add(this.model);this.resize();this.render();if(status)status.hidden=true;return;
      }
      const result=await vehicle(cfg.id,cfg.color,this.compact,build?parseInt(build.paint.slice(1),16):undefined,build?.upgrades.aero??0);
      if(this.disposed||token!==this.request){release(result.root);return;}
      if(this.special){this.special.dispose();this.special=null;this.model=null;}
      else if(this.model){this.scene.remove(this.model);release(this.model);}
      this.model=result.root;
      this.model.rotation.y=0;
      this.scene.add(this.model);
      this.resize();
      this.render();
      if(status)status.hidden=true;
    }catch(error){
      if(token===this.request){
        if(status)status.textContent='車両モデルを読み込めませんでした';
        console.error('Car preview failed to load',cfg.id,error);
      }
    }
  }

  setCompact(compact:boolean){
    if(this.compact===compact)return;
    this.compact=compact;
    void this.select(this.currentIndex,this.build);
  }

  dispose(){
    if(this.disposed)return;
    this.disposed=true;this.request++;this.observer.disconnect();
    if(this.special){this.special.dispose();this.special=null;this.model=null;}
    else if(this.model){this.scene.remove(this.model);release(this.model);this.model=null;}
    this.renderer.dispose();
  }

  private resize(){
    if(this.disposed)return;
    const width=Math.max(1,this.canvas.clientWidth),height=Math.max(1,this.canvas.clientHeight);
    if(width===this.width&&height===this.height)return;
    this.width=width;this.height=height;
    const ratio=Math.min(window.devicePixelRatio||1,1.25);
    this.renderer.setPixelRatio(ratio);this.renderer.setSize(width,height,false);
    const aspect=width/height,viewHeight=4.35;
    this.camera.left=-viewHeight*aspect/2;this.camera.right=viewHeight*aspect/2;
    this.camera.top=viewHeight/2;this.camera.bottom=-viewHeight/2;
    this.camera.updateProjectionMatrix();this.render();
  }

  private render(){if(!this.disposed)this.renderer.render(this.scene,this.camera);}
}
