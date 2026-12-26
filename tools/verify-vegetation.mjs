import assert from 'node:assert/strict';
import { Group, Vector3 } from 'three';
import Ammo from './physics.mjs';
import { Environment, randomStream, STEP } from '../environment-model.js';
import { BranchRig } from '../environment-branches.js';
import { scrub } from '../environment-undergrowth.js';
import { grassCover } from '../environment-ground.js';
import { section } from '../environment-trees.js';
import { addTree, treeGeometry } from '../environment-vegetation.js';
import { sampleWind, pose, firstContact } from '../environment-wind.js';
import { SEA, bed, sample } from '../environment-coast.js';

const advance = (s, n) => { for (let i = 0; i < n; i++) s.step(); };
const V = (x, y, z) => new Vector3(x, y, z);

// Both the terrain material and the scatter pass sample this field.
for (const z of [-8, -6, -2, 0, 9]) {
  const centre = 1 + .85 * Math.sin(.44 * z);
  const profile = Array.from({ length: 31 }, (_, i) => grassCover(centre + i * .05, z));
  assert.ok(profile.every(v => v >= 0 && v <= 1));
  assert.ok(profile[0] < .25 && profile.at(-1) > .9, 'worn trail with a grassy verge');
  assert.ok(profile.filter(v => v > .25 && v < .75).length >= 3, 'room for interleaved ground details');
}
assert.equal(grassCover(0, 6.25), 0, 'camp clearing');
assert.equal(grassCover(1, 15), 1, 'trails fade before the shore');

function checkStructure(t) {
  const { leader, limbs, height, cut } = t;
  assert.ok(leader[0].r > leader.at(-1).r * 10);
  if (cut) {
    const butt = leader[0], top = t.stumpPath.at(-1);
    assert.ok(Math.abs(butt.r - top.r) < 1e-6);
    assert.ok(butt.p.clone().add(t.trunk.center).distanceTo(top.p.clone().add(t.stump.center)) < 1e-6);
  }
  for (const { spine, root, end } of limbs) {
    const u = (root.p.y + t.trunk.half.y) / (height - cut);
    assert.ok(spine[0].p.distanceTo(section(leader, u).p) < 1e-6, 'limb starts on stem');
    assert.ok(spine[0].r < root.r && spine.at(-1).r < spine[0].r);
    assert.ok(spine.some(({ p }, i) =>
      p.distanceTo(root.p.clone().lerp(end, i / (spine.length - 1))) > 0.001), 'curved limb');
  }
  const segments = t.wood.filter(b => b.id.includes('/trunk-'));
  for (const [i, b] of segments.entries()) {
    const axis = V(0, b.half.y, 0).applyQuaternion(b.orientation);
    assert.ok(b.offset.clone().sub(axis).distanceTo(section(leader, i / segments.length).p) < 1e-6);
    assert.ok(b.offset.clone().add(axis).distanceTo(section(leader, (i + 1) / segments.length).p) < 1e-6);
  }
}

function checkBindings(rig, g, fuelAt) {
  const { plant, uv, position, branch } = g.attributes;
  assert.equal(branch.count, position.count);
  const wood = new Map();
  let twig, leaves = 0;
  for (let i = 0; i < branch.count; i++) {
    const id = branch.getX(i);
    assert.ok(id < rig.joints.length);
    if (!plant.getY(i)) {
      if (fuelAt && !wood.has(id)) {
        const fuel = fuelAt(i), shoot = id >= rig.structuralCount;
        assert.equal(fuel.thin, shoot, 'only secondary wood burns away with the crown');
        if (shoot) assert.ok(fuel.duration < 0.5);
      }
      wood.set(id, i);
      continue;
    }
    if (uv.getY(i) === 0) {
      twig = id;
      leaves++;
      assert.equal(rig.joints[id].order, 4);
      assert.ok(wood.has(id), 'leaf and its supporting twig share a joint');
      if (fuelAt) assert.equal(fuelAt(i), fuelAt(wood.get(id)), 'leaves and their twig burn together');
    }
    assert.equal(id, twig, 'all corners of a leaf move together');
  }
  assert.ok(leaves > 0);
}

function checkJoints(rig) {
  const data = new Float32Array(8 * rig.joints.length);
  rig.writePalette(data);
  assert.ok(data.every(Number.isFinite));
  const moved = new Set();
  for (let i = 1; i < rig.joints.length; i++) {
    const j = rig.joints[i];
    const parentPoint = j.pivot.clone().applyQuaternion(j.parent.rotation).add(j.parent.offset);
    const pivot = rig.transform(i, j.pivot, V());
    const tip = rig.transform(i, j.end, V());
    assert.ok(pivot.distanceTo(parentPoint) < 1e-8, 'no gap at the moving joint');
    assert.ok(Math.abs(tip.distanceTo(pivot) - j.end.distanceTo(j.pivot)) < 1e-8, 'no stretching');
    if (j.angle.length() > 0.001) moved.add(j.order);
  }
  for (const order of [1, 2, 4]) assert.ok(moved.has(order), 'independent motion at level ' + order);
}

const sim = new Environment(Ammo);
try {
  assert.equal(sim.fallenObstacles().length, 0);
  assert.deepEqual(new Set(sim.trees.map(t => t.species)), new Set(['pine','spruce','birch','aspen','oak']));
  assert.equal(new Set(sim.trees.map(t => t.id)).size, sim.trees.length);
  for (const t of sim.trees) {
    checkStructure(t);
    assert.ok(t.trunk.fuel && t.crown.fuel && t.wood.length);
    assert.ok(!sim.physics.bodies.has(t.crown), 'the canopy cannot prop up a fallen tree');
    const group = new Group();
    await addTree(group, t.trunk, []);
    const mesh = group.children[0], g = mesh.geometry;
    checkBindings(t.rig, g, mesh.userData.fuelAt);
    assert.ok(g.attributes.position.array.every(Number.isFinite));
    assert.ok(g.attributes.normal.array.every(Number.isFinite));
    assert.ok(g.drawRange.start > 0 && g.drawRange.start === g.userData.closeStart);
    assert.ok(g.userData.distant < g.index.count - g.drawRange.start);
    // Both levels use the same leaves. Dropping whole sprays would leave
    // large holes when zooming out, especially on the conifers.
    const far = new Set(g.index.array.subarray(0, g.userData.distant));
    for (let i = 0; i < g.attributes.plant.count; i++) {
      if (g.attributes.plant.getY(i) && g.attributes.uv.getY(i) === 0)
        assert.ok(far.has(i), 'missing distant leaf base on ' + t.id);
    }
    assert.equal(g.attributes.plant.count, g.attributes.position.count);
    assert.ok(g.index.array.every(i => i < g.attributes.position.count));
    mesh.material.dispose();
    mesh.customDepthMaterial.dispose();
    g.dispose();
  }
  advance(sim, 35);
  for (const t of sim.trees) {
    checkJoints(t.rig);
    // Keep fine detail on the tree used in the falling test.
    if (t.id !== 'Oak') t.rig.bind([]);
  }
  assert.equal(sim.leaves.length, 0);
  sim.setSeason('Autumn');
  advance(sim, 35);
  assert.ok(sim.leaves.length > 0 && sim.leaves.every(p => !p.owner.owner.conifer));
  const oak = sim.byId.get('Oak').owner;
  assert.ok(oak.sway.length() > 0);
  oak.trunk.fire = 1;
  sim.wind.trigger();
  advance(sim, 360);
  assert.ok(oak.trunk.burning && oak.state === 'uprooted', 'fire follows released timber');
  const shore = sim.byId.get('Shore pine').owner;
  assert.ok(shore.immersed > 0 && shore.trunk.wetness > 0, 'shoreline immersion');
  const probe = oak.wood[0].center;
  const surface = sim.woodSurfaceAt(probe.x, probe.z);
  assert.equal(surface.treeId, 'Oak');
  assert.ok(surface.normal.y > 0 && surface.y > probe.y);
  assert.equal(sim.woodSurfaceAt(probe.x, probe.z, surface.y - 0.001, surface.y - 0.002), null);
  const fork = oak.wood.find(p => p.id.includes('/limb-'));
  assert.ok(sim.woodSurfaceAt(fork.center.x, fork.center.z).treeId === 'Oak');
  assert.equal(sim.woodSurfaceAt(29, -23), null);
  const before = oak.trunk.center.clone(), tick = sim.tick;
  sim.setSeason('First snowfall');
  assert.equal(sim.leaves.length, 0);
  assert.equal(sim.tick, tick);
  assert.ok(oak.trunk.burning && before.equals(oak.trunk.center));
  for (const bearing of [90, 270]) {
    sim.wind.bearing = bearing;
    sim.wind.speed = 25;
    sim.wind.trigger();
    advance(sim, 180);
    const drift = Math.hypot(oak.trunk.center.x - before.x, oak.trunk.center.z - before.z);
    assert.ok(drift < 0.02, 'gust displacement ' + drift + ' m');
    assert.ok(oak.rig.joints.slice(1).every(j => j.angle.length() < 0.001), 'resting branches ignore gusts');
    assert.equal(sim.leaves.length, 0);
  }
  for (const species of ['pine','spruce','birch','aspen','oak'])
    assert.ok(sim.trees.some(t => t.species === species && t.state !== 'standing'), species + ' released');
  for (let j = -20; j <= 20; j += 1.5) for (let i = -20; i <= 20; i += 1.5) {
    const p = V(i, 0.6, j), q = V(i + 0.85, 0.43, j + 0.27);
    assert.ok(sim.local(p).equals(sampleWind(p, sim.wind.velocity, sim.solids)));
    assert.equal(firstContact(p,q,sim.grid.along(p,q))?.hit, firstContact(p,q,sim.solids)?.hit);
  }
} finally {
  sim.dispose();
}

const sea = new Environment(Ammo, 0);
try {
  const tree = sea.byId.get('Oak').owner;
  const b = tree.trunk;
  tree.state = 'uprooted';
  b.center.set(1, SEA + 0.95, 28);
  b.rotation.setFromAxisAngle(V(0,0,1), Math.PI / 2);
  pose(b);
  b.sections[0].fire = 1;
  sea.physics.release(b, V(0,0,0), tree.crown);
  advance(sea, 300);
  assert.ok(!b.burning && b.wetness > 0.7);
  assert.ok(Math.abs(b.center.y - SEA) < 0.12 && tree.motion.length() < 0.05, 'floating in calm water');
  assert.ok(b.center.y - tree.radius > sample(bed, b.center.x, b.center.z));
  const rest = b.center.y;
  sea.wind.speed = 12;
  sea.wind.bearing = 90;
  let bob = 0, pitch = 0;
  for (let j = 0; j < 220; j++) {
    sea.step();
    bob = Math.max(bob, Math.abs(b.center.y - rest));
    pitch = Math.max(pitch, Math.abs(b.axes[1].y));
  }
  assert.ok(bob > 0.01 && pitch > 0.01, 'a moving wave lifts each end independently');
  assert.ok(sea.woodSurfaceAt(b.center.x, b.center.z).velocity.length() > 0);
} finally {
  sea.dispose();
}
const reset = new Environment(Ammo);
assert.equal(reset.fallenObstacles().length, 0);
assert.equal(reset.physics.free.length, 0);
const birch = reset.byId.get('Birch').owner;
const { rig } = birch;
const geometry = treeGeometry(birch);
rig.bind(geometry.userData.shoots);
geometry.dispose();
const bush = scrub(randomStream(561));
const shrubs = [[0, 0, 0, 1, 0], [3, 0, 0, 0.4, Math.PI / 2], [6, 0, 0, 1, Math.PI]]
  .map(site => BranchRig.shrub(site, bush.userData.shoots));
checkBindings(shrubs[0], bush);
const { branch, position, plant } = bush.attributes;
for (let i = 0; i < position.count; i++) {
  if (plant.getX(i) === 0) assert.equal(branch.getX(i), 0, 'cane roots are fixed');
}
bush.dispose();
const field = {
  time: 0, wind: { velocity: V(18, 0, 0) },
  local(p, tree, out) {
    // The third shrub is fully sheltered.
    return !tree && p.x > 4.5 ? out.setScalar(0) : out.copy(this.wind.velocity);
  },
};
function bend(n) {
  for (let i = 0; i < n; i++) {
    field.time += STEP;
    rig.step(field, STEP);
    for (const shrub of shrubs) shrub.step(field, STEP);
  }
}
bend(90);
checkJoints(rig);
function drift(shrub) {
  const sum = V();
  for (const [i, j] of shrub.joints.entries()) {
    if (j.order === 4) sum.add(shrub.transform(i, j.end, V()).sub(j.end));
  }
  return sum.applyQuaternion(shrub.plant.rotation).x;
}
const stride = shrubs[0].joints.length;
const poses = new Float32Array(stride * 8 * shrubs.length);
for (const [i, shrub] of shrubs.entries()) shrub.writePalette(poses, i * stride);
for (const [i, shrub] of shrubs.entries()) {
  const expected = new Float32Array(stride * 8);
  shrub.writePalette(expected);
  assert.deepEqual(poses.subarray(i * stride * 8, (i + 1) * stride * 8), expected);
}
assert.ok(shrubs[2].joints.slice(1).every(j => j.angle.length() === 0), 'shelter stops all wind motion');
for (const shrub of shrubs.slice(0, 2)) {
  checkJoints(shrub);
  assert.ok(drift(shrub) > 0, 'rotated shrubs bend downwind in world space');
}
field.wind.velocity.negate();
bend(90);
assert.ok(shrubs.slice(0, 2).every(s => drift(s) < 0), 'shoots follow wind reversal');
shrubs[0].reset();
assert.ok(shrubs[0].joints.slice(1).every(j => !j.angle.length() && !j.velocity.length()), 'reset clears inertia');
field.wind.velocity.setScalar(0);
bend(1);
for (const r of [rig, shrubs[1]])
  assert.ok(r.joints.some(j => j.order === 4 && j.angle.length() > 0.05), 'shoots keep moving in a lull');
bend(240);
for (const r of [rig, ...shrubs])
  assert.ok(r.joints.slice(1).every(j => j.angle.length() < 0.001), 'springs settle in still air');
reset.dispose();
console.log('Tree and shrub motion, seasons, wind, falling wood, obstacle queries, cooling and flotation passed.');
