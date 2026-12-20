import { Vector3, Quaternion, Matrix4, Euler, MathUtils } from 'three';
import { HEIGHT, dir } from './simulation.js';
import { anatomy, Ragdoll } from './ragdoll.js';
import { surfaceAt, below, up } from './terrain.js';

const { smoothstep, lerp } = MathUtils;
const rot = (x, y = 0, z = 0) => new Quaternion().setFromEuler(new Euler(x, y, z, 'YXZ'));
const pos = (joint) => joint.getWorldPosition(new Vector3());
const orientation = (joint) => joint.getWorldQuaternion(new Quaternion());
const Y = new Vector3(0, 1, 0),
  Z = new Vector3(0, 0, 1);

const bearings = Array.from({ length: 16 }, (_, i) => dir((i * Math.PI) / 8));

// The get-up is one continuous transfer to a stance chosen at landing.
// Score the end position only. The arms and head are allowed to pass
// through obstacles along the way.
function stances(origin, forward, distance) {
  const preferred = origin.clone().addScaledVector(forward, distance);
  const candidates = [];
  function add(p) {
    const hit = surfaceAt(p.x, p.z);
    if (hit.normal.y < 0.68 || hit.id === 'cliff') return;
    if (hit.id === 'log' && origin.y < -0.15) return;
    const cost = p.distanceTo(preferred) + 1.4 * Math.abs(hit.y - origin.y) + 0.55 * (1 - hit.normal.y);
    // Leave room for the shoulders next to the log or a wall.
    const crowded = bearings.some((d) => surfaceAt(p.x + d.x * 0.34, p.z + d.z * 0.34).y > hit.y + 0.29);
    candidates.push({ position: p.setY(hit.y), cost: cost + (crowded ? 0.48 : 0) });
  }
  add(preferred.clone());
  for (const radius of [0.24, 0.36, 0.48, 0.64, 0.86, 1.15, 1.55]) {
    for (const d of bearings) add(origin.clone().addScaledVector(d, radius));
  }
  return candidates.sort((a, b) => a.cost - b.cost);
}

// Keep the precise surface solve for open terrain. Around a sharp lip
// a single fingertip touching a higher triangle must never lift the root.
function obstructed(p) {
  const hit = surfaceAt(p.x, p.z);
  if (hit.normal.y < 0.76 || Math.abs(hit.y - p.y) > 0.08) return true;
  return bearings.some((d) => {
    for (const r of [0.23, 0.52]) {
      const h = surfaceAt(p.x + d.x * r, p.z + d.z * r);
      if (h.id !== hit.id && Math.abs(h.y - hit.y) > 0.08) return true;
      if (h.normal.y < 0.65 || Math.abs(h.y - hit.y) > 0.34) return true;
    }
    return false;
  });
}

// The flat reference only needs the vertical row. On uneven ground use
// the skinned position of each vertex to test the surface under that point.
function floorQuery(mesh) {
  const { position, skinWeight, skinIndex } = mesh.geometry.attributes;
  const { bones, boneInverses } = mesh.skeleton;
  const base = new Matrix4(),
    mat = new Matrix4();
  const rows = new Float64Array(12 * bones.length);
  const weights = skinWeight.array,
    indices = skinIndex.array;
  const arm = bones.map((b) => /Arm|Hand/.test(b.name));
  const limb = bones.map(
    (b) => /Arm|Hand|Foot|Toe/.test(b.name) || (b.name.endsWith('Leg') && !b.name.endsWith('UpLeg'))
  );
  return (bodyOnly = false, terrain = false, trunkOnly = false) => {
    base.multiplyMatrices(mesh.matrixWorld, mesh.bindMatrixInverse);
    for (let i = 0; i < bones.length; i++) {
      mat.multiplyMatrices(base, bones[i].matrixWorld).multiply(boneInverses[i]).multiply(mesh.bindMatrix);
      for (let k = 0; k < 4; k++) {
        rows[12 * i + k] = mat.elements[4 * k + 1];
        if (terrain) {
          rows[12 * i + k + 4] = mat.elements[4 * k];
          rows[12 * i + k + 8] = mat.elements[4 * k + 2];
        }
      }
    }
    let floor = Infinity;
    for (let i = 0; i < position.count; i++) {
      if (trunkOnly ? limb[indices[i * 4]] : bodyOnly && arm[indices[i * 4]]) continue;
      const x = position.getX(i),
        y = position.getY(i),
        z = position.getZ(i);
      let h = 0,
        px = 0,
        pz = 0;
      for (let k = 4 * i; k < 4 * i + 4; k++) {
        if (!weights[k]) continue;
        const j = indices[k] * 12;
        h += weights[k] * (rows[j] * x + rows[j + 1] * y + rows[j + 2] * z + rows[j + 3]);
        if (terrain) {
          px += weights[k] * (rows[j + 4] * x + rows[j + 5] * y + rows[j + 6] * z + rows[j + 7]);
          pz += weights[k] * (rows[j + 8] * x + rows[j + 9] * y + rows[j + 10] * z + rows[j + 11]);
        }
      }
      if (terrain) {
        const hit = surfaceAt(px, pz, h + 0.19);
        if (!hit) continue;
        h -= hit.y;
      }
      floor = Math.min(floor, h);
    }
    return floor;
  };
}

export class GroundMotion {
  constructor(rig, physics) {
    this.rig = rig;
    this.physics = physics;
    this.floor = floorQuery(rig.mesh);
    this.parts = anatomy(rig.bones);
    this.joints = rig.motion.joints;
    this.bind = Object.fromEntries(
      Object.entries(rig.bones).map(([name, bone]) => [name, orientation(bone)])
    );
  }

  reset() {
    this.caughtPose = null;
    this.doll?.dispose();
    this.doll = null;
    this.last = null;
  }

  saveStep(s) {
    const { support, direction } = this.doll.reflexes;
    const rig = this.rig;
    this.caughtPose = rig.capture().slice(1);
    // Seed both feet from the physical pose. The supporting boot stays at
    // its actual world contact as the opposite leg takes the following step.
    s.support = rig.feet.map((foot) => {
      const side = foot.sign > 0 ? 'Left' : 'Right';
      foot.goal.copy(pos(foot.ankle));
      foot.anchor = foot.goal.clone().setY(s.terrain ? below(foot.goal).y : 0);
      foot.landing.copy(foot.anchor);
      foot.yaw = foot.landingYaw = s.yaw;
      // The physical sole is still tilted. Commit the IK anchor only on
      // the first upright solve, when the boot can roll onto that sole.
      foot.planted = false;
      foot.footYaw = s.yaw;
      foot.pitch = 0;
      return s.terrain ? this.doll.supports.has(side + 'Foot') : s.fall.contacts.includes(side + 'Foot');
    });
    s.saveStep(support.side, direction);
    this.doll.dispose();
    this.doll = null;
    this.last = null;
  }

  blendCatch(s) {
    if (!this.caughtPose || !s.savedStep) return;
    const weight = 1 - smoothstep(s.time - s.savedStep.time, 0, 0.22);
    if (!weight) {
      this.caughtPose = null;
      return;
    }
    this.joints.forEach((j, i) => {
      if (/Leg|Foot/.test(j.name)) return;
      j.quaternion.slerp(this.caughtPose[i].q, weight);
      j.position.lerp(this.caughtPose[i].p, weight);
    });
  }

  begin(s) {
    this.reset();
    this.last = s.fall;
    this.terrain = s.terrain;
    this.skinOffset = 0;
    s.transfer = null;
    this.doll = new Ragdoll(this.physics, this.rig, this.parts, s);
    for (const foot of this.rig.feet) foot.clear();
  }

  // Collision solids are deliberately simpler than the rendered hands, hair
  // and clothes. Correct the small residual at the skinned surface for display.
  ground(weight = 1, grounded = true, bodyOnly = false) {
    const rig = this.rig;
    rig.group.updateMatrixWorld(true);
    const gap = weight * 0.003 - this.floor(bodyOnly, this.terrain);
    let correction = grounded ? gap : Math.max(0, gap);
    if (this.terrain && this.last.impact !== null && obstructed(rig.group.position)) {
      // The collision bodies already carry the weight. A lock of hair
      // crossing a log can change the skin measurement by 20 cm in one
      // frame. Limit only the visual offset, preserving the actual fall.
      const target = MathUtils.clamp(correction, -0.035, 0.035);
      correction = this.skinOffset + MathUtils.clamp((target - this.skinOffset) * 0.45, -0.007, 0.007);
    }
    this.skinOffset = correction;
    rig.bones.Hips.position.y += correction / HEIGHT;
    rig.group.updateMatrixWorld(true);
  }

  captureLanding(s) {
    const rig = this.rig,
      b = rig.bones,
      f = s.fall;
    const axis = pos(b.Neck).sub(pos(b.Hips)).normalize();
    const normal = Z.clone().applyQuaternion(f.chest);
    const side = pos(b.LeftArm).y - pos(b.RightArm).y;
    const seated = axis.y > 0.58;
    this.sit = seated || normal.y > 0.47;
    const landing = seated
      ? 'Seated'
      : this.sit
        ? 'Back'
        : normal.y < -0.5
          ? 'Front'
          : side < 0
            ? 'Left side'
            : 'Right side';
    // Match to the final spine and planted side, even after a tumble which
    // turned completely away from the original wind or player heading.
    const facing = seated ? normal : axis.multiplyScalar(this.sit ? -1 : 1);
    const plan = s.terrain && this.planRise(s, Math.atan2(facing.x, facing.z), landing);
    if (s.terrain) {
      this.destination = plan.position;
      this.normal = rig.feet.reduce((n, f) => n.add(f.patch?.normal ?? up), new Vector3()).normalize();
      this.supportHeight = Math.min(...rig.feet.map((f) => f.anchor.y));
      this.startHip = pos(b.Hips);
      s.verticalSpeed = 0;
      s.braking = s.rough = s.compression = s.narrow = s.steepness = 0;
      s.unreachable = false;
      s.unsupportedTime = 0;
      s.tipping = null;
      s.contactNormal = f.assisted ? up : below(pos(b.Hips)).normal;
      this.terrainTilt = new Quaternion().setFromUnitVectors(up, s.contactNormal);
    }
    f.landing = landing;
    s.yaw = Math.atan2(facing.x, facing.z);
    s.forward.copy(dir(s.yaw));
    s.left.copy(dir(s.yaw + Math.PI / 2));
    const hips = orientation(b.Hips);
    rig.group.quaternion.setFromAxisAngle(Y, s.yaw);
    b.Hips.quaternion.copy(orientation(b.Hips.parent).invert()).multiply(hips);
    this.landed = this.joints.map((j) => j.quaternion.clone());
    this.translation = new Vector3();
    this.riseOrigin = s.position.clone();
    for (const [i, hand] of rig.hands.entries()) {
      hand.captureLanding();
      if (plan) hand.plant = plan.palms[i];
    }
    this.seated = seated;
    this.duration = this.sit ? 2.15 : f.landing === 'Front' ? 2.25 : 2.58;
    this.doll.dispose();
    this.doll = null;
    s.velocity.setScalar(0);
    s.speed = 0;
    if (s.terrain) {
      this.landingPose = rig.capture();
      this.duration = this.sit ? 2.32 : 2.72;
    }
  }

  planRise(s, yaw, landing) {
    const rig = this.rig,
      origin = s.position;
    const forward = dir(yaw),
      left = dir(yaw + Math.PI / 2);
    const stance = {
      ...s,
      forward,
      left,
      yaw,
      velocity: new Vector3(),
      speed: 0,
      rough: 0,
      narrow: 0,
      braking: 0,
    };
    const first = landing === 'Left side' ? -1 : 1;
    const place = (p) => {
      stance.position = p;
      stance.floor = p.y;
      for (const foot of rig.feet) {
        const delay = first === foot.sign ? 0 : this.sit ? 0.088 : 0.135;
        const start = (this.sit ? 0.028 : 0.15) + delay;
        foot.prepareRise(stance, start, start + (this.sit ? 0.235 : 0.25));
      }
    };
    // A partial boot patch is preferable to re-entering the ragdoll.
    // Always finish this bounded search on the same tick.
    const candidates = stances(origin, forward, this.sit ? 0.36 : -0.245);
    let position, fallback;
    for (const candidate of candidates) {
      const p = candidate.position;
      place(p);
      if (!rig.feet.every((f) => f.patch)) continue;
      fallback ??= p;
      if (
        rig.feet.every(
          (f) =>
            f.patch.points.length >= 7 &&
            f.anchor.distanceTo(p) < 0.16 &&
            f.goal.distanceTo(f.anchor) < 0.116 &&
            Math.abs(f.anchor.clone().sub(p).dot(forward) + 0.022) < 0.065 &&
            Math.abs(f.anchor.y - p.y) < 0.096 &&
            f.patch.points.every((q) => surfaceAt(q.x, q.z).y <= q.y + 0.025)
        ) &&
        Math.abs(rig.feet[0].anchor.y - rig.feet[1].anchor.y) < 0.11
      ) {
        position = p;
        break;
      }
    }
    if (!position) {
      position = fallback ?? candidates[0]?.position ?? origin.clone();
      place(position);
    }
    const palms = rig.hands.map((hand) => hand.planSupport(stance, origin, this.sit));
    s.fall.assisted =
      obstructed(origin) ||
      obstructed(position) ||
      position.distanceTo(origin) > 0.49 ||
      palms.some((p) => p.relaxed);
    return { position, palms };
  }

  // Supine landings rock forward with bent knees and the hands initially
  // behind the hips. Seated landings enter this transfer part way through.
  sitUp(t) {
    const rig = this.rig,
      b = rig.bones;
    const u = smoothstep(t, 0.12, 0.57);
    const tuck = smoothstep(t, 0.08, 0.37);
    const push = smoothstep(t, 0.29, 0.61);
    const lean = lerp(this.seated ? -0.24 : -1.49, 0.63, u);
    const set = (name, delta) => {
      const bone = b[name];
      bone.quaternion
        .copy(orientation(bone.parent).invert())
        .multiply(rig.group.quaternion)
        .multiply(delta)
        .multiply(this.bind[name]);
      bone.updateWorldMatrix(true, false);
    };
    set('Hips', rot(lean * 0.68));
    set('Spine', rot(lean * 0.89));
    set('Spine1', rot(lean));
    set('Spine2', rot(lean + 0.13));
    set('Neck', rot(lean * 0.72 + 0.18));
    set('Head', rot(lean * 0.56 + 0.19));
    for (const [name, sign] of [
      ['Left', 1],
      ['Right', -1],
    ]) {
      const knee = 0.48 + 0.32 * tuck + 0.095 * sign * (1 - u);
      set(name + 'UpLeg', rot(-1.57 - knee + 0.19 * push, 0, sign * 0.24));
      set(name + 'Leg', rot(lerp(-1.57 + knee, -0.05, u), 0, sign * 0.085));
      set(name + 'Foot', rot(lerp(-1.06, 0.14, tuck), sign * 0.11));
      set(name + 'Shoulder', rot(lean));
      set(name + 'Arm', rot(lerp(0.69, -0.72, push), 0, -sign * 0.12));
      set(name + 'ForeArm', rot(lerp(-0.49, -1.47, push), 0, -sign * 0.33));
      set(name + 'Hand', rot(-1.24, sign * 0.17));
    }
  }

  // During the roll a free wrist or a boot can interpolate through the ground.
  // Swing the limb at its socket before solving the final root height. Leave
  // the knee angle intact and transfer weight onto the palms progressively.
  clearLimbs(t, prep) {
    const b = this.rig.bones;
    const release = this.sit ? smoothstep(t, 0.29, 0.53) : smoothstep(t, prep * 0.65, prep + 0.12);
    const weight = smoothstep(t, 0, 0.085) * (1 - release);
    if (!weight) return;
    this.rig.group.updateMatrixWorld(true);
    const floor = pos(b.Hips).y - 0.125;
    const lift = (joint, tip, radius) => {
      const origin = pos(joint);
      const tipPosition = pos(tip);
      const localFloor = this.terrain ? below(tipPosition, 0.2).y : floor;
      const ray = tipPosition.sub(origin);
      const length = ray.length();
      const y = (localFloor + radius - origin.y) / length;
      ray.normalize();
      if (ray.y >= y || length < 0.001) return;
      const h = lerp(ray.y, Math.min(0.94, y), weight);
      const desired = ray
        .clone()
        .setY(0)
        .setLength(Math.sqrt(1 - h * h))
        .setY(h);
      const swing = new Quaternion().setFromUnitVectors(ray, desired);
      const local = orientation(joint.parent).invert().multiply(swing).multiply(orientation(joint));
      joint.quaternion.copy(local);
      joint.updateWorldMatrix(true, true);
    };
    for (const side of ['Left', 'Right']) {
      lift(b[side + 'Arm'], b[side + 'ForeArm'], 0.045);
      lift(b[side + 'ForeArm'], b[side + 'Hand'], 0.037);
      lift(b[side + 'Hand'], b[side + 'HandMiddle4'], 0.013);
      lift(b[side + 'UpLeg'], b[side + 'Leg'], 0.052);
      lift(b[side + 'UpLeg'], b[side + 'Foot'], 0.104);
      lift(b[side + 'UpLeg'], b[side + 'ToeBase'], 0.02);
    }
  }

  // Keep the locomotion origin on the terrain, but move the pelvis in
  // world space. A change of triangle under the root must not lift the rig.
  riseOnTerrain(s, prep) {
    const rig = this.rig,
      hip = rig.bones.Hips,
      t = s.fall.rise;
    const standing = smoothstep(t, 0.53, 0.97);
    const assisted = s.fall.assisted;
    const shift = smoothstep(t, this.sit ? 0.21 : assisted ? 0.13 : 0.24, 0.59);
    const push = this.sit ? smoothstep(t, assisted ? 0.17 : 0.27, 0.62) : smoothstep(t, 0.19, 0.52);
    const settle = smoothstep(t, 0.79, 1);
    const p = this.riseOrigin.clone().lerp(this.destination, shift);
    s.floor = p.y;
    s.position.copy(p);
    rig.group.position.copy(s.position);
    s.contactNormal = this.normal;
    const parent = orientation(hip.parent);
    const plane = this.terrainTilt.clone().slerp(new Quaternion().setFromUnitVectors(up, this.normal), shift);
    const tilt = new Quaternion().slerp(plane, smoothstep(t, 0, prep) * (1 - standing));
    hip.quaternion.premultiply(parent.clone().invert().multiply(tilt).multiply(parent));
    const y = lerp(this.startHip.y, this.supportHeight + 0.421, push) + 0.424 * standing;
    hip.position.set(0, (y - s.floor) / HEIGHT, 0);
    rig.group.updateMatrixWorld(true);
    // Let the back or belly bear weight until the first palm plants. The
    // legs and arms have independent solves and cannot jack the body up.
    if (!assisted && t < 0.5) {
      for (const foot of rig.feet) foot.rise(s, t, this.sit, true);
      rig.group.updateMatrixWorld(true);
      const gap = this.floor(false, true, true);
      const load = smoothstep(t, 0, 0.12) * (1 - smoothstep(t, prep * 0.78, prep + 0.095));
      hip.position.y += (gap < 0.002 ? 0.002 - gap : (0.002 - gap) * load) / HEIGHT;
    }
    if (settle) {
      const pose = this.joints.map((j) => j.quaternion.clone());
      const start = hip.position.clone();
      rig.upright(s);
      hip.position.lerp(start, 1 - settle);
      this.joints.forEach((j, i) => j.quaternion.slerp(pose[i], 1 - settle));
    }
    if (t < 1) {
      s.support = [false, false];
      for (const foot of rig.feet) foot.planted = false;
    }
    rig.group.updateMatrixWorld(true);
    for (const foot of rig.feet) foot.rise(s, t, this.sit);
    for (const hand of rig.hands) hand.rise(s, this.riseOrigin, this.sit, prep);
    // Ease joint limits and swivel constraints in from the final Bullet
    // pose, including the fingers and any twist left in the knees.
    if (t < 0.095) {
      const fade = 1 - smoothstep(t, 0, 0.095);
      rig.animated.forEach((j, i) => {
        j.quaternion.slerp(this.landingPose[i].q, fade);
        j.position.lerp(this.landingPose[i].p, fade);
      });
      if (!assisted) for (const foot of rig.feet) foot.clearHeel();
    }
    rig.group.updateMatrixWorld(true);
    // Prior to planting, support can still be on a shoulder, hip or shin.
    // Preserve this support until the first hand takes the load.
    const free = 1 - smoothstep(Math.max(...rig.hands.map((h) => h.support)), 0.87, 1);
    if (!assisted && free && t < (this.sit ? 0.172 : prep * 0.88)) {
      const gap = this.floor(false, true);
      hip.position.y += ((0.002 - gap) * free) / HEIGHT;
      rig.group.updateMatrixWorld(true);
    }
  }

  recover(s) {
    const rig = this.rig,
      f = s.fall;
    // Limb clearance samples fingertips. Restore the last physics tick
    // before sampling them so a draw between ticks cannot change a replay.
    rig.interpolate(1);
    f.rise = Math.min(1, f.rise + s.dt / this.duration);
    const t = f.rise;
    const side = f.landing.endsWith('side');
    const prep = this.sit ? 0.25 : side ? 0.3 : 0.19;
    const clipTime = this.sit
      ? 0.63 + 0.37 * MathUtils.clamp((t - 0.56) / 0.44, 0, 1)
      : s.terrain
        ? 0.19 * smoothstep(t, 0.16, 0.41) +
          0.44 * smoothstep(t, 0.37, 0.645) +
          0.37 * smoothstep(t, 0.645, 1)
        : MathUtils.clamp((t - prep * 0.72) / (1 - prep * 0.72), 0, 1);
    const movement = rig.motion
      .rise(clipTime)
      .clone()
      .multiplyScalar(HEIGHT)
      .applyQuaternion(rig.group.quaternion);
    if (this.sit) {
      const squat = this.joints.map((j) => j.quaternion.clone());
      this.sitUp(t);
      const blend = smoothstep(t, 0.49, 0.69);
      this.joints.forEach((j, i) => j.quaternion.slerp(squat[i], blend));
      movement.copy(s.forward).multiplyScalar(0.38 * smoothstep(t, 0.22, 0.66));
    }
    // Move the arms into support first, followed by the chest and pelvis.
    // The local joint deltas start at the actual solved pose, including twist.
    this.joints.forEach((j, i) => {
      const arm = /Arm|Hand|Shoulder/.test(j.name);
      const lag = arm ? 0 : side && /Hip|Leg|Foot/.test(j.name) ? 0.08 : 0.02;
      j.quaternion.slerp(this.landed[i], 1 - smoothstep(t, lag, prep + lag));
    });
    s.gait = 'Getting up';
    f.clip = this.sit && t < 0.56 ? 'sitUp' : clipTime > 0.62 ? 'standUp' : 'pushUp';
    if (s.terrain) this.riseOnTerrain(s, prep);
    else this.riseOnFlat(s, movement, prep);
    if (t >= 1) {
      s.fall = null;
      s.control = 0;
      s.gait = 'Recovering';
      this.last = null;
    }
  }

  riseOnFlat(s, movement, prep) {
    const rig = this.rig,
      t = s.fall.rise;
    s.position.add(movement).sub(this.translation);
    this.translation.copy(movement);
    rig.group.position.copy(s.position);
    rig.bones.Hips.position.set(0, 0.53, 0);
    this.clearLimbs(t, prep);
    const settle = smoothstep(t, 0.85, 1);
    if (settle) {
      const pose = this.joints.map((j) => j.quaternion.clone());
      rig.upright(s);
      this.joints.forEach((j, i) => j.quaternion.slerp(pose[i], 1 - settle));
      if (t < 1) {
        s.support = [false, false];
        for (const foot of rig.feet) foot.planted = false;
      }
    }
    // Locate the floor from the supporting body before placing the hands.
    // Otherwise an edge-on hand could lift the entire root during the solve.
    if (t < 0.6) this.ground(1, true, true);
    for (const hand of rig.hands) hand.rise(s, this.riseOrigin, this.sit, prep);
    const support = Math.min(...rig.hands.map((hand) => hand.support));
    this.ground((1 - settle) * (1 - 0.85 * support));
  }

  evaluate(s) {
    const f = s.fall;
    if (!this.doll) return this.recover(s);
    this.doll.step(s);
    this.doll.pose(this.rig);
    for (const hand of this.rig.hands) hand.fall(s, this.doll.reflexes);
    this.ground(1, s.terrain ? this.doll.supports.size > 0 : f.contacts.length > 0);
    if (f.saved && f.impact === null && !f.braceTime) {
      this.saveStep(s);
      return;
    }
    s.gait = f.impact === null ? 'Falling' : 'Down';
    // Keep actual impacts, but never wait indefinitely for contacts to
    // stop rattling in a crevice. A fresh gust can still interrupt a rise.
    const supported = s.terrain ? this.doll.supports.size : f.contacts.length;
    const stable = f.impact !== null && supported && f.rmsSpeed < 0.39 && !s.burst;
    f.quiet = stable ? f.quiet + s.dt : 0;
    const timedOut =
      s.terrain &&
      !s.burst &&
      ((f.impact !== null && f.time - f.impact >= 0.72 && supported) || f.time >= 2.4);
    if (f.quiet >= 0.23 || timedOut) this.captureLanding(s);
  }
}
