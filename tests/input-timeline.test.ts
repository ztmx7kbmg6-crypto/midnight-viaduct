import {test} from 'node:test';
import assert from 'node:assert/strict';
import {alignInputSequence,catchUpTicks,inputAtSequence,inputIsFresh,type InputFrame} from '../src/shared/input-timeline.js';
import {neutral} from '../src/shared/physics.js';

const frame=(seq:number,steer:number,gas=1):InputFrame=>({seq,at:seq*1000/60,input:{...neutral,steer,gas}});

test('delayed simulation consumes the input that belonged to each physics tick',()=>{
  const frames=[frame(3,.8),frame(6,-.65),frame(9,0,0)];
  let active:InputFrame={seq:0,at:0,input:neutral};
  const sampled:number[]=[];
  for(let tick=1;tick<=10;tick++){
    active=inputAtSequence(frames,tick,active);
    sampled.push(active.input.steer);
  }
  assert.deepEqual(sampled,[0,0,.8,.8,.8,-.65,-.65,-.65,0,0]);
});

test('input timeline holds between samples and neutralizes after a prolonged gap',()=>{
  const frames=[frame(3,.5)];
  const active=inputAtSequence(frames,8,{seq:0,at:0,input:neutral});
  assert.equal(active.input.steer,.5);
  assert.equal(inputIsFresh(active,16),true);
  assert.equal(inputIsFresh(active,17),false);
  assert.equal(inputAtSequence(frames,2,{seq:0,at:0,input:neutral}).seq,0);
});

test('race entry aligns client input ticks to authoritative time plus measured round-trip delay',()=>{
  assert.equal(alignInputSequence(0,12,500,0),42);
  assert.equal(alignInputSequence(90,12,500,0),90);
  assert.equal(alignInputSequence(0,12,500,48),48);
  assert.equal(alignInputSequence(0,12,-10,0),12);
});

test('server catch-up keeps advancing after a slow online pulse instead of dropping elapsed ticks',()=>{
  assert.equal(catchUpTicks(1000,2000,1000/60),60);
  assert.equal(catchUpTicks(1000,4000,1000/60),180);
  assert.equal(catchUpTicks(1000,51000,1000/60),600);
  assert.equal(catchUpTicks(1000,900,1000/60),0);
});
