/** Exercise the actual character hierarchy without a browser or graphics driver. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { Quaternion, Vector3 } from 'three';
import { Simulation, scenarios, STEP, HEIGHT } from '../simulation.js';
import { Rig } from '../rig.js';

function read(relative) {
  return readFileSync(new URL(relative, import.meta.url));
}
async function loadRig() {
  const glb = read('../../boy-updated/boy character 3d model.glb');
  const end = 20 + glb.readUInt32LE(12);
  const scene = JSON.parse(glb.subarray(20, end));
  // Discard only the materials in the in-memory copy. Node has no image API.
  scene.materials = [{}];
  delete scene.images;
  delete scene.textures;
  scene.buffers[0].uri = 'data:application/octet-stream;base64,' + glb.subarray(end + 8).toString('base64');
  globalThis.ProgressEvent ??= class {};
  const model = await new GLTFLoader().parseAsync(JSON.stringify(scene), '');
  return new Rig(model.scene, JSON.parse(read('../motion/accad.json')));
}
const rig = await loadRig();
const mesh = rig.mesh,
  v = new Vector3(),
  soleVertices = [];
for (let i = 0; i < mesh.geometry.attributes.position.count; i++) {
  if (v.fromBufferAttribute(mesh.geometry.attributes.position, i).y < 0.025) soleVertices.push(i);
}
assert.ok(soleVertices.length > 100, 'Boot samples unavailable');
const limits = { slip: HEIGHT * 0.01, penetration: HEIGHT * 0.005 };
const stats = { slip: 0, penetration: 0, frames: 0 };
function inspect(s) {
  stats.frames++;
  assert.ok(Number.isFinite(s.position.length() + s.speed + s.phase));
  assert.ok(s.steering > 0 && s.steering <= 1);
  for (const foot of rig.feet) {
    if (!foot.planted) continue;
    const z = (foot.pitch > 0 ? 0.093 : -0.031) * HEIGHT;
    const q = foot.ankle.getWorldQuaternion(new Quaternion()).multiply(foot.rest.clone().invert());
    const contact = new Vector3(0, -0.0685 * HEIGHT, z)
      .applyQuaternion(q)
      .add(foot.ankle.getWorldPosition(new Vector3()));
    const expected = foot.anchor
      .clone()
      .add(new Vector3(Math.sin(foot.footYaw) * z, 0, Math.cos(foot.footYaw) * z));
    const slip = contact.distanceTo(expected);
    assert.ok(slip < limits.slip, s.mode + ' anchor error at ' + s.time + ': ' + slip);
    stats.slip = Math.max(stats.slip, slip);
  }
  let y = Infinity;
  for (const i of soleVertices)
    y = Math.min(y, mesh.getVertexPosition(i, v).applyMatrix4(mesh.matrixWorld).y);
  assert.ok(y >= -limits.penetration, s.mode + ' floor penetration at ' + s.time + ': ' + y);
  stats.penetration = Math.max(stats.penetration, -y);
}

function replay(name, fps, measure = false) {
  rig.reset();
  const s = new Simulation(name);
  const events = [];
  let previous = '',
    accumulator = 0;
  let flight = false;
  for (let f = 0; f < scenarios[name].length * fps; f++) {
    accumulator += 1 / fps;
    while (accumulator + 1e-10 >= STEP) {
      accumulator -= STEP;
      s.advance();
      rig.evaluate(s);
      if (measure) inspect(s);
      const event = [s.gait, ...s.support].join('/');
      if (event !== previous) events.push([s.time, event]);
      previous = event;
      if (s.gait === 'Running' && !s.support.some(Boolean)) flight = true;
      if (name === 'calm') {
        assert.equal(s.lean.length(), 0);
        assert.equal(s.recovery, 0);
      }
    }
    rig.interpolate(Math.max(0, accumulator) / STEP);
  }
  if (name === 'calm') assert.ok(flight, 'Missing running flight');
  if (name === 'crosswind') assert.ok(events.some(([, e]) => e.startsWith('Stumbling')));
  return { events, end: s.position.toArray() };
}
for (const [mode, config] of Object.entries(scenarios)) {
  if (!config.length) continue;
  const baseline = replay(mode, 60, true);
  for (const fps of [30, 120]) assert.deepEqual(replay(mode, fps), baseline, mode + ' replay at ' + fps);
  console.log(mode + ' passed at 30, 60 and 120 Hz');
}
function manual(angle, speed, pace, ticks = 360) {
  const s = new Simulation('manual');
  rig.reset();
  s.setWind(speed, angle);
  for (let i = 0; i < ticks; i++) {
    s.advance({ pace, yaw: 0 });
    rig.evaluate(s);
  }
  return s;
}
for (const pace of [1, 2]) {
  const calm = manual(0, 0, pace);
  const head = manual(0, 18, pace);
  const tail = manual(180, 18, pace);
  assert.ok(head.speed < calm.speed && tail.speed > calm.speed);
  assert.ok(head.lean.z > 0 && tail.lean.z < 0);
  const right = manual(90, 16, pace),
    left = manual(270, 16, pace);
  assert.ok(right.velocity.x > 0 && right.lean.x < 0);
  assert.ok(Math.abs(right.velocity.x + left.velocity.x) < 0.001);
  assert.equal(right.yaw, 0);
}
const steady = manual(90, 20, 0, 1200);
assert.ok(steady.lean.x < -0.3 && steady.recovery < 0.01);
steady.setWind(0, 0);
for (let i = 0; i < 360; i++) {
  steady.advance({ pace: 0, yaw: 0 });
  rig.evaluate(steady);
}
assert.ok(steady.support.every(Boolean) && steady.lean.length() < 0.001);
for (const onset of [0, 12, 30, 44]) {
  const s = manual(90, 4, 1, 120 + onset);
  s.gust(90);
  let minSteering = 1,
    maxSteps = 0;
  for (let i = 0; i < 360; i++) {
    if (i === 46) s.gust(-90);
    s.advance({ pace: i < 135 ? 1 : 0, yaw: i > 28 ? -Math.PI / 2 : 0 });
    rig.evaluate(s);
    inspect(s);
    maxSteps = Math.max(maxSteps, s.steps);
    minSteering = Math.min(minSteering, s.steering);
  }
  assert.ok(minSteering < 0.6 && minSteering > 0.2 && maxSteps >= 3);
  assert.ok(s.steering > 0.99 && s.speed < 0.03 && s.support.every(Boolean));
}
const stress = manual(0, 0, 0, 1);
for (let i = 0; i < 1200; i++) {
  stress.setWind(20, 60);
  if (i % 215 === 30) stress.gust();
  stress.advance({ pace: i % 420 < 220 ? 2 : 0, yaw: i % 200 > 100 ? 0 : Math.PI });
  rig.evaluate(stress);
  inspect(stress);
}
console.log('Directional, standing, reversal and steering tests passed.');
console.log(
  stats.frames +
    ' simulated poses checked. Peak contact error ' +
    (stats.slip * 1000).toFixed(3) +
    ' mm, deepest boot penetration ' +
    (stats.penetration * 1000).toFixed(2) +
    ' mm.'
);
