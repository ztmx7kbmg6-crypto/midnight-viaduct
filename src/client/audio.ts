import type { State } from '../shared/physics.js';

export class DrivingAudio {
  private context?:AudioContext;
  private main?:GainNode;
  private oscillator?:OscillatorNode;
  private harmonic?:OscillatorNode;
  private engine?:GainNode;
  private wind?:GainNode;
  private filter?:BiquadFilterNode;
  enabled=false;
  async toggle() {
    if (!this.context) {
      this.context=new AudioContext();
      const ctx=this.context;
      const main=this.main=ctx.createGain(); main.gain.value=0; main.connect(ctx.destination);
      const engine=this.engine=ctx.createGain(); engine.gain.value=0;
      const filter=this.filter=ctx.createBiquadFilter(); filter.type='lowpass'; filter.frequency.value=170;
      const o=this.oscillator=ctx.createOscillator(); o.type='sawtooth'; o.frequency.value=45;
      const h=this.harmonic=ctx.createOscillator(); h.type='triangle'; h.frequency.value=64;
      const hGain=ctx.createGain(); hGain.gain.value=.4;
      o.connect(filter); h.connect(hGain).connect(filter); filter.connect(engine).connect(main);
      const data=ctx.createBuffer(1,ctx.sampleRate*2,ctx.sampleRate);
      const samples=data.getChannelData(0);
      let low=0;
      for(let i=0;i<samples.length;i++){low=low*.87+(Math.random()-.5)*.13;samples[i]=low*3;}
      const wind=ctx.createBufferSource();wind.buffer=data;wind.loop=true;
      const band=ctx.createBiquadFilter();band.type='bandpass';band.frequency.value=700;band.Q.value=.55;
      const windGain=this.wind=ctx.createGain();windGain.gain.value=0;
      wind.connect(band).connect(windGain).connect(main);
      o.start();h.start();wind.start();
    }
    await this.context.resume(); this.enabled=!this.enabled;
    this.main!.gain.setTargetAtTime(this.enabled ? .54 : 0,this.context.currentTime,.06);
    return this.enabled;
  }
  update(v:State,active:boolean) {
    if (!this.context || !this.enabled) return;
    const now=this.context.currentTime;
    const freq=v.rpm/31;
    this.oscillator!.frequency.setTargetAtTime(freq,now,.06);
    this.harmonic!.frequency.setTargetAtTime(freq*.505,now,.055);
    this.filter!.frequency.setTargetAtTime(100+v.rpm*.088+(v.boosting?260:0),now,.09);
    this.engine!.gain.setTargetAtTime(active ? .06+v.speed*.0014 : 0,now,.08);
    this.wind!.gain.setTargetAtTime(active ? Math.pow(v.speed/90,2)*.40+(v.boosting?.12:0)+v.impact*.07 : 0,now,.13);
  }
}
