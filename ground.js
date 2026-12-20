import { Vector3, Quaternion, Matrix4, Euler, MathUtils } from 'three';
import { HEIGHT, dir } from './simulation.js';
import { anatomy, Ragdoll } from './ragdoll.js';

const { smoothstep, lerp } = MathUtils;
const rot = (x, y = 0, z = 0) => new Quaternion().setFromEuler(new Euler(x, y, z, 'YXZ'));
const pos = (joint) => joint.getWorldPosition(new Vector3());
const orientation = (joint) => joint.getWorldQuaternion(new Quaternion());
const Y = new Vector3(0, 1, 0),
  Z = new Vector3(0, 0, 1);

// Calculate only the vertical row of each skinning matrix. A twisted wrist
// or a folded sleeve can become the lowest point on the entire character.
function floorQuery(mesh) {
  const { position, skinWeight, skinIndex } = mesh.geometry.attributes;
  const { bones, boneInverses } = mesh.skeleton;
  const base = new Matrix4(),
    mat = new Matrix4();
  const rows = new Float64Array(4 * bones.length);
  const weights = skinWeight.array,
    indices = skinIndex.array;
  const arm = bones.map((b) => /Arm|Hand/.test(b.name));
  return (bodyOnly = false) => {
    base.multiplyMatrices(mesh.matrixWorld, mesh.bindMatrixInverse);
    for (let i = 0; i < bones.length; i++) {
      mat.multiplyMatrices(base, bones[i].matrixWorld).multiply(boneInverses[i]).multiply(mesh.bindMatrix);
      for (let k = 0; k < 4; k++) rows[4 * i + k] = mat.elements[4 * k + 1];
    }
    let floor = Infinity;
    for (let i = 0; i < position.count; i++) {
      if (bodyOnly && arm[indices[i * 4]]) continue;
      const x = position.getX(i),
        y = position.getY(i),
        z = position.getZ(i);
      let h = 0;
      for (let k = 4 * i; k < 4 * i + 4; k++) {
        if (!weights[k]) continue;
        const j = indices[k] * 4;
        h += weights[k] * (rows[j] * x + rows[j + 1] * y + rows[j + 2] * z + rows[j + 3]);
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
      foot.anchor = foot.goal.clone().setY(0);
      foot.landing.copy(foot.anchor);
      foot.yaw = foot.landingYaw = s.yaw;
      // The physical sole is still tilted. Commit the IK anchor only on
      // the first upright solve, when the boot can roll onto that sole.
      foot.planted = false;
      foot.footYaw = s.yaw;
      foot.pitch = 0;
      return s.fall.contacts.includes(side + 'Foot');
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
    this.doll = new Ragdoll(this.physics, this.rig, this.parts, s);
    for (const foot of this.rig.feet) foot.clear();
  }

  // Collision solids are deliberately simpler than the rendered hands, hair
  // and clothes. Correct the small residual at the skinned surface for display.
  ground(weight = 1, grounded = true, bodyOnly = false) {
    const rig = this.rig;
    rig.group.updateMatrixWorld(true);
    const correction = weight * 0.003 - this.floor(bodyOnly);
    rig.bones.Hips.position.y += (grounded ? correction : Math.max(0, correction)) / HEIGHT;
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
    f.landing = seated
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
    s.yaw = Math.atan2(facing.x, facing.z);
    s.forward.copy(dir(s.yaw));
    s.left.copy(dir(s.yaw + Math.PI / 2));
    const hips = orientation(b.Hips);
    rig.group.quaternion.setFromAxisAngle(Y, s.yaw);
    b.Hips.quaternion.copy(orientation(b.Hips.parent).invert()).multiply(hips);
    this.landed = this.joints.map((j) => j.quaternion.clone());
    this.translation = new Vector3();
    this.riseOrigin = s.position.clone();
    for (const hand of rig.hands) hand.captureLanding();
    this.seated = seated;
    this.duration = this.sit ? 2.15 : f.landing === 'Front' ? 2.25 : 2.58;
    this.doll.dispose();
    this.doll = null;
    s.velocity.setScalar(0);
    s.speed = 0;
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
      const ray = pos(tip).sub(origin);
      const length = ray.length();
      const y = (floor + radius - origin.y) / length;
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
    s.gait = 'Getting up';
    f.clip = this.sit && t < 0.56 ? 'sitUp' : clipTime > 0.62 ? 'standUp' : 'pushUp';
    // Locate the floor from the supporting body before placing the hands.
    // Otherwise an edge-on hand could lift the entire root during the solve.
    if (t < 0.6) this.ground(1, true, true);
    for (const hand of rig.hands) hand.rise(s, this.riseOrigin, this.sit, prep);
    const support = Math.min(...rig.hands.map((hand) => hand.support));
    this.ground((1 - settle) * (1 - 0.85 * support));
    if (t >= 1) {
      s.fall = null;
      s.control = 0;
      s.gait = 'Recovering';
      this.last = null;
    }
  }

  evaluate(s) {
    const f = s.fall;
    if (!this.doll) return this.recover(s);
    this.doll.step(s);
    this.doll.pose(this.rig);
    for (const hand of this.rig.hands) hand.fall(s, this.doll.reflexes);
    this.ground(1, f.contacts.length > 0);
    if (f.saved && f.impact === null && !f.braceTime) {
      this.saveStep(s);
      return;
    }
    s.gait = f.impact === null ? 'Falling' : 'Down';
    // Require a continuous quiet window. A secondary impact or a new gust
    // keeps every rigid body live, including during a long slide.
    const stable = f.impact !== null && f.contacts.length && f.rmsSpeed < 0.39 && !s.burst;
    f.quiet = stable ? f.quiet + s.dt : 0;
    if (f.quiet >= 0.23) this.captureLanding(s);
  }
}
