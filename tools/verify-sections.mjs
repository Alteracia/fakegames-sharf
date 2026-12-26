import assert from 'node:assert/strict';
import { Vector3 } from 'three';
import Ammo from './physics.mjs';
import { Environment, STEP } from '../environment-model.js';
import { deposit } from '../environment-sections.js';
import { pose, stepChime } from '../environment-wind.js';
import { BranchRig } from '../environment-branches.js';

const v = (x, y, z) => new Vector3(x, y, z);
const sim = new Environment(Ammo, 0);
const { fireSections: fire, cloth, smoke, gate } = sim;
function tick(n = 1) {
  for (let i = 0; i < n; i++) fire.step(STEP);
}
try {
  // The gate's local X axis is aligned with the test wind.
  sim.wind.speed = 12;
  sim.wind.bearing = 90;
  sim.wind.advance(0);
  const mid = gate.sections[10],
    west = gate.sections[9],
    east = gate.sections[11];
  mid.fire = 1;
  tick();
  assert.deepEqual(fire.active, [mid]);
  tick(30);
  assert.ok(east.burning && !west.burning, 'downwind gate panel catches first');
  east.water = 1;
  tick();
  assert.ok(!east.burning && mid.burning && east.remaining < 1);
  gate.rotation.setFromAxisAngle(v(0, 1, 0), Math.PI / 2);
  const old = east.pos.clone();
  fire.updatePositions();
  assert.ok(old.distanceTo(east.pos) > 0.3 && east.wetness > 0.4);

  sim.wind.speed = 0;
  sim.wind.advance(0);
  // Fire and water hit the displaced cloth, not the original flat rectangle.
  cloth.bend.set(0.4, 0, 0.7);
  fire.updatePositions();
  const corner = cloth.sections[0];
  const a = corner.pos.clone(),
    b = corner.pos.clone();
  a.z += 0.24;
  b.z -= 0.24;
  const impact = sim.contact(a, b, null);
  assert.equal(impact?.section, corner);
  deposit(impact.section, 0.01);
  tick(8);
  assert.ok(corner.burning && !cloth.sections.at(-1).burning);
  tick(24);
  assert.equal(corner.remaining, 0);
  assert.ok(cloth.burning && cloth.remaining > 0);
  assert.ok(!sim.contact(a, b, null), 'a hole passes particles');
  for (const s of cloth.sections) if (s.burning || s.heat) s.water = 1;
  tick();
  assert.ok(!cloth.burning && cloth.remaining > 0);
  const dry = cloth.sections.at(-1);
  tick(3500);
  assert.ok(!cloth.burning && dry.remaining && !corner.remaining);
  deposit(dry, 0.03);
  tick(240);
  assert.equal(cloth.remaining, 0, 'dry fabric burns away after a second ignition');
  assert.ok(!sim.physics.bodies.has(cloth));
  sim.shrubs.push(BranchRig.shrub([4, 0, -6, 1, 0], []));
  fire.updatePositions();
  // A strong gust can blow the last embers off a scrap of thin fuel.
  // It must not leave the whole visible sail or a persistent leaf behind.
  sim.wind.speed = 40;
  sim.wind.advance(0);
  const thin = [fire.sail, ...fire.ribbons, sim.shrubs[0].fuel];
  for (const s of thin) deposit(s, 0.01);
  tick();
  assert.ok(thin.every((s) => s.burning && s.intensity > 1));
  tick(30);
  assert.ok(thin.every((s) => !s.remaining && !s.burning));
  sim.wind.speed = 0;
  sim.wind.advance(0);
  sim.updateHanging();
  assert.equal(sim.chime.sail, 0);
  const intact = structuredClone(sim.chime);
  intact.sail = 1;
  for (const chime of [intact, sim.chime]) stepChime(chime, v(10, 0, 0), STEP);
  assert.ok(sim.chime.vx < intact.vx * 0.3, 'a burned sail no longer catches the full wind');

  // Pitch a log over the sea, with only its tip under the waterline.
  const pine = sim.byId.get('Shore pine').owner;
  const log = pine.trunk;
  pine.state = 'uprooted';
  log.center.set(0, 0, 27);
  log.rotation.setFromAxisAngle(v(0, 0, 1), 2.1);
  pose(log);
  sim.physics.release(log, v(0, 0, 0), pine.crown);
  fire.updatePositions();
  const base = log.sections[0],
    tip = log.sections[7];
  base.fire = tip.fire = 1;
  tick();
  assert.ok(base.burning && tip.burning);
  for (let i = 0; i < 12; i++) {
    sim.physics.buoyancy(sim.physics.free[0], { at: () => 0 }, STEP);
    tick();
  }
  assert.ok(base.burning && !base.wetness && !tip.burning && tip.wetness > 0.4);
  // The flash starts at one point and sweeps through the dry crown.
  // Protect one section before contact and douse another during spread.
  const birch = sim.byId.get('Birch').owner;
  const [start, wet, sprayed, ...dryCrown] = birch.crown.sections;
  wet.water = 1;
  deposit(start, 0.01);
  tick();
  assert.ok(start.flash && start.burning && dryCrown.every(s => !s.burning));
  sprayed.water = 1;
  tick(12);
  assert.ok(dryCrown.every(s => s.burning && s.flash), 'the flash covers every dry spray');
  tick(18);
  assert.ok([start, ...dryCrown].every(s => !s.remaining && s.flash), 'flames outlast the foliage');
  assert.ok([wet, sprayed].every(s => s.remaining === 1 && !s.flash), 'wet patches survive');
  assert.ok(birch.trunk.remaining > 0);
  tick(65);
  assert.ok(birch.crown.sections.every(s => !s.flash), 'all visual bursts expire');

  const aspen = sim.byId.get('Aspen').owner.crown;
  deposit(aspen.sections[0], 1);
  tick();
  aspen.sections[0].water = 1;
  tick(20);
  assert.ok(!aspen.burning && aspen.sections.every(s => !s.flash && s.remaining > 0),
    'extinguishing the first spray cancels the flash');

  for (const id of ['Oak', 'Spruce']) {
    const { trunk, crown } = sim.byId.get(id).owner;
    trunk.sections[0].fire = 1;
    tick(1050);
    assert.ok(
      crown.sections.every((s) => !s.remaining),
      id + ' loses all foliage'
    );
    assert.ok(trunk.burning && trunk.remaining > 0);
  }
  sim.setSeason('Autumn');
  const litter = [...sim.grassFire.litter].map((i) => sim.grassFire.cell(i)).find((c) => c.duration < 1);
  assert.ok(litter);
  sim.grassFire.contact(litter.center.x, litter.center.z, 0.03);
  sim.grassFire.step(sim, STEP);
  assert.ok(litter.burning);
  const leaf = { pos: litter.center.clone(), life: 2 };
  fire.leafContact(leaf, STEP);
  assert.ok(leaf.flare);
  const target = sim.grassFire.at(9.25, 8.25);
  leaf.pos.copy(target.center);
  fire.leafContact(leaf, STEP);
  sim.grassFire.step(sim, STEP);
  assert.ok(target.burning, 'a lofted leaf can carry heat to a separate patch');
  for (let i = 0; i < 30 && leaf.life > 0; i++) fire.leafContact(leaf, STEP);
  assert.equal(leaf.life, 0);
  for (let i = 0; i < 45; i++) sim.grassFire.step(sim, STEP);
  assert.equal(litter.remaining, 0);
  assert.equal(sim.grassFire.map[litter.index * 2], 255);

  sim.setSeason('Late summer');
  fire.active.length = 0;
  sim.camp.burning = sim.brazier.burning = false;
  smoke.emit(v(8, 3, 7), 1, 1);
  const puff = smoke.puffs[0];
  for (let i = 0; i < 16; i++) smoke.step(sim, STEP);
  assert.ok(puff.pos.y > 3.2);
  for (const bearing of [90, 270]) {
    sim.wind.bearing = bearing;
    sim.wind.speed = 15;
    sim.wind.advance(0);
    for (let i = 0; i < 32; i++) smoke.step(sim, STEP);
    assert.ok(puff.velocity.x * (bearing === 90 ? 1 : -1) > 1, 'existing smoke turns in a wind shift');
  }
  for (let i = 0; i < 240; i++) smoke.step(sim, STEP);
  assert.equal(smoke.length, 0);
  console.log('Section spread, holes, wetting, crown flashes, foliage, flying leaves, cloth and smoke passed.');
} finally {
  sim.dispose();
}
