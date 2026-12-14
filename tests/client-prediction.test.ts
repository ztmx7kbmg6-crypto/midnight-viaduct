import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spawn,type Driver} from '../src/shared/physics.js';
import {tracks} from '../src/shared/tracks.js';
import {predictPeerContacts} from '../src/client/prediction.js';

test('fresh P2P player poses predict a local contact before the next authoritative room snapshot',()=>{
  const track=tracks.get('b')!;
  const local={...spawn(0),s:100,offset:0,speed:40,slip:0,direction:0};
  const remote={...spawn(1),s:103.9,offset:0,speed:20,slip:0,direction:0};
  const players:Driver[]=[
    {id:'local',name:'Local',car:0,slot:0,ack:0,state:local},
    {id:'remote',name:'Remote',car:1,slot:1,ack:0,state:{...remote}},
  ];
  const before=local.s;
  const contact=predictPeerContacts(players,'local',local,new Map([['remote',{state:remote,receivedAt:1000,rttMs:20,tick:60}]]),1010,track);
  assert.equal(contact,true,'fresh P2P overlap is identified as a predicted contact');
  assert.notEqual(local.s,before,'predicted longitudinal separation is applied to the local prediction immediately');
  assert.ok(local.impact>0,'contact feedback is available before the Worker snapshot commits');
  assert.equal(local.direction,0,'a same-lane rear contact must not invent steering yaw');
});

test('stale P2P poses are ignored and do not create phantom local contacts',()=>{
  const track=tracks.get('b')!;
  const local={...spawn(0),s:100,offset:0,speed:40};
  const remote={...spawn(1),s:101,offset:0,speed:20};
  const players:Driver[]=[
    {id:'local',name:'Local',car:0,slot:0,ack:0,state:local},
    {id:'remote',name:'Remote',car:1,slot:1,ack:0,state:{...remote}},
  ];
  const contact=predictPeerContacts(players,'local',local,new Map([['remote',{state:remote,receivedAt:700,rttMs:20,tick:60}]]),1000,track);
  assert.equal(contact,false);
  assert.equal(local.s,100);
  assert.equal(local.impact,0);
  assert.equal(local.direction,0);
});
