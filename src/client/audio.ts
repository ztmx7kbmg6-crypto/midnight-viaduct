import type { State } from '../shared/physics.js';

/** Low-bandwidth sample based drivetrain with a locally synthesized music bed. */
export class DrivingAudio {
  private context?:AudioContext;
  private master?:GainNode;
  private engineBus?:GainNode;
  private musicBus?:GainNode;
  private windBus?:GainNode;
  private layers:Array<{source:AudioBufferSourceNode;gain:GainNode;rate:number}> = [];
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
  enabled=false;

  private async init(){
    if(this.context)return;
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
  }

  async enable(){
    await this.init();
    await this.context!.resume();
    if(!this.loading)this.loading=this.loadEngines();
    await this.loading;
    this.enabled=true;
    this.master!.gain.setTargetAtTime(.72,this.context!.currentTime,.16);
    return true;
  }

  async toggle(){
    if(this.enabled){this.enabled=false;this.master?.gain.setTargetAtTime(0,this.context!.currentTime,.08);return false;}
    await this.enable();return true;
  }

  private async loadEngines(){
    const ctx=this.context!;
    const files=['engine_idle_loop','engine_cruise_loop','engine_rev_loop','turbo_engine_loop'];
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
      const source=ctx.createBufferSource(),gain=ctx.createGain();source.buffer=buffer;source.loop=true;source.playbackRate.value=rate;gain.gain.value=0;source.connect(gain).connect(this.filter!);source.start();this.layers.push({source,gain,rate});
    }
  }

  update(v:State,active:boolean){
    if(!this.context||!this.enabled)return;
    const now=this.context.currentTime,rev=Math.max(0,Math.min(1,(v.rpm-900)/6500));
    this.filter!.frequency.setTargetAtTime(550+rev*2400,now,.08);
    const weights=[Math.max(.08,1-rev*2.2),Math.max(0,1-Math.abs(rev-.42)*2.5),Math.max(0,(rev-.35)*1.55),Math.max(0,(rev-.56)*1.4)];
    this.layers.forEach((layer,i)=>{
      layer.source.playbackRate.setTargetAtTime(layer.rate*(.78+rev*.76),now,.1);
      layer.gain.gain.setTargetAtTime(active?weights[i]*(.22+v.throttle*.36):0,now,.09);
    });
    const exhaustEdge=(this.lastThrottle<.42&&v.throttle>.72&&rev>.32)||(this.lastRev<=.32&&rev>.32&&v.throttle>.72);
    if(active&&this.exhaustBuffer&&exhaustEdge&&now-this.lastExhaustTime>1.6){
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
