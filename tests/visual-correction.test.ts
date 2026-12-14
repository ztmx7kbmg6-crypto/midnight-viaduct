import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from '../src/shared/physics.js';
import {VisualCorrection} from '../src/shared/visual-correction.js';

test('small authoritative pose corrections ease smoothly and wrap yaw by the short angle',()=>{
  const correction=new VisualCorrection();
  const previous={...spawn(),s:100,offset:1,yaw:Math.PI-.1,direction:Math.PI-.08};
  const authoritative={...previous,s:99,offset:.5,yaw:-Math.PI+.1,direction:-Math.PI+.12};
  correction.reconcile(previous,authoritative,1000);
  const atStart=correction.apply(authoritative,1000);
  assert.ok(Math.abs(atStart.s-previous.s)<1e-9);
  assert.ok(Math.abs(atStart.offset-previous.offset)<1e-9);
  const angularError=(a:number,b:number)=>Math.abs(((a-b+Math.PI)%(Math.PI*2)+Math.PI*2)%(Math.PI*2)-Math.PI);
  assert.ok(angularError(atStart.yaw,previous.yaw)<1e-9);
  assert.ok(angularError(atStart.direction,previous.direction)<1e-9);
  const halfway=correction.apply(authoritative,1083);
  assert.ok(halfway.s>authoritative.s&&halfway.s<previous.s);
  assert.ok(halfway.offset>authoritative.offset&&halfway.offset<previous.offset);
  const settled=correction.apply(authoritative,1800);
  assert.ok(Math.abs(settled.s-authoritative.s)<.01);
});

test('a new room correction preserves the currently displayed pose and large impacts snap to authority',()=>{
  const correction=new VisualCorrection();
  const predicted={...spawn(),s:100,offset:1};
  correction.reconcile(predicted,{...predicted,s:99.5,offset:.8},1000);
  const movedPrediction={...predicted,s:101,offset:1.2};
  const before=correction.apply(movedPrediction,1060);
  const nextAuthoritative={...predicted,s:100.4,offset:1.1};
  correction.reconcile(movedPrediction,nextAuthoritative,1060);
  const after=correction.apply(nextAuthoritative,1060);
  assert.ok(Math.abs(after.s-before.s)<1e-9);
  assert.ok(Math.abs(after.offset-before.offset)<1e-9);
  correction.reconcile({...predicted,s:130},{...predicted,s:100},1200);
  assert.equal(correction.apply({...predicted,s:100},1200).s,100,'large position corrections must not smooth through a collision');
});
