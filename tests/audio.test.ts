import assert from 'node:assert/strict';
import {test} from 'node:test';
import {cars} from '../src/shared/physics.js';
import {engineProfile} from '../src/client/audio.js';

test('vehicle sound profile follows its engine family instead of only its paint color',()=>{
  assert.equal(engineProfile(cars.find(car=>car.id==='zen')!),'v6');
  assert.equal(engineProfile(cars.find(car=>car.id==='458')!),'v8');
  assert.equal(engineProfile(cars.find(car=>car.id==='db11')!),'v12');
  assert.equal(engineProfile(cars.find(car=>car.id==='electric-hypercar')!),'electric');
  assert.equal(engineProfile(cars.find(car=>car.id==='1970s-japanese-coupe')!),'inline4');
});
