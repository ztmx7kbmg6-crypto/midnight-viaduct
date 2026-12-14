import {test} from 'node:test';
import assert from 'node:assert/strict';
import {catchUpTicks,inputAtTime,inputIsFreshAt,mergeInputFrames,type InputFrame} from '../src/shared/input-timeline.js';
import {neutral} from '../src/shared/physics.js';

const frame=(seq:number,at:number,steer:number,gas=1):InputFrame=>({seq,at,input:{...neutral,steer,gas}});

test('delayed server catch-up replays inputs according to server receipt time',()=>{
  const frames=[frame(3,1050,.8),frame(6,1100,-.65),frame(9,1150,0,0)];
  let active:InputFrame={seq:0,at:1000,input:neutral};
  const sampled:number[]=[];
  for(let tick=1;tick<=10;tick++){
    active=inputAtTime(frames,1000+tick*1000/60,active);
    sampled.push(active.input.steer);
  }
  assert.deepEqual(sampled,[0,0,.8,.8,.8,-.65,-.65,-.65,0,0]);
});

test('input ordering uses server arrival time while sequence remains an acknowledgement cursor',()=>{
  const frames=[frame(50,1050,.6),frame(49,1100,-.4),frame(52,1100,.2)];
  const first=inputAtTime(frames,1060,{seq:0,at:1000,input:neutral});
  assert.equal(first.seq,50);
  const second=inputAtTime(frames,1100,first);
  assert.equal(second.seq,52);
  assert.equal(second.input.steer,.2);
});

test('local input observations merge with D1 history without duplicate sequence frames',()=>{
  const old=frame(12,1200,.2),remote=frame(15,1250,.4),latest=frame(12,1200,.8);
  const merged=mergeInputFrames({host:[old,remote]},{host:[latest]});
  assert.deepEqual(merged.host,[latest,remote]);
  assert.equal(inputAtTime(merged.host,1200,frame(9,1100,0)).input.steer,.8,'the locally observed copy wins while preserving timestamp order');
});

test('held controls expire by server time, not by client tick drift',()=>{
  const active=frame(12,1000,.5);
  assert.equal(inputIsFreshAt(active,1399),true);
  assert.equal(inputIsFreshAt(active,1400),false);
  assert.equal(inputAtTime([frame(13,1500,0,0)],1399,active).seq,12);
});

test('server catch-up keeps advancing after a slow online pulse instead of dropping elapsed ticks',()=>{
  assert.equal(catchUpTicks(1000,2000,1000/60),60);
  assert.equal(catchUpTicks(1000,4000,1000/60),180);
  assert.equal(catchUpTicks(1000,51000,1000/60),600);
  assert.equal(catchUpTicks(1000,900,1000/60),0);
});
