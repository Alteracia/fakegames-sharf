import assert from 'node:assert/strict';
import { Vector3 } from 'three';
import Ammo from './physics.mjs';
import { Environment, STEP, thermal, exchange } from '../environment-model.js';
import {
  obstacle,
  pose,
  firstContact,
  Wind,
  sampleWind,
  windVector,
  gustEnvelope,
  gustSpeed,
  segmentHitsSphere,
  stepChime,
} from '../environment-wind.js';

const wall = { x: 0, z: 0, y: 0, width: 10, depth: 0.2, height: 2, angle: 0 };
const wind = windVector(0, 12);
const sample = (x, y, z, obstacles = [wall], flow = wind) =>
  sampleWind(new Vector3(x, y, z), flow, obstacles).length();
assert.equal(sample(0, 1, -1), 0, 'wall shelters its downwind side');
assert.equal(sample(0, 1, -2.55), 0, 'two-metre wall shelters about 2.5 m from its face');
assert.equal(sample(0, 1, -3.1), 12, 'wind resumes farther downstream');
assert.equal(sample(0, 2.1, -1), 12, 'wind flows above the wall');
assert.equal(sample(0, 1, 1), 12, 'upwind side is exposed');
assert.equal(sample(6, 1, -1), 12, 'wind passes around finite wall ends');
assert.equal(sample(0, 1, -1, [{ ...wall, height: 0.4 }]), 12, 'small obstacle is ignored');
assert.equal(sample(0, 1, -1, [{ ...wall, enabled: false }]), 12, 'removed obstacle no longer shelters');
assert.equal(sample(0, 0.5, -1, [{ ...wall, height: 1 }]), 0, 'low wall shelters lower sample');
assert.equal(sample(0, 1.5, -1, [{ ...wall, height: 1 }]), 12, 'low wall leaves upper sample exposed');
assert.equal(sample(0, 1, -1, [{ ...wall, x: 8 }]), 12, 'moving obstacle moves the shelter');
assert.equal(sample(0, 1, 1, [wall], windVector(180, 12)), 0, 'shelter follows reversed wind');
assert.equal(
  sample(1, 1, 0, [{ ...wall, width: 4, angle: Math.PI / 2 }], windVector(90, 12)),
  0,
  'rotated obstacle follows moving gate'
);
assert.equal(gustEnvelope(0), 0);
assert.equal(gustEnvelope(1.65), 0);
assert.ok(gustEnvelope(0.4) > 0.99);
assert.equal(gustSpeed(12), 38);
assert.ok(
  segmentHitsSphere(new Vector3(0, 0, 0), new Vector3(5, 0, 0), new Vector3(2, 0, 0), 0.2),
  'fast particle hits target'
);
assert.ok(
  !segmentHitsSphere(new Vector3(0, 0, 0), new Vector3(5, 0, 0), new Vector3(2, 1, 0), 0.2),
  'particle misses distant target'
);
const chime = {
  x: 0,
  z: 0,
  vx: 0,
  vz: 0,
  tubes: Array.from({ length: 5 }, () => ({ x: 0, z: 0, vx: 0, vz: 0, lastStrike: -5 })),
};
let strikes = [];
for (let i = 0; i < 600; i++) strikes.push(...stepChime(chime, windVector(0, 25), 1 / 60, i / 60));
assert.ok(strikes.length > 0, 'wind moves the clapper into the tubes');
assert.ok(
  strikes.every((s) => s.impact > 0),
  'contacts transfer motion'
);

const v = (x = 0, y = 0, z = 0) => new Vector3(x, y, z);
const at = (x, y, z) => sampleWind(v(x, y, z), wind, [wall]);
assert.ok(at(-4.9, 1, 0.2).x < 0 && at(4.9, 1, 0.2).x > 0, 'flow splits around opposite edges');
assert.ok(at(0, 1.9, 0.2).y > 0, 'flow rises at top');
assert.equal(at(0, 1, -2.6).length(), 0);
assert.equal(at(0, 1, -3.1).length(), 12);
assert.equal(at(0, 1, 1).y, 0);
const vector = new Wind();
vector.trigger();
vector.advance(0.18);
vector.bearing = 90;
vector.advance(0.05);
assert.ok(vector.velocity.distanceTo(v(12, 0, -38)) < 1e-8, 'gust bearing is fixed');
vector.advance(1.7);
assert.ok(vector.velocity.distanceTo(v(12, 0, 0)) < 1e-8);

const panel = obstacle(v(0, 1, 0), v(2.4, 2, 0.14));
const fuel = obstacle(v(0, 0.5, -2), v(0.9, 1, 0.9));
const shot = () => firstContact(v(0.4, 0.6, 3), v(0.4, 0.6, -4), [fuel, panel]);
assert.equal(shot().hit, panel, 'fast particle stops before a hidden target');
panel.center.x = 2;
panel.previous.copy(panel.center);
assert.equal(shot().hit, fuel, 'open path to fuel');
panel.previous.x = -2;
assert.equal(firstContact(v(0, 1, 0), v(0, 1, 0), [panel]).hit, panel, 'moving box sweeps over drop');
panel.center.x = 0;
panel.rotation.setFromAxisAngle(v(1, 0, 0), Math.PI / 5);
pose(panel);
assert.equal(sampleWind(v(0, 1, -1), wind, [panel]).length(), 0, 'leaning panel provides shelter');
panel.rotation.setFromAxisAngle(v(1, 0, 0), Math.PI / 2);
panel.center.y = 0.07;
pose(panel);
assert.equal(
  sampleWind(v(0, 0.5, -1), wind, [panel]).length(),
  12,
  'flat panel does not shelter a raised point'
);

const wet = thermal(true);
wet.wetness = 1;
wet.fire = 1;
exchange(wet, STEP);
assert.ok(!wet.burning, 'wet fuel resists ignition');
for (let i = 0; i < 180; i++) {
  wet.fire = 0.02;
  exchange(wet, STEP);
}
assert.ok(wet.burning && wet.wetness < 0.08, 'sustained heat dries then ignites');
wet.water = 1;
assert.equal(exchange(wet, STEP), 'extinguished');
console.log('Shelter, edge deflection, moving contacts, heat and gust direction passed.');

function exercise(hz) {
  const sim = new Environment(Ammo, 12, 90);
  const trace = [],
    notes = new Set();
  try {
    let accumulator = 0;
    for (let frame = 0; frame < 24 * hz; frame++) {
      accumulator += 60;
      while (accumulator >= hz) {
        accumulator -= hz;
        switch (sim.tick) {
          case 360:
            assert.ok(
              sim.crates.every((s) => s.burning),
              'flames spread between the crates'
            );
            sim.wind.bearing = 0;
            break;
          case 600:
            assert.ok(
              sim.crates.every((s) => s.wetness > 0.4 && !s.burning),
              'spray extinguishes both crates'
            );
            assert.ok(sim.gate.theta > 0.25, 'moderate wind opens the gate');
            sim.wind.bearing = 90;
            break;
          case 960:
            assert.ok(
              sim.crates.every((s) => s.burning),
              'both crates can dry and burn again'
            );
            sim.wind.bearing = 180;
            break;
          case 1140:
            assert.ok(
              sim.gate.theta === 0 && !sim.gate.detached,
              'reversing wind shuts the gate against its stop'
            );
            sim.wind.bearing = 0;
            break;
          case 1200:
            sim.wind.trigger();
            break;
        }
        for (const e of sim.step()) {
          if (e.type === 'strike') notes.add(e.index);
          trace.push([e.tick, e.id, e.type, e.index]);
        }
        if (sim.tick % 60 === 0) {
          trace.push([
            sim.tick,
            ...sim.gate.center.toArray(),
            ...sim.trees.map((t) => t.trunk.center.y),
            sim.particles.length,
          ]);
        }
      }
    }
    assert.ok(notes.size >= 2, 'multiple real clapper contacts');
    assert.ok(sim.gate.detached && sim.gate.center.distanceTo(v(3.875, 1, 2.4)) > 1.5);
    assert.deepEqual(
      sim.trees.map((t) => t.state),
      ['snapped', 'uprooted']
    );
    assert.ok(
      sim.trees.every((t) => t.crown.center.y > 0.7 && t.crown.center.y < 2.6),
      'fallen crowns supported by ground'
    );
    assert.ok(sim.particles.length < 650);
    return trace;
  } finally {
    sim.dispose();
  }
}
const baseline = exercise(60);
for (const hz of [30, 120]) assert.deepEqual(exercise(hz), baseline, 'same events at ' + hz + ' fps');
const fresh = new Environment(Ammo);
assert.equal(fresh.physics.free.length, 0);
assert.ok(fresh.crates.every((t) => !t.wetness && !t.burning && !t.heat));
assert.equal(fresh.particles.length, 0);
assert.equal(fresh.chime.tubes[0].lastStrike, -5);
fresh.wind.speed = 0;
const highWall = fresh.byId.get('High wall');
const leafStart = v(-1.6, 1, 0.6);
fresh.particle('leaf', leafStart.clone(), v(0, 0, -8), 3);
fresh.particle('water', leafStart.clone(), v(0, 0, -8), 3);
fresh.particle('fire', leafStart.clone(), v(0, 0, -8), 3);
fresh.step();
assert.ok(highWall.wetness > 0 && !highWall.burning);
const fallen = fresh.particles.find((p) => p.type === 'leaf');
assert.ok(fallen.falling && fallen.pos.z > 0.54, 'leaf stops at the near surface');
fresh.step();
assert.ok(fallen.pos.y < leafStart.y && fallen.pos.z > 0.54, 'leaf falls on the near side');
for (let i = 0; i < 180; i++) {
  assert.ok(!fresh.step().some((e) => e.type === 'strike'), 'calm does not generate notes');
}
fresh.dispose();
console.log(
  'Fire spread, wetting, re-ignition, chimes, hinge motion, breakage and fresh resets passed at 30, 60 and 120 Hz.'
);
