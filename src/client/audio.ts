import type { State } from '../shared/physics.js';
import { cars, type Car } from '../shared/physics.js';

/** Low-bandwidth sample based drivetrain with a locally synthesized music bed. */
export type EngineProfile='inline4'|'v6'|'v8'|'v12'|'electric';
type AudioSessionNavigator=Navigator&{audioSession?:{type:string}};
export function engineProfile(car:Car):EngineProfile{
  const type=`${car.name} ${car.type}`;
  if(/\bEV\b/i.test(type))return'electric';
  if(/\bV12\b/i.test(type))return'v12';
  if(/\bV8\b/i.test(type))return'v8';
  if(/\bV6\b/i.test(type))return'v6';
  return'inline4';
}
type EngineLayer={source:AudioBufferSourceNode;gain:GainNode;rate:number;sample:string;profile?:EngineProfile;role?:'idle'|'rev'|'main'};
const profileSamples:Array<{file:string;profile:EngineProfile;role:'idle'|'rev'|'main';rate:number}>=[
  {file:'v6_sport_loop',profile:'v6',role:'main',rate:.9},
  {file:'v8_idle_loop',profile:'v8',role:'idle',rate:.84},
  {file:'v8_rev_loop',profile:'v8',role:'rev',rate:.82},
  {file:'v12_supercar_loop',profile:'v12',role:'main',rate:.82},
  {file:'electric_car_loop',profile:'electric',role:'main',rate:.92},
];
export class DrivingAudio {
  private context?:AudioContext;
  private master?:GainNode;
  private engineBus?:GainNode;
  private musicBus?:GainNode;
  private windBus?:GainNode;
  private layers:EngineLayer[] = [];
  private wind?:GainNode;
  private filter?:BiquadFilterNode;
  private musicNodes:OscillatorNode[]=[];
  private musicTimer?:number;
  private musicStep=0;
  private buffers=new Map<string,AudioBuffer>();
  private exhaustBuffer?:AudioBuffer;
  private lastThrottle=0;
  private lastRev=0;
  private lastExhaustTime=0;
  private loading?:Promise<void>;
  private activation?:{generation:number;promise:Promise<boolean>};
  private generation=0;
  enabled=true;

  private init(){
    if(this.context)return this.context;
    try{
      const session=(navigator as AudioSessionNavigator).audioSession;
      if(session)session.type='playback';
    }catch{/* Use the browser's default media playback route when AudioSession is unavailable. */}
    const ctx=this.context=new AudioContext({latencyHint:'interactive'});
    const master=this.master=ctx.createGain();master.gain.value=0;master.connect(ctx.destination);
    const engine=this.engineBus=ctx.createGain();engine.gain.value=1;engine.connect(master);
    const music=this.musicBus=ctx.createGain();music.gain.value=.14;music.connect(master);
    const engineFilter=this.filter=ctx.createBiquadFilter();engineFilter.type='lowpass';engineFilter.frequency.value=1500;engineFilter.connect(engine);
    const wind=this.windBus=ctx.createGain();wind.gain.value=0;wind.connect(master);
    const noise=ctx.createBuffer(1,ctx.sampleRate,ctx.sampleRate),samples=noise.getChannelData(0);let low=0;
    for(let i=0;i<samples.length;i++){low=low*.87+(Math.random()-.5)*.13;samples[i]=low*3;}
    const src=ctx.createBufferSource();src.buffer=noise;src.loop=true;
    const band=ctx.createBiquadFilter();band.type='bandpass';band.frequency.value=700;band.Q.value=.55;
    this.wind=ctx.createGain();this.wind.gain.value=0;src.connect(band).connect(this.wind).connect(wind);src.start();
    // Original, royalty-free nocturnal synth motif; generated without a streamed music dependency.
    const notes=[55,82.41,110,138.59];
    notes.forEach((hz,i)=>{
      const osc=ctx.createOscillator(),gain=ctx.createGain(),lp=ctx.createBiquadFilter();
      osc.type=i%2?'triangle':'sine';osc.frequency.value=hz;lp.type='lowpass';lp.frequency.value=390;
      gain.gain.value=i%2?.13:.18;osc.connect(lp).connect(gain).connect(music);osc.start();this.musicNodes.push(osc);
    });
    const progression=[55,49,65.41,58.27,55,73.42,65.41,49];
    this.musicTimer=window.setInterval(()=>{
      const root=progression[this.musicStep++%progression.length],ratios=[1,1.5,2,2.52];
      this.musicNodes.forEach((osc,i)=>osc.frequency.setTargetAtTime(root*ratios[i],ctx.currentTime,.45));
    },2200);
    return ctx;
  }

  private activate(){
    const generation=this.generation;
    if(this.activation?.generation===generation)return this.activation.promise;
    const ctx=this.init();
    // Call resume synchronously in the original pointer/key activation. Mobile
    // Safari can discard autoplay permission if an await happens first.
    let resumed:Promise<void>;
    try{resumed=ctx.state==='running'?Promise.resolve():ctx.resume();}
    catch(error){resumed=Promise.reject(error);}
    this.loading??=this.loadEngines();
    // Start the synth bed as soon as the context resumes; remote engine samples
    // decode in parallel and must not hold the master bus at zero on mobile.
    const audible=resumed.then(()=>{
      if(generation===this.generation&&this.enabled)this.master!.gain.setTargetAtTime(.82,ctx.currentTime,.12);
    });
    const promise=Promise.all([audible,this.loading]).then(()=>{
      return this.enabled;
    }).catch(error=>{
      if(generation===this.generation){this.enabled=false;this.generation++;this.master?.gain.setTargetAtTime(0,ctx.currentTime,.04);}
      throw error;
    });
    this.activation={generation,promise};
    void promise.finally(()=>{if(this.activation?.promise===promise)this.activation=undefined;}).catch(()=>{});
    return promise;
  }

  enable(){
    this.enabled=true;
    this.generation++;
    return this.activate();
  }

  unlock(){
    if(!this.enabled)return Promise.resolve(false);
    return this.activate();
  }

  toggle(){
    if(this.enabled){
      this.enabled=false;this.generation++;
      if(this.context&&this.master)this.master.gain.setTargetAtTime(0,this.context.currentTime,.06);
      return Promise.resolve(false);
    }
    return this.enable();
  }

  private async loadEngines(){
    const ctx=this.context!;
    const files=['engine_idle_loop','engine_cruise_loop','engine_rev_loop','turbo_engine_loop',...profileSamples.map(sample=>sample.file)];
    await Promise.all(files.map(async name=>{
      try{const response=await fetch(`${import.meta.env.BASE_URL}audio/${name}.ogg`,{cache:'force-cache'});if(!response.ok)return;this.buffers.set(name,await ctx.decodeAudioData(await response.arrayBuffer()));}
      catch(error){console.warn(`Audio sample unavailable: ${name}`,error);}
    }));
    try{
      const response=await fetch(`${import.meta.env.BASE_URL}audio/supercar_exhaust_rev.mp3`,{cache:'force-cache'});
      if(response.ok)this.exhaustBuffer=await ctx.decodeAudioData(await response.arrayBuffer());
    }catch(error){console.warn('Exhaust sample unavailable',error);}
    const ranges=[['engine_idle_loop',.96],['engine_cruise_loop',.92],['engine_rev_loop',.82],['turbo_engine_loop',.9]] as const;
    for(const [name,rate] of ranges){
      const buffer=this.buffers.get(name);if(!buffer)continue;
      const source=ctx.createBufferSource(),gain=ctx.createGain();source.buffer=buffer;source.loop=true;source.playbackRate.value=rate;gain.gain.value=0;source.connect(gain).connect(this.filter!);source.start();this.layers.push({source,gain,rate,sample:name});
    }
    for(const sample of profileSamples){
      const buffer=this.buffers.get(sample.file);if(!buffer)continue;
      const source=ctx.createBufferSource(),gain=ctx.createGain();source.buffer=buffer;source.loop=true;source.playbackRate.value=sample.rate;gain.gain.value=0;source.connect(gain).connect(this.filter!);source.start();this.layers.push({source,gain,rate:sample.rate,sample:sample.file,profile:sample.profile,role:sample.role});
    }
  }

  update(v:State,active:boolean,car:Car=cars[0]){
    if(!this.context||!this.enabled)return;
    const now=this.context.currentTime,rev=Math.max(0,Math.min(1,(v.rpm-900)/6500));
    const profile=engineProfile(car);
    this.filter!.frequency.setTargetAtTime(550+rev*2400,now,.08);
    const weights=[Math.max(.08,1-rev*2.2),Math.max(0,1-Math.abs(rev-.42)*2.5),Math.max(0,(rev-.35)*1.55),Math.max(0,(rev-.56)*1.4)];
    this.layers.forEach(layer=>{
      const speedPitch=.78+rev*.76;
      const profileMatch=layer.profile===profile;
      const baseScale=layer.profile?(profileMatch?1:0):(profile==='inline4'?1:.16);
      const baseIndex=['engine_idle_loop','engine_cruise_loop','engine_rev_loop','turbo_engine_loop'].indexOf(layer.sample);
      let layerWeight=baseIndex>=0?weights[baseIndex]:1;
      if(profileMatch&&profile==='v8')layerWeight=layer.role==='idle'?Math.max(.08,1-rev*2.1):Math.max(0,Math.min(1,rev*1.7));
      const playback=profile==='electric'&&profileMatch ? .78+Math.min(1,v.speed/90)*.72 : speedPitch;
      layer.source.playbackRate.setTargetAtTime(layer.rate*playback,now,.1);
      layer.gain.gain.setTargetAtTime(active?baseScale*layerWeight*(.22+v.throttle*.36):0,now,.09);
    });
    const exhaustEdge=(this.lastThrottle<.42&&v.throttle>.72&&rev>.32)||(this.lastRev<=.32&&rev>.32&&v.throttle>.72);
    if(active&&profile!=='electric'&&this.exhaustBuffer&&exhaustEdge&&now-this.lastExhaustTime>1.6){
      const source=this.context.createBufferSource(),filter=this.context.createBiquadFilter(),gain=this.context.createGain();
      source.buffer=this.exhaustBuffer;
      source.playbackRate.value=.78+rev*.52;
      filter.type='lowpass';filter.frequency.value=950+rev*2200;filter.Q.value=.72;
      gain.gain.setValueAtTime(.0001,now);gain.gain.exponentialRampToValueAtTime(.2,now+.035);
      gain.gain.exponentialRampToValueAtTime(.0001,now+Math.max(2.5,this.exhaustBuffer.duration/source.playbackRate.value));
      source.connect(filter).connect(gain).connect(this.engineBus!);source.start(now);
      source.onended=()=>{source.disconnect();filter.disconnect();gain.disconnect();};
      this.lastExhaustTime=now;
    }
    this.lastThrottle=v.throttle;
    this.lastRev=rev;
    this.wind!.gain.setTargetAtTime(active?Math.pow(v.speed/90,2)*.25+v.impact*.05:0,now,.14);
  }
}
