/** Exercise the actual character hierarchy without a browser or graphics driver. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { Quaternion, Vector3 } from 'three';
import { Simulation, scenarios, STEP, HEIGHT } from '../simulation.js';
import { Rig } from '../rig.js';
import { airflow, gustSpeed } from '../forces.js';
import physics from './physics.mjs';

function read(relative) {
  return readFileSync(new URL(relative, import.meta.url));
}
async function loadRig() {
  const glb = read('../boy-updated/boy character 3d model.glb');
  const end = 20 + glb.readUInt32LE(12);
  const scene = JSON.parse(glb.subarray(20, end));
  // Discard only the materials in the in-memory copy. Node has no image API.
  scene.materials = [{}];
  delete scene.images;
  delete scene.textures;
  scene.buffers[0].uri = 'data:application/octet-stream;base64,' + glb.subarray(end + 8).toString('base64');
  globalThis.ProgressEvent ??= class {};
  const model = await new GLTFLoader().parseAsync(JSON.stringify(scene), '');
  return new Rig(model.scene, JSON.parse(read('../motion/accad.json')), physics);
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
// Measure the deformed character itself. A horizontal wrist-to-finger
// vector alone cannot distinguish a flat palm from an edge-on hand.
const point = (bone) => bone.getWorldPosition(new Vector3());
const hands = rig.hands.map(({ side, sign, wrist }) => {
  const bone = (name) => rig.bones[side + 'Hand' + name];
  const palm = [];
  for (let i = 0; i < mesh.geometry.attributes.position.count; i++) {
    const index = mesh.geometry.attributes.skinIndex.getX(i);
    if (mesh.skeleton.bones[index] === wrist) palm.push(i);
  }
  assert.ok(palm.length > 20);
  const normal = () =>
    point(bone('Middle1'))
      .lerp(point(bone('Ring1')), 0.5)
      .sub(point(wrist))
      .cross(point(bone('Index1')).sub(point(bone('Pinky1'))))
      .normalize()
      .multiplyScalar(sign);
  return { bone, palm, normal };
});

function checkPalms(samples) {
  for (const [i, hand] of rig.hands.entries()) {
    if (hand.support < 0.99999) continue;
    const { palm, normal } = hands[i];
    assert.ok(normal().y < -0.98, hand.side + ' hand bearing weight on its edge');
    let floor = Infinity;
    for (const index of palm)
      floor = Math.min(floor, mesh.getVertexPosition(index, v).applyMatrix4(mesh.matrixWorld).y);
    assert.ok(floor >= -0.002 && floor < 0.015, hand.side + ' palm height ' + floor);
    const wrist = point(hand.wrist).setY(0);
    const anchor = samples[i];
    if (anchor.length) assert.ok(anchor[0].distanceTo(wrist) < 0.003, 'Palm slid under load');
    anchor.push(wrist);
  }
}
function inspect(s) {
  stats.frames++;
  assert.ok(Number.isFinite(s.position.length() + s.speed + s.phase));
  assert.ok(s.steering >= 0 && s.steering <= 1);
  if (s.fall) {
    assert.equal(s.steering, 0);
    assert.ok(!s.support.some(Boolean), 'Upright support during a fall');
    assert.ok(s.body.heights.every(Number.isFinite));
    if (stats.frames % 10 === 0) {
      let floor = Infinity;
      for (let i = 0; i < mesh.geometry.attributes.position.count; i++)
        floor = Math.min(floor, mesh.getVertexPosition(i, v).applyMatrix4(mesh.matrixWorld).y);
      assert.ok(floor > -limits.penetration, 'Body penetrated floor at ' + s.time + ': ' + floor);
      // The first impact can be followed by a bounce. Only enforce contact
      // while the solver reports support or the get-up is bearing weight.
      if (s.fall.contacts.length || s.fall.rise) assert.ok(floor < 0.01, 'Body floating on contact');
    }
  }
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
      const event = [s.gait, ...s.support, s.fall?.reflex, s.fall?.firstBrace, s.savedStep?.side].join('/');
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
  if (name === 'reflexes') {
    const early = events.filter(([t]) => t < 7.5).map(([, e]) => e);
    assert.ok(early.some((e) => e.includes('Catch step')));
    assert.ok(
      early.some((e) => /Stumbling.*\/(Left|Right)$/.test(e)),
      'Missed the physical catch'
    );
    assert.ok(!early.some((e) => e.startsWith('Down')), 'Fell despite the catch');
    for (const state of ['Reach', 'Cushion', 'Settling', 'Getting up']) {
      assert.ok(
        events.some(([t, e]) => t > 7.5 && e.includes(state)),
        'Missing ' + state
      );
    }
    assert.ok(!s.fall && s.steering === 1);
  }
  if (name === 'headwind' || name === 'tailwind') {
    for (const state of ['Falling', 'Down', 'Getting up', 'Recovering'])
      assert.ok(
        events.some(([, e]) => e.startsWith(state)),
        'Missing ' + state
      );
  }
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
  // The recorded left/right stride is asymmetric. Check the same pose exactly,
  // then allow 1% variation in drift after six seconds of different foot loading.
  const mirror = new Vector3(16, 0, 0);
  const a = airflow(calm, mirror);
  const b = airflow(calm, mirror.negate());
  assert.ok(Math.abs(a.force.x + b.force.x) < 1e-8);
  assert.ok(Math.abs(right.velocity.x + left.velocity.x) < 0.01 * right.velocity.x);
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
let caught = 0,
  knocked = 0;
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
  if (minSteering === 0) knocked++;
  else {
    assert.ok(minSteering < 0.6 && minSteering > 0.2 && maxSteps >= 3);
    caught++;
  }
  assert.ok(s.steering > 0.99 && s.speed < 0.03 && s.support.every(Boolean));
}
assert.ok(knocked && caught, 'Reversed gusts should depend on foot timing');

const rest = manual(0, 0, 0);
// Equal poses, zero ground speed. F = (rho/2) Cd A |u|².
const wind = new Vector3(0, 0, -10);
assert.equal(airflow(rest, wind).force.length() * 4, airflow(rest, wind.multiplyScalar(2)).force.length());
assert.equal(gustSpeed(0), 26);
assert.equal(gustSpeed(25), 51);
const relaxed = rig.hands.flatMap((h) => h.joints.map((j) => [j, j.quaternion.clone()]));
for (const h of hands) assert.ok(Math.abs(h.normal().x) > 0.9, 'Unnatural resting palm');
const span = (h) => point(h.bone('Index4')).distanceTo(point(h.bone('Pinky4')));
const idleWidth = hands.map(span);
manual(0, 0, 2, 312);
for (const [joint, open] of relaxed) {
  assert.ok(joint.quaternion.angleTo(open) > 0.15, 'Inactive ' + joint.name);
}
function gustTrial(speed, angle, pace, onset, ticks = 110) {
  const s = manual(angle, speed, pace, onset);
  assert.ok(!s.fall, 'Steady wind alone caused a fall');
  const support = s.support.filter(Boolean).length;
  const lift = Math.max(...s.body.feet.map((foot) => foot.lift));
  const start = s.position.clone();
  let low = Infinity;
  s.gust();
  let peak = 0,
    entered = false,
    saved = false,
    impact = false,
    steeringBack = false;
  const reflexes = new Set();
  const palms = [[], []];
  let firstBrace;
  let fall;
  for (let i = 0; i < ticks; i++) {
    s.advance({ pace, yaw: 0 });
    rig.evaluate(s);
    peak = Math.max(peak, s.windSpeed);
    entered ||= !!s.fall;
    if (s.fall) {
      fall = s.fall;
      reflexes.add(fall.reflex);
      if (!firstBrace && fall.firstBrace?.endsWith('Hand')) {
        firstBrace = fall.firstBrace;
        const index = firstBrace.startsWith('Left') ? 0 : 1;
        assert.ok(hands[index].normal().y < -0.75, 'Palm facing away from impact at ' + angle);
      }
      if (fall.rise) checkPalms(palms);
      for (const [j, hand] of rig.hands.entries()) {
        if (hand.support >= 0.99999)
          assert.ok(span(hands[j]) > idleWidth[j] + 0.012, 'Fingers failed to spread');
      }
    }
    if (s.savedStep && !saved) {
      saved = true;
      assert.ok(fall.saved && !fall.firstBrace && !fall.coreTime && fall.impact === null);
      assert.ok(fall.contacts.includes(s.savedStep.side + 'Foot'));
      assert.ok(Number.isFinite(s.savedStep.margin));
    }
    if (rig.ground.doll) {
      const doll = rig.ground.doll;
      assert.equal(doll.parts.length, 16);
      assert.equal(doll.links.length, 15);
      assert.equal(s.steering, 0);
      assert.ok(Number.isFinite(s.fall.rmsSpeed));
      for (const part of doll.parts) {
        assert.ok(Math.abs(part.q.length() - 1) < 1e-6);
      }
    }
    if (s.fall?.landing) landings.add(s.fall.landing);
    if (s.fall) low = Math.min(low, s.body.com.y);
    if (s.gait === 'Down' && !impact) {
      assert.ok(s.position.clone().sub(start).dot(s.fall.direction) > 0, 'No downwind displacement');
      assert.ok(
        s.fall.contacts.some((key) => /Neck|Spine|UpLeg|Hips/.test(key)),
        'Impact without contact'
      );
      impact = true;
    }
    if (impact && !s.fall && s.steering > 0 && s.steering < 1) steeringBack = true;
  }
  assert.ok(Math.abs(peak - (26 + 2 * speed)) < 1e-8);
  if (entered) assert.ok(impact || saved, 'Unresolved fall');
  if (impact) {
    // The head or shoulder can hit first, while the hips are still in flight.
    assert.ok(low < 0.48, 'Body never reached the ground');
  }
  if (ticks >= 420) {
    assert.ok(steeringBack && !s.fall && s.steering === 1);
    assert.ok(
      palms.every((a) => a.length >= 8),
      'Missing two-handed support after ' + fall.landing
    );
  }
  return { down: impact, saved, support, lift, reflexes, fall };
}
const landings = new Set();
const rescue = gustTrial(4, 0, 1, 140, 200);
assert.ok(rescue.saved && !rescue.down && rescue.reflexes.has('Catch step'));
for (const [bearing, action, hand] of [
  [0, 'Chin tuck', /Hand$/],
  [90, 'Left brace', /^LeftHand$/],
  [180, 'Reach', /Hand$/],
  [270, 'Right brace', /^RightHand$/],
]) {
  const { down, fall, reflexes } = gustTrial(16, bearing, 0, 120);
  assert.ok(down && reflexes.has(action) && reflexes.has('Cushion'), action);
  assert.match(fall.firstBrace, hand);
  assert.ok(fall.braceTime < fall.coreTime, 'Hand too late for ' + action);
  if (fall.headContactTime) assert.ok(fall.braceTime < fall.headContactTime);
  assert.ok(reflexes.has('Settling'));
}
console.log('Physical saving step and four directional hand braces passed.');
assert.ok(!gustTrial(0, 0, 0, 150).down);
const early = gustTrial(2, 90, 1, 140),
  late = gustTrial(2, 90, 1, 152);
assert.ok(early.down && !late.down && early.lift > late.lift, 'Swing timing did not change the outcome');
assert.ok(
  gustTrial(6, 0, 0, 180).down && !gustTrial(6, 180, 0, 180).down,
  'Direction did not change outcome'
);
const supports = new Set();
for (const pace of [0, 1, 2]) {
  for (let angle = 0; angle < 360; angle += 30) {
    const outcome = gustTrial(25, angle, pace, 120 + angle / 6, 420);
    assert.ok(outcome.down, 'Maximum gust survived at angle ' + angle + ', pace ' + pace);
    supports.add(outcome.support);
  }
}
assert.deepEqual([...supports].sort(), [0, 1, 2], 'Missing support states');
for (const label of ['Front', 'Back', 'Left side', 'Right side'])
  assert.ok(landings.has(label), 'Missing recovery from ' + label);
console.log('Calm, directional, mid-swing and 36 maximum-wind gust trials passed.');
console.log('Thumb opposition, finger curl and planted palm orientation, height and drift passed.');
for (const at of [0.35, 0.65, 0.89]) {
  const s = manual(210, 25, 0, 90);
  s.gust();
  let repeated = false,
    falls = 0;
  for (let i = 0; i < 710; i++) {
    if (!repeated && s.fall?.rise > at) {
      s.gust();
      repeated = true;
    }
    const previous = s.gait;
    s.advance({ pace: 0, yaw: 0 });
    rig.evaluate(s);
    if (s.gait === 'Falling' && previous !== s.gait) falls++;
    assert.ok(Number.isFinite(s.position.length() + s.body.com.y));
  }
  assert.equal(falls, 2, 'Expected another knockdown while rising at ' + at);
  assert.ok(!s.fall && s.steering === 1 && s.support.every(Boolean));
}
console.log('Repeated gusts during the get-up motion passed.');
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
