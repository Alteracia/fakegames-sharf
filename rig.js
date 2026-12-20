import { Vector3, Quaternion, Group, Euler } from 'three';
import { Motion } from './motion.js';
import { GroundMotion } from './ground.js';
import { Hand } from './hands.js';
import { HEIGHT as H, clamp, lerp, dir, smoothstep, vector, wrap } from './simulation.js';

const X = new Vector3(1, 0, 0),
  Y = new Vector3(0, 1, 0);
const rotation = (axis, angle) => new Quaternion().setFromAxisAngle(axis, angle);
const worldQ = (j) => j.getWorldQuaternion(new Quaternion());
const point = (j) => j.getWorldPosition(new Vector3());
function setWorld(j, q) {
  j.quaternion.copy(worldQ(j.parent).invert().multiply(q));
  j.updateWorldMatrix(false, false);
}
function aim(j, end, target) {
  const origin = point(j);
  const a = point(end).sub(origin).normalize();
  const b = target.clone().sub(origin).normalize();
  setWorld(j, new Quaternion().setFromUnitVectors(a, b).multiply(worldQ(j)));
}

// An orthogonal knee pole and a bounded cosine solve preserve the leg lengths.
function solve(leg, forward, left) {
  const { thigh, knee, ankle, goal, orientation, upper, lower, sign } = leg;
  const hip = point(thigh),
    axis = goal.clone().sub(hip);
  const length = clamp(axis.length(), Math.abs(upper - lower) + 0.0001, upper + lower - 0.0001);
  axis.normalize();
  const along = (length * length + upper * upper - lower * lower) / (2 * length);
  const pole = forward.clone().addScaledVector(left, sign * 0.15);
  pole.addScaledVector(axis, -pole.dot(axis)).normalize();
  const bend = Math.sqrt(Math.max(0, upper * upper - along * along));
  aim(thigh, knee, hip.addScaledVector(axis, along).addScaledVector(pole, bend));
  aim(knee, ankle, goal);
  setWorld(ankle, orientation);
}

// Sole profile measured from the boot vertices, relative to the ankle.
// Roll around the heel at landing and around the toe on departure.
const heel = -0.031 * H,
  toe = 0.093 * H,
  sole = 0.0685 * H;
function roll(pitch) {
  const z = pitch > 0 ? toe : heel;
  const pivot = new Vector3(0, -sole, z);
  return new Vector3(0, 0, z).sub(pivot.applyAxisAngle(X, pitch));
}

class Foot {
  constructor(bones, side, sign) {
    this.sign = sign;
    this.thigh = bones[side + 'UpLeg'];
    this.knee = bones[side + 'Leg'];
    this.ankle = bones[side + 'Foot'];
    this.upper = this.knee.position.length() * H;
    this.lower = this.ankle.position.length() * H;
    this.rest = worldQ(this.ankle);
    this.clear();
  }

  clear() {
    this.anchor = null;
    this.lastPhase = null;
    this.releasePhase = null;
    this.planted = false;
    this.lift = 0;
    this.arrival = 0;
    this.goal = vector();
    this.orientation = this.rest.clone();
    this.landing = vector();
  }

  plan(s) {
    const phase = (s.phase + (this.sign > 0 ? 0 : 0.5)) % 1;
    // When the character slows down, a longer stance in the next cycle
    // must not pull a swinging foot back into support mid-flight.
    if (this.lastPhase === null || phase < this.lastPhase) this.releasePhase = null;
    if (this.releasePhase === null) {
      if (phase >= s.stance) this.releasePhase = s.stance;
      else if (this.anchor && phase > 0.1 && this.anchor.distanceTo(s.position) > 0.435)
        this.releasePhase = phase;
    }
    const stance = this.releasePhase ?? s.stance;
    const swing = clamp((phase - stance) / (1 - stance), 0, 1);
    const blend = smoothstep(swing, 0, 1);
    const support = phase < stance;
    const wasPlanted = this.planted;
    const footMotion = worldQ(this.ankle).multiply(this.rest.clone().invert());
    const pitch = new Euler().setFromQuaternion(footMotion, 'YXZ').x;
    const recordedHeight = point(this.ankle).y;
    const facing = s.yaw + this.sign * (0.08 + 0.085 * s.brace);
    const widening = 0.048 + 0.023 * s.brace + 0.029 * s.recovery + 0.012 * s.imbalance;
    // Predict the next mid-stance position. The anchor stays in world space
    // while the character moves, turns or changes wind direction.
    const arrival = support ? 0 : (1 - phase) / Math.max(s.hz, 0.55);
    const mid = (stance * 0.5) / Math.max(s.hz, 0.65);
    const next = s.position
      .clone()
      .addScaledVector(s.left, this.sign * H * widening)
      .addScaledVector(s.forward, -0.014 * H)
      .addScaledVector(s.velocity, arrival + mid);
    if (s.catchDirection && s.recovery > 0.01) {
      const side = s.catchDirection.dot(s.left) * this.sign;
      next.addScaledVector(s.catchDirection, s.recovery * (0.058 + Math.max(0, side) * 0.09));
    }
    const lead = next.clone().sub(s.position);
    lead.clampLength(0, 0.35 + arrival * s.speed);
    next.copy(s.position).add(lead);
    const toeOut = lerp(0.54, 0.83, s.run) * s.active * (1 - 0.48 * s.recovery);
    const strike = lerp(-0.22, 0.13, s.run) * s.active * (1 - 0.52 * s.recovery);
    if (!this.anchor) {
      this.anchor = next.clone();
      this.anchor.addScaledVector(s.velocity, -(support ? phase : 1) / Math.max(s.hz, 0.65));
      this.yaw = facing;
      this.landing.copy(this.anchor);
      this.landingYaw = facing;
    }
    this.planted = support;
    if (!this.planted) {
      // Commit to a nearly completed step. A late push can change the next
      // placement without yanking this boot sideways as it touches down.
      const freedom = 1 - smoothstep(swing, 0.74, 0.96);
      this.landing.lerp(next, freedom);
      this.landingYaw += wrap(facing - this.landingYaw) * freedom;
    } else if (!wasPlanted) {
      this.anchor.copy(this.landing);
      this.yaw = this.landingYaw;
    }
    let angle,
      footYaw = this.yaw,
      lift = 0;
    this.goal.copy(this.anchor);
    if (this.planted) {
      const u = phase / stance;
      angle = strike * (1 - smoothstep(u, 0, 0.22)) + toeOut * smoothstep(u, 0.7, 1);
    } else {
      this.goal.lerp(this.landing, blend);
      footYaw += wrap(this.landingYaw - this.yaw) * blend;
      const sampled = clamp(pitch, -0.36, 1.22);
      angle = lerp(lerp(toeOut, sampled, smoothstep(swing, 0, 0.27)), strike, smoothstep(swing, 0.7, 1));
      const height = Math.max(0.018, recordedHeight - roll(sampled).y);
      const arc = Math.sin(Math.PI * swing);
      lift = arc * (0.016 + 0.04 * s.recovery) + s.active * height * smoothstep(arc, 0, 0.72);
    }
    const yaw = rotation(Y, footYaw);
    this.goal.add(roll(angle).applyQuaternion(yaw));
    this.goal.y += lift;
    this.lift = lift;
    this.arrival = arrival;
    this.orientation.copy(yaw).multiply(rotation(X, angle)).multiply(this.rest);
    this.pitch = angle;
    this.footYaw = footYaw;
    this.lastPhase = phase;
  }
}

export class Rig {
  constructor(model, bank, physics) {
    this.group = new Group();
    this.group.add(model);
    model.scale.setScalar(H);
    model.updateMatrixWorld(true);
    this.mesh = model.getObjectByProperty('isSkinnedMesh', true);
    this.mesh.frustumCulled = false;
    this.mesh.castShadow = true;
    this.mesh.receiveShadow = false;
    const bones = (this.bones = {});
    for (const bone of this.mesh.skeleton.bones) {
      bones[bone.name.replace(/^mixamorig:?/, '')] = bone;
    }
    for (const key of bank.joints) if (!bones[key]) throw Error('Missing joint ' + key);
    this.motion = new Motion(bank, bones);
    this.feet = [new Foot(bones, 'Left', 1), new Foot(bones, 'Right', -1)];
    this.hands = ['Left', 'Right'].map((side) => new Hand(bones, side));
    this.animated = [this.group, ...this.motion.joints, ...this.hands.flatMap((h) => h.joints)];
    this.previous = this.capture();
    this.current = this.capture();
    this.ground = new GroundMotion(this, physics);
    this.initial = true;
  }

  capture() {
    return this.animated.map((j) => ({ p: j.position.clone(), q: j.quaternion.clone() }));
  }

  reset() {
    this.ground.reset();
    this.initial = true;
    for (const f of this.feet) f.clear();
    for (const hand of this.hands) hand.reset();
  }

  evaluate(s) {
    if (s.fall && this.ground.last !== s.fall) this.ground.begin(s);
    this.group.position.copy(s.position);
    // Interpolating a quaternion can express the same yaw as a different
    // Euler triple past 90 degrees. Rebuild the entire heading each tick.
    this.group.quaternion.setFromAxisAngle(Y, s.yaw);
    if (s.fall) this.ground.evaluate(s);
    else {
      this.upright(s);
      for (const hand of this.hands) hand.swing(s);
    }
    this.measure(s);
    if (s.fall) {
      // Follow the centre of the moving torso rather than a rotating up axis.
      // Filtering here keeps the camera independent of render frequency.
      const down = 1 - smoothstep(s.body.com.y, 0.18, 0.83);
      s.fall.framing = lerp(s.fall.framing ?? 0, down, 1 - Math.exp(-11 * s.dt));
    }
    const tmp = this.previous;
    this.previous = this.current;
    this.current = tmp;
    this.animated.forEach((j, i) => {
      this.current[i].p.copy(j.position);
      this.current[i].q.copy(j.quaternion);
      if (this.initial) {
        this.previous[i].p.copy(j.position);
        this.previous[i].q.copy(j.quaternion);
      }
    });
    this.initial = false;
  }

  // Feed the previous solved pose to the next physics step, never a render interpolation.
  measure(s) {
    const b = this.bones;
    const hips = point(b.Hips);
    const chest = point(b.Spine2);
    const elbows = point(b.LeftForeArm).lerp(point(b.RightForeArm), 0.5);
    const knees = point(b.LeftLeg).lerp(point(b.RightLeg), 0.5);
    s.body = {
      com: hips.clone().lerp(chest, 0.4).lerp(knees, 0.16),
      heights: [point(b.Head).y + 0.075, lerp(hips.y, chest.y, 0.67), elbows.y, knees.y],
      spread: clamp(point(b.LeftForeArm).distanceTo(point(b.RightForeArm)) / 0.42, 0.78, 1.35),
      feet: this.feet.map((f) => ({
        center: f.goal.clone().addScaledVector(dir(f.footYaw ?? s.yaw), 0.048),
        direction: dir(f.footYaw ?? s.yaw),
        lift: f.lift,
        arrival: f.arrival,
      })),
    };
  }

  upright(s) {
    const b = this.bones;
    const shift = this.motion.sample(s);
    const hip = b.Hips;
    hip.position.copy(shift);
    hip.position.y += 0.533 - 0.012 * s.active - 0.024 * s.run;
    this.group.updateMatrixWorld(true);
    this.feet.forEach((f) => f.plan(s));
    s.support = this.feet.map((f) => f.planted);

    // Independent local axes for the inclination into wind and the initial recoil.
    const front = s.lean.dot(s.forward),
      side = s.lean.dot(s.left);
    const pitch = clamp(front + 0.55 * s.balance.dot(s.forward) + 0.023 * s.accel, -0.4, 0.56);
    const bank = clamp(side + 0.68 * s.balance.dot(s.left) + 0.036 * s.turn, -0.48, 0.48);
    const swing = Math.sin(s.phase * Math.PI * 2);
    hip.position.x += 0.104 * bank + 0.018 * swing * s.recovery;
    hip.position.z += 0.105 * pitch - 0.018 * s.brace;
    hip.position.y -= 0.036 * s.brace + 0.036 * s.recovery + 0.009 * s.imbalance;
    hip.position.y += 0.0015 * Math.sin(s.time * 2.7) * (1 - s.active);
    const torso = (joint, p, y, r) => {
      joint.updateWorldMatrix(true, false);
      const q = rotation(Y, s.yaw);
      const local = new Quaternion().setFromEuler(new Euler(p, y, r, 'YXZ'));
      const adjust = q.clone().multiply(local).multiply(q.invert());
      setWorld(joint, adjust.multiply(worldQ(joint)));
    };
    torso(hip, pitch * 0.2, 0, -bank * 0.22);
    torso(b.Spine, pitch * 0.29 + 0.08 * s.recovery, 0, -bank * 0.32);
    torso(b.Spine1, pitch * 0.31 + 0.14 * s.recovery, side * 0.18, -bank * 0.24);
    torso(b.Spine2, pitch * 0.28 + 0.09 * s.brace, swing * 0.19 * s.recovery, -bank * 0.22);
    torso(b.Neck, -pitch * 0.24 + 0.05 * s.brace, 0.062 * s.turn, bank * 0.32);
    torso(b.Head, -pitch * 0.36 + 0.09 * s.brace, 0.043 * s.turn, bank * 0.34);
    for (const [name, sign] of [
      ['Left', 1],
      ['Right', -1],
    ]) {
      const spread = 0.1 * s.brace + 0.1 * s.imbalance + s.recovery * (0.7 + 0.23 * sign * swing);
      torso(b[name + 'Shoulder'], 0, 0, sign * spread * 0.1);
      torso(
        b[name + 'Arm'],
        -pitch * 0.35 - sign * swing * 0.2 * s.recovery,
        0,
        sign * spread * 0.9 + bank * 0.35
      );
      torso(
        b[name + 'ForeArm'],
        -s.brace * 0.43 - 0.38 * s.recovery,
        -sign * 0.38 * s.recovery,
        sign * 0.1 * s.recovery
      );
    }

    // Lower the pelvis when a planted leg would otherwise overextend.
    this.ground.blendCatch(s);
    this.group.updateMatrixWorld(true);
    let lower = 0;
    for (const f of this.feet) {
      const delta = point(f.thigh).sub(f.goal);
      const length = f.upper + f.lower - 0.003;
      const maxHeight = Math.sqrt(Math.max(0, length * length - delta.x ** 2 - delta.z ** 2));
      lower = Math.max(lower, delta.y - maxHeight);
    }
    hip.position.y -= Math.min(0.18, lower) / H;
    this.group.updateMatrixWorld(true);
    for (const f of this.feet) solve(f, s.forward, s.left);
    this.group.updateMatrixWorld(true);
  }

  interpolate(alpha) {
    this.animated.forEach((j, i) => {
      const a = this.previous[i],
        b = this.current[i];
      j.position.lerpVectors(a.p, b.p, alpha);
      j.quaternion.slerpQuaternions(a.q, b.q, alpha);
    });
    this.group.updateMatrixWorld(true);
  }
}
