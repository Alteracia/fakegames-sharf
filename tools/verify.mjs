/** Exercise the actual character hierarchy without a browser or graphics driver. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { Quaternion, Vector3 } from 'three';
import { STEP, HEIGHT } from '../simulation.js';
import { Simulation, scenarios } from './scenarios.mjs';
import { Rig } from '../rig.js';
import { withTerrain } from '../motion.js';
import { below, surfaceAt, up } from '../terrain.js';
import { airflow, gustSpeed } from '../forces.js';
import physics from './physics.mjs';
import { WindCharacter } from '../index.js';

function read(relative) {
  return readFileSync(new URL(relative, import.meta.url));
}
async function loadRig(testAPI = false) {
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
  if (testAPI) return new WindCharacter({
    model: model.scene, physics, spawn: [-5, -7],
    motion: JSON.parse(read('../motion/accad.json')),
    terrainMotion: JSON.parse(read('../motion/terrain.json')),
  });
  return new Rig(
    model.scene,
    withTerrain(JSON.parse(read('../motion/accad.json')), JSON.parse(read('../motion/terrain.json'))),
    physics
  );
}
const actor = await loadRig(true);
const intent = { pace: 1, yaw: 0 };
for (let i = 0; i < 90; i++) {
  actor.step({ intent, wind: { speed: 4, angle: 90 }, gust: i === 89 });
  actor.interpolate(0.5);
}
assert.ok(actor.state.position.z > -6.5 && actor.state.wind.x > 3.9);
assert.ok(actor.step({ intent }).wind.x > 4);
assert.throws(() => actor.step({ intent: { pace: 3 } }), RangeError);
actor.dispose();
console.log('Public wind and movement controls passed.');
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
const boots = rig.feet.map((f) =>
  soleVertices.filter((i) => Math.sign(mesh.geometry.attributes.position.getX(i)) === f.sign)
);
const tread = { gap: 0, drift: 0 };

// Check each deformed outsole independently. A correct ankle transform can
// hide a moving heel, and the lower foot can mask a floating upper one.
function checkTread(s, previous, between = false) {
  for (const [i, foot] of rig.feet.entries()) {
    if (between && (!foot.currentPlant || foot.previousPlant?.patch !== foot.patch)) continue;
    const old = previous[i];
    if (!foot.planted || s.fall) {
      previous[i] = null;
      continue;
    }
    let gap = Infinity;
    const sole = boots[i].map((k) => {
      const p = mesh.getVertexPosition(k, new Vector3()).applyMatrix4(mesh.matrixWorld);
      gap = Math.min(gap, p.y - below(p, 0.23).y);
      return p;
    });
    tread.gap = Math.max(tread.gap, Math.abs(gap));
    assert.ok(gap > -0.001 && gap < 0.001, s.mode + ' separate sole height at ' + s.time + ': ' + gap);
    if (foot.pitch !== 0 || (between && foot.previousPlant.orientation.angleTo(foot.orientation) > 1e-6)) {
      previous[i] = null;
      continue;
    }
    if (old && old.patch === foot.patch) {
      for (let k = 0; k < sole.length; k++)
        tread.drift = Math.max(tread.drift, old.sole[k].distanceTo(sole[k]));
      assert.ok(tread.drift < 0.001, s.mode + ' moving tread at ' + s.time + ': ' + tread.drift);
    } else previous[i] = { patch: foot.patch, sole };
  }
}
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
    const n = hand.surface?.normal ?? up;
    assert.ok(normal().dot(n) < -0.98, hand.side + ' hand bearing weight on its edge');
    let floor = Infinity;
    for (const index of palm) {
      mesh.getVertexPosition(index, v).applyMatrix4(mesh.matrixWorld);
      floor = Math.min(floor, v.y - (hand.surface ? below(v).y : 0));
    }
    assert.ok(floor >= -0.002 && floor < 0.015, hand.side + ' palm height ' + floor);
    const wrist = point(hand.wrist).projectOnPlane(n);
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
      for (let i = 0; i < mesh.geometry.attributes.position.count; i++) {
        mesh.getVertexPosition(i, v).applyMatrix4(mesh.matrixWorld);
        floor = Math.min(floor, v.y - (s.terrain ? below(v, 0.19).y : 0));
      }
      assert.ok(floor > -limits.penetration, 'Body penetrated floor at ' + s.time + ': ' + floor);
      // The first impact can be followed by a bounce. Only enforce contact
      // while the solver reports support or the get-up is bearing weight.
      if (s.fall.rise || (s.terrain ? rig.ground.doll?.supports.size : s.fall.contacts.length))
        assert.ok(floor < 0.01, 'Body floating on contact');
    }
  }
  for (const foot of rig.feet) {
    if (!foot.planted) continue;
    const z = (foot.pitch > 0 ? 0.093 : -0.031) * HEIGHT;
    const q = foot.ankle.getWorldQuaternion(new Quaternion()).multiply(foot.rest.clone().invert());
    const contact = new Vector3(0, -0.0685 * HEIGHT, z)
      .applyQuaternion(q)
      .add(foot.ankle.getWorldPosition(new Vector3()));
    const roll = new Vector3(Math.sin(foot.footYaw) * z, 0, Math.cos(foot.footYaw) * z);
    if (s.terrain) {
      assert.ok(foot.patch?.points.length >= 3, 'A boot was supported in empty space');
      roll.applyQuaternion(new Quaternion().setFromUnitVectors(up, foot.patch.normal));
    }
    const expected = foot.anchor.clone().add(roll);
    // The terrain solve seats the rounded tread along the patch normal.
    // Check drift in the tangent plane and measure height on the actual mesh.
    const delta = contact.sub(expected);
    const slip = (s.terrain ? delta.projectOnPlane(foot.patch.normal) : delta).length();
    if (s.terrain) assert.ok(slip < 0.001, s.mode + ' sliding pivot at ' + s.time + ': ' + slip);
    assert.ok(slip < limits.slip, s.mode + ' anchor error at ' + s.time + ': ' + slip);
    stats.slip = Math.max(stats.slip, slip);
  }
  let y = Infinity;
  for (const i of soleVertices) {
    mesh.getVertexPosition(i, v).applyMatrix4(mesh.matrixWorld);
    y = Math.min(y, v.y - (s.terrain ? below(v, 0.23).y : 0));
  }
  assert.ok(y >= -limits.penetration, s.mode + ' floor penetration at ' + s.time + ': ' + y);
  stats.penetration = Math.max(stats.penetration, -y);
}

function replay(name, fps, measure = false) {
  rig.reset();
  const s = new Simulation(name);
  const events = [];
  const surfaces = new Set(),
    clips = new Set(),
    palms = [[], []];
  let priorFeet;
  const planted = [],
    loaded = new Set();
  let lateral;
  let low = Infinity,
    high = -Infinity,
    stopped = false;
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
      if (s.terrain) {
        if (measure) {
          if (['log', 'steps', 'meadow'].includes(name)) {
            rig.interpolate(0.5);
            checkTread(s, planted, true);
            rig.interpolate(1);
          }
          checkTread(s, planted);
        }
        if (name === 'log' && s.position.z > 0.8 && s.position.z < 4.7) {
          const x = s.body.com.x - s.position.x;
          if (lateral != null) assert.ok(Math.abs(x - lateral) < 0.009, 'Abrupt weight transfer on log');
          lateral = x;
          for (const f of rig.feet) if (f.planted && f.load > 0.9 && x * f.sign > 0.019) loaded.add(f.sign);
        }
        const ankles = rig.feet.map((f) => point(f.ankle));
        if (priorFeet && !s.fall) {
          for (const [i, p] of ankles.entries())
            assert.ok(p.distanceTo(priorFeet[i]) < 0.2, name + ' abrupt boot jump at ' + s.time);
        }
        priorFeet = s.fall ? null : ankles;
        if (s.terrainClip) clips.add(s.terrainClip);
        for (const foot of rig.feet) if (foot.planted) surfaces.add(foot.patch.id);
        if (measure && s.fall?.rise) checkPalms(palms);
        low = Math.min(low, s.position.y);
        high = Math.max(high, s.position.y);
        if (s.braking > 0.95 && s.speed < 0.08 && s.position.z < 3 && s.position.z > 2.25 && !s.fall)
          stopped = true;
      }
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
  if (s.terrain) {
    const fell = events.some(([, e]) => e.startsWith('Down'));
    assert.equal(fell, ['logwind', 'edge'].includes(name), name + ' wrong fall outcome');
    assert.ok(!s.fall && s.steering === 1, name + ' never recovered');
    if (fell && measure)
      assert.ok(
        palms.every((h) => h.length >= 3),
        name + ' missing planted palms'
      );
    if (name === 'log' || name === 'logwind') assert.ok(surfaces.has('log') && clips.has('beam'));
    if (name === 'log') {
      assert.ok(s.position.z > 5.7 && Math.abs(s.position.x) < 0.12);
      assert.equal(loaded.size, 2, 'Expected load to alternate across the log');
    }
    if (name === 'logwind') assert.ok(low < -0.45 && Math.abs(s.position.x) > 0.21);
    if (name === 'edge') assert.ok(stopped && high - low > 1 && s.position.z > 3);
    if (name === 'meadow') assert.ok(high - low > 0.7 && clips.has('rough'));
    if (name === 'steps') {
      assert.ok(['stoneA', 'stoneB', 'shelf'].every((id) => surfaces.has(id)));
      assert.ok(clips.has('stepL') && clips.has('stepR'));
    }
  }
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

// Control the starting pose, then use ordinary player commands. This also
// exercises terrain retained after changing from a scenario to manual play.
function atRest(course, x, z, ticks = 90) {
  rig.reset();
  const s = new Simulation('manual', course);
  s.position.set(x, surfaceAt(x, z).y, z);
  s.floor = s.position.y;
  for (let i = 0; i < ticks; i++) {
    s.advance({ pace: 0, yaw: 0 });
    rig.evaluate(s);
    assert.ok(!s.fall);
  }
  return s;
}
assert.equal(surfaceAt(0, 2.7).id, 'log');
assert.equal(surfaceAt(0, 2.7, -0.4).id, 'meadow');
assert.equal(surfaceAt(0, 2.7, -0.4, -0.5), null);
const broad = atRest('steps', -5, 13);
const drag = airflow(broad, new Vector3(12, 0, 0));
const raised = atRest('edge', 7.4, 1);
const higher = airflow(raised, new Vector3(12, 0, 0));
assert.ok(drag.force.distanceTo(higher.force) < 1e-6 && Math.abs(drag.height - higher.height) < 1e-6);
function crossGust(s) {
  s.gust(90);
  let down = false,
    stumbled = false,
    peak = 0;
  for (let i = 0; i < 480; i++) {
    s.advance({ pace: 0, yaw: 0 });
    rig.evaluate(s);
    peak = Math.max(peak, s.windSpeed);
    down ||= s.gait === 'Down';
    stumbled ||= s.gait === 'Stumbling';
  }
  assert.equal(peak, 26);
  assert.ok(!s.fall && s.steering > 0.999);
  return { down, stumbled };
}
assert.deepEqual(crossGust(atRest('steps', -5, 13)), { down: false, stumbled: true });
assert.ok(crossGust(atRest('log', 0, 2.66)).down);
const overrun = atRest('edge', 7.4, 2.88);
overrun.velocity.z = 3.45;
overrun.speed = overrun.velocity.length();
let landed = false;
for (let i = 0; i < 520; i++) {
  overrun.advance({ pace: i < 14 ? 2 : 0, yaw: 0 });
  rig.evaluate(overrun);
  landed ||= overrun.gait === 'Down' && overrun.position.y < 0.05;
}
assert.ok(landed && !overrun.fall && !overrun.windSpeed, 'A late stop should carry momentum over the edge');
console.log('Layered surfaces, elevation-independent drag, matched crosswind and calm overrun passed.');

const crossing = new Simulation('log');
rig.reset();
for (let i = 0; i < 300; i++) {
  crossing.advance();
  rig.evaluate(crossing);
}
const crossingPosition = crossing.position.clone();
crossing.mode = 'manual';
for (let i = 0; i < 90; i++) {
  crossing.advance({ pace: 1, yaw: 0.19 });
  rig.evaluate(crossing);
  if (i === 0) assert.ok(crossing.position.distanceTo(crossingPosition) < 0.02);
  assert.ok(!crossing.fall && Math.abs(crossing.position.x) < 0.12);
}
assert.ok(crossing.position.z > crossingPosition.z + 0.65);

const interrupted = new Simulation('logwind');
rig.reset();
let interruptions = 0;
// Allow for a second tumble, a full prone rise and the 0.6 s return of
// steering. Finish only after the second recovery actually completes.
for (let i = 0; i < 16 * 60; i++) {
  if (!interruptions && interrupted.fall?.rise > 0.48) {
    interrupted.setWind(15, 100);
    interrupted.gust();
    interruptions++;
  }
  if (interruptions && interrupted.time > 10.9) interrupted.setWind(0, 100);
  const state = interrupted.gait;
  interrupted.advance();
  rig.evaluate(interrupted);
  if (interruptions && interrupted.gait === 'Falling' && state === 'Getting up') interruptions++;
  if (interruptions === 2 && !interrupted.fall && interrupted.steering === 1) break;
}
assert.equal(interruptions, 2);
assert.ok(!interrupted.fall && interrupted.steering === 1);
console.log('Mid-log manual steering and interrupted hillside recovery passed.');

// Follow the banks lengthwise on both sides of the crossing. Include a
// route close enough for a boot to catch on the side of the trunk.
for (const [x, z, sign] of [
  [0.32, -0.4, 1],
  [-0.5, 1.8, -1],
  [0.75, 3.8, 1],
  [-0.75, 5.9, -1],
]) {
  const s = atRest('log', x, z, 25);
  const planted = [];
  let low = s.position.y,
    high = low;
  for (let i = 0; i < 330 && (s.position.z - z) * sign < 2.1; i++) {
    s.advance({ pace: 1, yaw: sign === 1 ? 0 : Math.PI });
    rig.evaluate(s);
    assert.ok(!s.fall, 'Fell on a walkable bank');
    checkTread(s, planted);
    low = Math.min(low, s.position.y);
    high = Math.max(high, s.position.y);
  }
  assert.ok(high - low > 0.77 && (s.position.z - z) * sign >= 2.1, 'Stuck on the bank');
}
console.log('Uphill and downhill bank crossings passed.');

// A fresh gust can start another fall. In calm conditions there must
// be exactly one uninterrupted get-up, even if a limb is trapped.
function terrainRecovery(angle, course = 'meadow', x = -5, z = -3, obstacle = false) {
  const s = atRest(course, x, z, 20);
  s.knockDown(new Vector3(Math.sin(angle), 0, Math.cos(angle)), 2.3);
  const started = s.time;
  let prior,
    dy = 0,
    peak = 0,
    locked = 0,
    assisted = false,
    offset;
  const palms = [[], []],
    anchors = [];
  for (let i = 0; i < 320; i++) {
    s.advance();
    rig.evaluate(s);
    if (course === 'log' && rig.ground.doll && s.fall.impact !== null) {
      const current = point(rig.bones.Hips).y - rig.ground.doll.byName.get('Hips').joint.y;
      if (offset !== undefined)
        assert.ok(Math.abs(current - offset) < 0.008, 'Log contact jerked the pelvis');
      offset = current;
    }
    if (!prior) {
      if (!s.fall?.landing) continue;
      assert.ok(s.time - started <= 2.45, 'Waited too long after falling');
      assisted = s.fall.assisted;
      if (obstacle) assert.ok(assisted, 'Expected obstacle recovery');
      if (obstacle === 'underLog') {
        const head = point(rig.bones.Head);
        assert.ok(Math.abs(head.x) < 0.2 && head.y < -0.35, 'Expected head beneath the log');
      }
      assert.ok(
        rig.feet.every((f) => f.patch?.points.length >= 7),
        'Unsupported stance'
      );
    }
    assert.ok(!rig.ground.doll, 'Restarted ragdoll during recovery');
    const hip = point(rig.bones.Hips);
    const knees = rig.feet.map((f) => point(f.knee));
    const hands = rig.hands.map((h) => point(h.wrist));
    if (prior) {
      const step = hip.y - prior.hip.y;
      peak = Math.max(peak, Math.abs(step));
      assert.ok(Math.abs(step - dy) < 0.011, 'Sudden change of hip velocity during recovery');
      dy = step;
      for (let j = 0; j < knees.length; j++)
        assert.ok(knees[j].distanceTo(prior.knees[j]) < 0.065, 'Knee flipped during recovery');
      for (let j = 0; j < hands.length; j++)
        assert.ok(hands[j].distanceTo(prior.hands[j]) < 0.09, 'Wrist jumped during recovery');
    }
    prior = { hip, knees, hands };
    // At an obstruction the head, hands and knees may temporarily clip.
    // The final boot contacts still meet the same standard as open ground.
    if (!assisted) {
      const floor = rig.ground.floor(false, true);
      assert.ok(floor >= -0.008 && floor <= 0.01, 'Lost ground support at ' + s.time + ': ' + floor);
      checkPalms(palms);
    }
    for (const [j, foot] of rig.feet.entries()) {
      if (!foot.currentPlant) continue;
      anchors[j] ??= point(foot.ankle);
      locked = Math.max(locked, anchors[j].distanceTo(point(foot.ankle)));
      let y = Infinity;
      for (const k of boots[j]) {
        mesh.getVertexPosition(k, v).applyMatrix4(mesh.matrixWorld);
        y = Math.min(y, v.y - below(v, 0.23).y);
      }
      assert.ok(Math.abs(y) < 0.001, 'Boot lost contact in the crouch: ' + y);
    }
    if (!s.fall) break;
  }
  assert.ok(!s.fall && anchors[0] && anchors[1] && (assisted || palms.every((p) => p.length > 6)));
  assert.ok(s.time - started < 5.2, 'Recovery took too long');
  for (let i = 0; i < 45; i++) {
    s.advance();
    rig.evaluate(s);
    assert.ok(!s.fall, 'Fell again after getting up');
  }
  assert.equal(s.steering, 1);
  assert.ok(peak < 0.018 && locked < 0.001, 'Recovery pop or foot slip');
  return peak;
}
const peakRise = Math.max(
  ...[0, -1.57, 0.785].map((a) => terrainRecovery(a)),
  terrainRecovery(1.57, 'steps', -5, 8),
  // Trapped between stones, rolling off a bevel, wedged below the cliff
  // and draped over its lip.
  terrainRecovery(3.14, 'steps', -5, 8, true),
  terrainRecovery(-1.57, 'steps', -5, 8, true),
  terrainRecovery(0, 'edge', 7.4, 1.8, true),
  terrainRecovery(0, 'edge', 7.4, 1.75, true),
  terrainRecovery(-1.57, 'log', 0.65, 2.7, true),
  terrainRecovery(-1.571, 'log', 1.26, 2.1, 'underLog')
);
console.log(
  'Hillside, stone, ledge and log recoveries passed. Peak vertical hip travel ' +
    (peakRise * 1000).toFixed(2) +
    ' mm per tick.'
);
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
  'Planted terrain soles: maximum gap ' +
    (tread.gap * 1000).toFixed(3) +
    ' mm, flat tread drift ' +
    (tread.drift * 1000).toFixed(3) +
    ' mm.'
);
console.log(
  stats.frames +
    ' simulated poses checked. Peak contact error ' +
    (stats.slip * 1000).toFixed(3) +
    ' mm, deepest boot penetration ' +
    (stats.penetration * 1000).toFixed(2) +
    ' mm.'
);
