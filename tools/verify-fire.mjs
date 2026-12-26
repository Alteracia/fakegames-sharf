import assert from 'node:assert/strict';
import { Vector3 } from 'three';
import Ammo from './physics.mjs';
import { Environment, STEP, thermal, exchange } from '../environment-model.js';
import { GrassFire } from '../environment-fire.js';
import { sampleWind } from '../environment-wind.js';

// Compare two samples of the same freshly ignited material.
const dry = thermal(true), calm = thermal(true);
dry.fire = calm.fire = 1;
assert.equal(exchange(dry, STEP, 26), 'ignited');
exchange(calm, STEP);
assert.ok(dry.intensity > calm.intensity && dry.remaining < calm.remaining);
const damp = { ...dry, wetness: 0.32 };
exchange(damp, STEP, 26);
assert.ok(!damp.burning && damp.remaining === dry.remaining);
exchange(damp, STEP);
assert.ok(!damp.burning && damp.heat < 0.8, 'no spontaneous relight after blowout');

const wind = new Vector3(0,0,-26);
const wall = { x: 0, z: 0, y: 0, width: 10, depth: 0.2, height: 2, angle: 0 };
const sheltered = { ...dry, remaining: 0.07 }, exposed = { ...sheltered };
exchange(sheltered, STEP, sampleWind(new Vector3(0,1,-1), wind, [wall]).length());
exchange(exposed, STEP, sampleWind(new Vector3(0,1,1), wind, [wall]).length());
assert.ok(sheltered.burning && !exposed.burning, 'shelter protects a weak flame');
const once = thermal(true, true, 0.2);
for (let i = 0; i < 30; i++) exchange(once, STEP);
assert.equal(once.remaining, 0);
once.fire = 2;
exchange(once, STEP);
assert.ok(!once.burning && !once.intensity, 'spent timber rejects a new ignition');

const sim = new Environment(Ammo, 0, 0);
try {
  const oak = sim.byId.get('Oak'), grass = sim.grassFire;
  const advance = n => { for (let i = 0; i < n; i++) sim.step(); };
  const x = 9.25, z = 8.25;
  assert.equal(grass.at(0,6.25), null, 'no fuel on bare sand');
  for (const season of ['Late summer','First snowfall']) {
    sim.setSeason(season);
    grass.contact(x,z,2);
    advance(2);
    assert.ok(!grass.burning.size && !grass.at(x,z).heat);
  }
  sim.setSeason('Autumn');
  advance(90);
  assert.equal(grass.burning.size, 0, 'contained fires do not light the soil in still air');
  grass.contact(x,z,1);
  advance(1);
  const patch = grass.at(x,z);
  assert.ok(patch.burning);
  const saved = patch.remaining;
  // Real fountain contacts, including drops that miss all solid objects.
  for (let i = 0; i < 5; i++)
    sim.particle('water', new Vector3(x,.025,z), new Vector3(0,-3,0), 1);
  advance(1);
  assert.ok(!patch.burning && patch.wetness > 0.4 && patch.remaining === saved);
  grass.contact(x,z,1);
  advance(1);
  assert.ok(!patch.burning, 'wet grass resists a new spark');

  oak.fire = 1;
  sim.wind.trigger();
  advance(12);
  assert.ok(oak.burning && oak.intensity > 1 && oak.owner.state === 'standing');
  assert.ok(sim.sparks.length && sim.sparks.some(p => p.vel.z < -2), 'gust carries sparks');
  advance(105);
  assert.ok(grass.burning.size > 0, 'burning timber ignites dry grass');
  assert.ok(sim.camp.remaining === 1 && sim.brazier.remaining === 1);
  const first = [...grass.burning][0];
  const mark = grass.map[first.index*2];
  assert.ok(mark > 0);
  sim.setSeason('First snowfall');
  assert.ok(!grass.burning.size && !first.burning && !first.heat && oak.burning);
  assert.equal(grass.map[first.index*2+1], 0, 'no grass glow while paused in snow');
  sim.setSeason('Autumn');
  assert.equal(grass.map[first.index*2], mark, 'a season change preserves charring');

  // Run patch exchange in isolation from flying particles and the fountain.
  const field = new GrassFire();
  field.setAutumn(true);
  sim.wind.speed = 12;
  sim.wind.advance(0);
  field.contact(x,z,1);
  for (let i = 0; i < 35; i++) field.step(sim, STEP);
  assert.ok(field.at(x,z-.5).burning && !field.at(x,z+.5).burning, 'spread favours the downwind edge');
  for (let i = 0; i < 350; i++) field.step(sim, STEP);
  const spent = field.at(x,z);
  assert.equal(spent.remaining, 0);
  field.setAutumn(false);
  field.setAutumn(true);
  field.contact(x,z,3);
  field.step(sim, STEP);
  assert.ok(!spent.burning && field.map[spent.index*2] === 255);
  assert.equal(new GrassFire().at(x,z).remaining, 1, 'reset restores fresh fuel');

  sim.wind.speed = 0;
  sim.wind.advance(0);
  sim.setSeason('Late summer');
  // Deplete only the sections reached by this fire. The rest of the oak
  // is still dry wood, even after the gust blows out the dying flame.
  for (const s of oak.sections) if (s.burning) s.remaining = .06;
  advance(3);
  assert.ok(oak.burning, 'weak flame survives in calm air');
  sim.wind.trigger();
  advance(12);
  assert.ok(!oak.burning && !oak.intensity, 'the same gust now extinguishes the oak');
  oak.fire += 1;
  advance(1);
  assert.ok(!oak.sections[0].remaining && !oak.sections[0].burning, 'spent section cannot be relit');
  assert.ok(oak.remaining>0, 'unburned sections survive the gust');
} finally {
  sim.dispose();
}

function autumnRun(fps) {
  const scene = new Environment(Ammo, 0, 0);
  try {
    const trunk = scene.byId.get('Oak'), field = scene.grassFire;
    if (fps === 120) scene.smoke.step = () => {}; // Visual density must never affect fire.
    scene.setSeason('Autumn');
    field.contact(trunk.center.x, trunk.center.z, 1);
    let accumulator = 0, airborne = false;
    for (let frame = 0; frame < 5 * fps; frame++) {
      accumulator += 60;
      while (accumulator >= fps) {
        if (scene.tick === 120) {
          assert.ok(trunk.burning, 'dry grass can light the tree above it');
          scene.wind.speed = 12;
        }
        scene.step();
        airborne ||= scene.particles.some(p => p.fromGrass);
        accumulator -= fps;
      }
    }
    assert.ok(airborne, 'wind lifts embers from burning grass');
    scene.setSeason('Late summer');
    assert.ok(!scene.particles.some(p => p.fromGrass) && !field.burning.size);
    return { char: field.map, fuel: trunk.sections.map(s=>s.remaining), wet: scene.crates[0].wetness };
  } finally {
    scene.dispose();
  }
}
const baseline = autumnRun(60);
for (const fps of [30, 120]) assert.deepEqual(autumnRun(fps), baseline);
console.log('Wind, fuel, shelter, embers, water, autumn spread, seasonal exclusion and char passed.');
