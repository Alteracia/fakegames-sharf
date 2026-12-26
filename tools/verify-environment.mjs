import assert from 'node:assert/strict';
import { Vector3 } from 'three';
import Ammo from './physics.mjs';
import { Environment, STEP, thermal, exchange, randomStream } from '../environment-model.js';
import { SEA, bed, beach, sample as atBed } from '../environment-coast.js';
import { SHEET_COLUMNS, MAX_SPRAY, MAX_SPLASHES, Surf } from '../environment-surf.js';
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
              sim.crates.every(b => b.sections.some(s => s.wetness >= .08 && !s.burning && s.remaining < 1)
                && b.sections.some(s => s.burning && s.wetness < .08)),
              'spray extinguishes the wet side of both crates while dry sections keep burning'
            );
            assert.ok(sim.gate.theta > 0.25, 'moderate wind opens the gate');
            sim.wind.bearing = 90;
            break;
          case 960:
            assert.ok(
              sim.crates.every(b => b.sections.every(s => s.burning)),
              'the extinguished sections of both crates can dry and burn again'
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
        for (const hit of sim.surf.impacts) {
          trace.push([sim.tick, 'surf', hit.x, hit.y, hit.z, hit.object]);
          assert.ok(Math.abs(sim.surf.waves.at(hit.x, hit.z) - hit.y) < 1e-5, 'contact at wave height');
          if (!hit.object)
            assert.ok(Math.abs(atBed(bed, hit.x, hit.z) - hit.y) < 1e-5, 'contact at bank or rock face');
        }
        if (sim.tick % 60 === 0) {
          trace.push([
            sim.tick,
            ...sim.gate.center.toArray(),
            ...sim.trees.map((t) => t.trunk.center.y),
            sim.particles.length,
            sim.surf.waves.at(-6, 20.7),
            sim.surf.drops.length,
            sim.surf.drops.filter((d) => d.fromLip).map((d) => d.pos.toArray()),
            sim.surf.splashes.map((s) => [s.x, s.z, s.age, s.seed, s.drift.x, s.drift.z]),
            sim.brazier.wetness,
            ...sim.posts.map((p) => p.wetness),
          ]);
        }
      }
    }
    assert.ok(notes.size >= 2, 'multiple real clapper contacts');
    assert.ok(sim.gate.detached && sim.gate.center.distanceTo(v(3.875, 1, 2.4)) > 1.5);
    assert.equal(sim.byId.get('Old tree').owner.state, 'snapped');
    assert.equal(sim.byId.get('Oak').owner.state, 'uprooted');
    for (const id of ['Old tree', 'Oak']) {
      const tree = sim.byId.get(id).owner;
      const clearance = Math.min(...tree.wood.map(p => p.center.y - p.height * 0.5 -
        atBed(bed, p.center.x, p.center.z)));
      assert.ok(Math.abs(clearance) < 0.045, id + ' is supported by solid wood');
    }
    assert.ok(sim.particles.length < 650);
    return trace;
  } finally {
    sim.dispose();
  }
}
const baseline = exercise(60);
for (const hz of [30, 120]) assert.deepEqual(exercise(hz), baseline, 'same events at ' + hz + ' fps');

function sail(hz) {
  const sim = new Environment(Ammo);
  const trace = [];
  try {
    assert.equal(sim.boat, undefined);
    const b = sim.launchBoat();
    assert.equal(sim.launchBoat(), b);
    const start = b.center.clone();
    let accumulator = 0, drift, recovery;
    for (let frame = 0; frame < 9 * hz; frame++) {
      accumulator += 60;
      while (accumulator >= hz) {
        accumulator -= hz;
        if (sim.tick === 120) {
          assert.equal(sim.physics.free.length, 0);
          assert.ok(b.center.z < start.z - 1 && b.speed > 1, 'sails without loose debris');
          assert.ok(sim.surf.offshoreFoam.size > 0, 'leaves a wake');
          sim.wind.bearing = 90;
        }
        if (sim.tick === 150) assert.ok(b.forward.x > 0.1 && b.forward.z < -0.5, 'turn has inertia');
        if (sim.tick === 255) {
          assert.ok(b.forward.x > 0.94 && !b.capsized, 'ordinary turn completes downwind');
          sim.wind.bearing = 180;
          sim.wind.trigger();
        }
        if (sim.tick === 330) {
          assert.ok(b.capsized && b.up.y < 0.3, 'crosswind knocks the sail into the water');
          drift = b.center.clone();
        }
        if (sim.tick === 405) {
          assert.ok(b.capsized && b.center.distanceTo(drift) > 0.05, 'remains afloat and drifts');
          recovery = b.center.clone();
          assert.ok(b.recover());
          assert.ok(!b.recover(), 'recovery cannot start twice');
        }
        sim.step();
        if (sim.tick % 15 === 0)
          trace.push([sim.tick, ...b.center.toArray(), ...b.rotation.toArray(), b.capsized, b.grounded]);
      }
    }
    assert.ok(!b.capsized && !b.recovery && b.up.y > 0.9);
    assert.ok(b.center.distanceTo(recovery) < 0.8, 'rights in place in open water');
    assert.ok(Math.abs(b.center.y - SEA) < 0.55);
    return trace;
  } finally {
    sim.dispose();
  }
}
const sailing = sail(60);
for (const hz of [30, 120]) assert.deepEqual(sail(hz), sailing, 'same sailing motion at ' + hz + ' fps');
console.log('Wind steering, capsize, drift and manual recovery passed at 30, 60 and 120 Hz.');

for (const bearing of [90, 270]) {
  const sim = new Environment(Ammo);
  try {
    const b = sim.launchBoat();
    const outer = bearing === 90;
    for (let i = 0; i < 510; i++) {
      if (i === 120) sim.wind.bearing = bearing;
      sim.step();
    }
    const x = b.center.x;
    assert.ok(b.grounded && b.speed < 0.6 && !b.capsized, 'stops at bank ' + bearing);
    assert.ok(outer ? x > 31 && x < 35 : x > 19 && x < 24);
    const clear = b.clearWater(b.center, true);
    assert.ok(clear && (outer ? clear.x < x : clear.x > x), 'finds nearby deeper water');
    sim.wind.bearing = (bearing + 180) % 360;
    sim.wind.trigger();
    for (let i = 0; i < 125; i++) sim.step();
    assert.ok(!b.grounded && !b.capsized && (outer ? x - b.center.x : b.center.x - x) > 1,
      'an offshore gust frees the boat at bank ' + bearing);
  } finally {
    sim.dispose();
  }
}
console.log('Grounding, recovery clearance and offshore gusts passed on both banks.');
const fresh = new Environment(Ammo);
assert.ok(fresh.brazier.burning && fresh.posts.every((p) => !p.wetness));
assert.ok(!fresh.surf.drops.length && !fresh.surf.splashes.length && !fresh.surf.foam.some(Boolean));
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
const fallen = fresh.leaves.find((p) => p.type === 'leaf');
assert.ok(fallen.falling && fallen.pos.z > 0.54, 'leaf stops at the near surface');
fresh.step();
assert.ok(fallen.pos.y < leafStart.y && fallen.pos.z > 0.54, 'leaf falls on the near side');
for (let i = 0; i < 180; i++) {
  assert.ok(!fresh.step().some((e) => e.type === 'strike'), 'calm does not generate notes');
}
fresh.dispose();

function coast(speed, bearing, steps, check) {
  const sim = new Environment(Ammo, speed, bearing);
  try {
    for (let i = 0; i < steps; i++) {
      sim.step();
      assert.ok(sim.surf.drops.length <= MAX_SPRAY);
      assert.equal(sim.surf.lipDrops, sim.surf.drops.filter((d) => d.fromLip).length);
      assert.ok(sim.surf.splashes.length <= MAX_SPLASHES);
      for (const s of sim.surf.splashes) {
        assert.ok(s.age < s.duration && s.seed >= 0 && s.seed < 1);
        if (s.age === 0)
          assert.ok(sim.surf.impacts.some((h) => h.x === s.x && h.y === s.y && h.z === s.z),
            'illustration begins at a true surface contact');
      }
      check(sim);
    }
  } finally {
    sim.dispose();
  }
}
for (const bearing of [0, 42, 90, 180, 270]) {
  let exposed = 0,
    sheltered = 0,
    banks = 0,
    rocks = 0,
    objects = 0,
    windward = 0,
    lee = 0;
  coast(12, bearing, 220, (sim) => {
    for (const p of sim.surf.impacts) {
      if (p.object) objects++;
      if (p.rough < 0.15) banks++;
      if (p.rough > 0.65) rocks++;
      if (p.x * sim.wind.velocity.x + p.z * sim.wind.velocity.z < 0) exposed++;
      else sheltered++;
    }
    assert.ok(sim.brazier.burning, 'ordinary surf leaves fire lit');
    windward += Math.abs(sim.surf.waves.at(-6, 20.7) - SEA);
    lee += Math.abs(sim.surf.waves.at(-6, 18.75) - SEA);
  });
  assert.ok(banks && rocks && exposed > sheltered * 2, 'breakers follow the wind at ' + bearing);
  if (bearing === 0) {
    assert.ok(objects, 'a crest reaches the wooden posts');
    assert.ok(windward > lee * 2, 'rock shelters water behind it');
  }
}
let stranded = [];
coast(12, 0, 180, (sim) => {
  const { waves, foam, wet } = sim.surf;
  if (sim.tick === 48) {
    assert.ok(sim.surf.splashes.some((s) => s.age > 0.1 && s.drift.z < 0),
      'splash develops and leans downwind');
    let curling = false, plunging = false;
    waves.crests((a, b) => {
      for (const [x, z, y, roll, fall] of [a, b]) {
        assert.ok(Math.abs(waves.at(x, z) - y) < 1e-5, 'lip starts on the moving surface');
        if (roll < 0.4) continue;
        assert.ok(z > 0 && y > SEA, 'only exposed crests curl');
        if (fall < 0.2) curling = true;
        if (fall > 0.8) plunging = true;
      }
    });
    assert.ok(curling && plunging, 'curl builds offshore and spills in shallow water');
    for (let i = 0; i < bed.length; i++) {
      if (bed[i] === beach[i] && foam[i] > 0.6 && wet[i] > bed[i] && waves.height[i] < bed[i] - 0.08)
        stranded.push(i);
    }
    assert.ok(stranded.length, 'receding surf exposes foamy sand');
  }
  if (sim.tick > 48 && sim.tick <= 84) {
    stranded = stranded.filter((i) => waves.height[i] < bed[i] && foam[i] > 0.32);
    assert.ok(stranded.length, 'foam persists on continuously exposed sand');
  }
  if (sim.tick === 60) sim.wind.trigger();
  if (sim.tick === 180) {
    assert.ok(!sim.brazier.burning && sim.brazier.wetness > 0, 'well-timed spray extinguishes brazier');
    assert.ok(
      sim.posts.every((p) => p.wetness > 0),
      'posts catch spray'
    );
    assert.ok(
      sim.surf.foam.some((v) => v > 0.5),
      'foam survives the initial impact'
    );
  }
});
coast(12, 0, 380, (sim) => {
  const w = sim.surf.waves;
  if (sim.tick === 5) sim.wind.bearing = 180;
  if (sim.tick === 6) assert.ok(w.direction.z < -0.9 && w.breeze.z > 11, 'wind changes before the swell');
  if (sim.tick === 245) {
    assert.ok(w.direction.z > 0.9, 'swells have reversed after four seconds');
    sim.wind.trigger();
  }
  if (sim.tick === 380) assert.ok(sim.brazier.burning, 'offshore gust misses the brazier');
});
coast(0, 0, 480, (sim) => {
  if (sim.tick === 10) {
    assert.ok(sim.surf.drops.length === 0 && sim.surf.impacts.length === 0);
    sim.wind.trigger();
  }
  if (sim.tick === 80) {
    assert.ok(sim.surf.waves.strength > 0.08, 'a gust from calm builds waves');
    assert.ok(
      sim.posts.some((p) => p.wetness > 0),
      'water reaches the posts'
    );
  }
  if (sim.tick === 480) {
    assert.ok(sim.surf.waves.strength < 0.005 && sim.surf.drops.length === 0, 'surf settles after calm');
    assert.equal(sim.surf.splashes.length, 0, 'no splash volumes left after calm');
    sim.surf.waves.crests(() => assert.fail('calm water should have no rolling lips'));
    assert.ok(sim.surf.foam.every((f) => f < 0.25), 'residual foam dissipates');
    assert.ok(
      sim.posts.every((p) => p.wetness === 0),
      'the posts dry after the last splash'
    );
  }
});
// Apply identical incoming waves to a beach and a steep rock.
function launchSpeed(rough) {
  const surf = new Surf(windVector(0, 12), randomStream(42));
  surf.burst(0, SEA, 20, 0, -1, rough, 0.65, 0.3);
  assert.equal(surf.splashes.length, rough ? 1 : 0, 'only a hard impact launches a sheet');
  return Math.max(...surf.drops.map((drop) => drop.vel.y));
}
assert.ok(launchSpeed(1) > 2 * launchSpeed(0), 'steep rock throws a higher plume than sand');

// Isolate a single impact over level water. No incoming wash or nearby
// rocks can contribute foam, so the residue must come from returning spray.
function checkSplash() {
  const surf = new Surf(windVector(0, 12), randomStream(42));
  surf.waves.height.fill(SEA);
  surf.burst(0, SEA, 27, 0, -1, 1, 0.8, 0.3);
  const { edge } = surf.splashes[0];
  assert.equal(edge.length, SHEET_COLUMNS);
  assert.ok(edge[0].start > edge[(SHEET_COLUMNS - 1) / 2].start, 'impact spreads towards the sides');
  assert.ok(new Set(edge.map((p) => Math.round(p.split * 100))).size > 5, 'rim tears at different times');
  const still = new Vector3();
  for (let frame = 0; frame < 100; frame++) {
    const count = surf.drops.length;
    surf.advanceSheets(still, STEP);
    for (const drop of surf.drops.slice(count)) {
      assert.ok(drop.fromLip && edge.some((p) => p.tip.equals(drop.pos)), 'bead detaches at the curled lip');
      assert.ok(drop.vel.length() < 12 && drop.vel.length() > 0);
    }
    if (frame === 23) {
      assert.ok(edge.some((p) => p.tip.z > p.root.z + 0.2 && p.tip.y > SEA), 'lip rolls out over its base');
      for (let i = 1; i < edge.length; i++)
        assert.ok(edge[i].tip.distanceTo(edge[i - 1].tip) < 0.32, 'neighbouring sections stay connected');
    }
  }
  assert.ok(edge.every((p) => p.t === 1 && p.tip.y <= SEA + 0.001), 'the sheet returns to the sea');
  assert.ok(surf.lipDrops && !surf.splashes.length);
  for (const fine of [true, false]) assert.ok(surf.drops.some((d) => d.fromLip && d.fine === fine));
  const foam = atBed(surf.foam, 0, 27.2);
  assert.ok(foam > 0.5, 'falling water deposits foam');
  surf.waves.previous.set(surf.waves.height);
  surf.shore({ wind: { velocity: still }, time: 2 }, STEP);
  const fading = atBed(surf.foam, 0, 27.2);
  assert.ok(fading > 0.45 && fading < foam, 'detached foam persists and fades');
}
checkSplash();
// Two adjacent contacts on the same exposed rock from the Breakers camera.
const rockSurf = new Surf(windVector(0, 12), randomStream(42));
rockSurf.burst(-9.04, SEA, 21.84, 0.41, -0.91, 1, 0.7, 0.3);
rockSurf.burst(-8.6, SEA, 21.8, -0.83, -0.55, 1, 0.7, 0.3);
assert.equal(rockSurf.splashes.length, 1, 'nearby contacts share one wrapping sheet');
const waterline = rockSurf.splashes[0].edge;
assert.ok(waterline.some((p) => p.dx > 0.75) && waterline.some((p) => p.dx < -0.75),
  'the waterline turns around both sides of the rock');
function movingBreakwater() {
  const panel = Object.assign(obstacle(v(0, SEA, 27), v(2, 1.6, 0.4)), { id: 'Panel', water: 0 });
  const sea = new Surf(windVector(0, 12), randomStream(123));
  const incident = new Wind(12, 0);
  const scene = {
    solids: [panel],
    wind: incident,
    time: 0,
    local(p, ignore, out) {
      return out.copy(this.wind.velocity);
    },
  };
  let left = false,
    right = false;
  for (let tick = 1; tick <= 280; tick++) {
    if (tick === 140) {
      panel.previous.copy(panel.center);
      panel.center.x = 4;
      panel.rotation.setFromAxisAngle(v(0, 1, 0), Math.PI / 8);
      pose(panel);
    }
    scene.time = tick * STEP;
    sea.advance(scene, STEP);
    panel.previous.copy(panel.center);
    panel.prevInverse.copy(panel.inverse);
    for (const p of sea.impacts)
      if (p.object === 'Panel') {
        const local = v(p.x, p.y, p.z).sub(panel.center).applyQuaternion(panel.inverse);
        assert.ok(Math.abs(local.z - panel.half.z) < 1e-5, 'splash follows the rotated incident face');
        if (tick < 140) left = true;
        else right = true;
      }
  }
  assert.ok(left && right && panel.water > 0, 'both panel poses catch swells');
}
movingBreakwater();

coast(25, 0, 240, (sim) => {
  if (sim.tick % 45 === 1) sim.wind.trigger();
  if (sim.tick === 200) {
    const drops = sim.surf.drops.filter((d) => d.age > 0.24);
    assert.ok(drops.length > 0 && drops.every((d) => d.vel.z < 0), 'airborne spray travels downwind');
    assert.ok(
      sim.surf.waves.height.every((h) => Math.abs(h - SEA) < 0.8),
      'storm height stays bounded'
    );
  }
});
console.log('Shore impacts, rock shelter, swell inertia, coastal fire and offshore spray passed.');
console.log(
  'Fire spread, wetting, re-ignition, chimes, hinge motion, breakage and fresh resets passed at 30, 60 and 120 Hz.'
);
