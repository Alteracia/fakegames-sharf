import { Vector3, Quaternion, Group, Euler } from 'three';
import { Motion } from './motion.js';
import { GroundMotion } from './ground.js';
import { Hand } from './hands.js';
import { alignFoot, clearance, seatSole } from './traversal.js';
import { clearBend } from './terrain.js';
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
function solve(
  leg,
  forward,
  left,
  goal = leg.goal,
  orientation = leg.orientation,
  kneePole,
  priorKnee,
  relaxed = false
) {
  const { thigh, knee, ankle, upper, lower, sign } = leg;
  const hip = point(thigh),
    axis = goal.clone().sub(hip);
  const length = clamp(axis.length(), Math.abs(upper - lower) + 0.0001, upper + lower - 0.0001);
  axis.normalize();
  const along = (length * length + upper * upper - lower * lower) / (2 * length);
  const pole = kneePole ?? forward.clone().addScaledVector(left, sign * 0.15);
  pole.addScaledVector(axis, -pole.dot(axis)).normalize();
  const bend = Math.sqrt(Math.max(0, upper * upper - along * along));
  if (kneePole) {
    const center = hip.clone().addScaledVector(axis, along);
    if (!relaxed) clearBend(center, axis, bend, pole, 0.064, sign);
    // At a rock lip the clearance constraint can disappear in a single
    // tick. Ease the descent on the bend circle without moving the boot.
    if (priorKnee) {
      const step = center.clone().addScaledVector(pole, bend).sub(priorKnee);
      if (step.y < 0 && step.length() > 0.05) {
        const eased = step.setLength(0.05).add(priorKnee).sub(center).projectOnPlane(axis);
        if (eased.lengthSq() > 0.001) {
          pole.copy(eased.normalize());
          if (!relaxed) clearBend(center, axis, bend, pole, 0.064, sign);
        }
      }
    }
  }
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

// The imported calf weights reach the bottom of the heel. Transfer those
// weights to the ankle at the outsole, fading back into the flexible upper.
// Retain the toe joint and cache the actual boot profile in its rest frame.
function bindBoots(mesh, feet) {
  const { position, skinWeight, skinIndex } = mesh.geometry.attributes;
  for (const f of feet) {
    const calf = mesh.skeleton.bones.indexOf(f.knee);
    const ankle = mesh.skeleton.bones.indexOf(f.ankle);
    const origin = point(f.ankle);
    f.sole = [];
    for (let i = 0; i < position.count; i++) {
      const y = position.getY(i);
      if (y > 0.065 || position.getX(i) * f.sign <= 0) continue;
      let a = -1,
        k = -1;
      for (let j = 0; j < 4; j++) {
        const index = skinIndex.getComponent(i, j);
        if (index === ankle) a = j;
        if (index === calf) k = j;
      }
      if (k >= 0 && a >= 0) {
        const w = skinWeight.getComponent(i, k) * (1 - smoothstep(y, 0.025, 0.065));
        skinWeight.setComponent(i, k, skinWeight.getComponent(i, k) - w);
        skinWeight.setComponent(i, a, skinWeight.getComponent(i, a) + w);
      }
      if (y < 0.025)
        f.sole.push(mesh.getVertexPosition(i, new Vector3()).applyMatrix4(mesh.matrixWorld).sub(origin));
    }
  }
  skinWeight.needsUpdate = true;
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
    this.recovery = null;
    this.patch = this.targetPatch = this.tilt = null;
    this.departure = null;
    this.anchor = null;
    this.lastPhase = null;
    this.releasePhase = null;
    this.planted = false;
    this.lift = 0;
    this.arrival = 0;
    this.goal = vector();
    this.orientation = this.rest.clone();
    this.previousPlant = this.currentPlant = null;
    this.landing = vector();
  }

  // Use exactly the same ankle transform for the loaded crouch and the
  // following idle stance. Only the free leg may travel to its footprint.
  prepareRise(s, start, end) {
    const ankle = point(this.ankle),
      rotation = worldQ(this.ankle);
    const bend = point(this.knee).sub(point(this.thigh)).normalize();
    this.clear();
    this.plan(s);
    this.recovery = { ankle, rotation, bend, start, end };
    this.planted = false;
  }

  // Blending a rolled leg in local space swings the heel through an arc.
  // Clear that arc at the knee instead of lifting the pelvis with it.
  clearHeel() {
    const goal = point(this.ankle);
    const q = worldQ(this.ankle);
    if (seatSole(this, goal, q, goal.y + 0.19) > 0) {
      aim(this.knee, this.ankle, goal);
      setWorld(this.ankle, q);
    }
  }

  rise(s, t, sit, preview = false) {
    const { ankle, rotation, bend, start, end } = this.recovery;
    const u = smoothstep(t, start, end);
    const arc = Math.sin(Math.PI * u);
    const goal = ankle.clone().lerp(this.goal, u);
    goal.addScaledVector(s.left, this.sign * arc * (sit ? 0.045 : 0.105));
    goal.y += arc * (sit ? 0.055 : 0.085);
    const q = rotation.clone().slerp(this.orientation, u);
    // Keep the ankle ahead of the hip while folding into a seated crouch.
    // Passing through the hip makes the two-link knee solve reverse.
    if (sit && s.fall.assisted && u < 1) {
      const reach = goal.clone().sub(point(this.thigh)).dot(s.forward);
      goal.addScaledVector(s.forward, Math.min(0.13, Math.max(0, 0.22 - reach)) * arc);
    }
    if (u < 1 && !s.fall.assisted) seatSole(this, goal, q, goal.y + 0.19);
    const tuck = 1 - smoothstep(t, 0.52, 0.91);
    const pole = s.forward.clone().addScaledVector(s.left, this.sign * (0.15 + 0.36 * tuck));
    if (sit) pole.y += 0.85 * tuck;
    // Open the knee to its own side *before* pulling the ankle under the
    // trunk. A straight interpolation can take a knee through the ground
    // and make its projected pole flip between opposite sides of the leg.
    const guide = bend.clone().lerp(pole, sit ? smoothstep(t, 0, 0.135) : smoothstep(t, start, end + 0.04));
    if (sit) guide.y += Math.sin(Math.PI * smoothstep(t, 0, end)) * 0.68;
    else guide.addScaledVector(s.left, this.sign * (0.43 * arc + (1 - u) * 0.92));
    const axis = goal.clone().sub(point(this.thigh)).normalize();
    const previous = this.recovery.pole;
    if (previous) {
      const from = previous.clone().projectOnPlane(axis).normalize();
      guide.projectOnPlane(axis).normalize();
      const angle = Math.atan2(axis.dot(from.clone().cross(guide)), from.dot(guide));
      guide.copy(from).applyAxisAngle(axis, clamp(angle, -0.115, 0.115));
    }
    solve(this, s.forward, s.left, goal, q, guide, this.recovery.knee, s.fall.assisted);
    if (!preview) {
      this.recovery.pole = guide;
      this.recovery.knee = point(this.knee);
    }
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
    const recordedHeight = point(this.ankle).y - s.position.y;
    const facing = s.yaw + this.sign * (0.08 + 0.085 * s.brace);
    const widening = lerp(
      0.048 + 0.023 * s.brace + 0.029 * s.recovery + 0.012 * s.imbalance,
      0.024,
      s.narrow
    );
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
    const rollScale = 1 - 0.55 * s.narrow - 0.25 * s.rough * (1 - s.narrow);
    const toeOut = lerp(0.54, 0.83, s.run) * s.active * (1 - 0.48 * s.recovery) * rollScale;
    const strike = lerp(-0.22, 0.13, s.run) * s.active * (1 - 0.52 * s.recovery) * rollScale;
    if (!this.anchor) {
      this.anchor = next.clone();
      this.anchor.addScaledVector(s.velocity, -(support ? phase : 1) / Math.max(s.hz, 0.65));
      this.yaw = facing;
      this.landing.copy(this.anchor);
      this.landingYaw = facing;
    }
    this.planted = support;
    if (s.terrain) {
      alignFoot(this, s, swing, support, wasPlanted, next, facing);
    } else if (!this.planted) {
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
    this.load = 0;
    if (this.planted) {
      const u = phase / stance;
      this.load = Math.sin(Math.PI * u);
      angle = strike * (1 - smoothstep(u, 0, 0.22)) + toeOut * smoothstep(u, 0.7, 1);
      if (this.patch && this.patch.points.length < 8) angle *= 0.12;
      this.departure = angle;
    } else {
      const rise = this.landing.y - this.anchor.y;
      const step =
        s.terrain && this.patch && this.targetPatch && this.patch.id !== this.targetPatch.id
          ? smoothstep(Math.abs(rise), 0.045, 0.15)
          : 0;
      // Separate forward swing from the height curve. Lift before crossing
      // a riser, and wait until the trailing heel is clear before descending.
      const delay = 0.14 * step;
      const reach = rise > 0 ? smoothstep(swing, delay, 1) : smoothstep(swing, 0, 1 - delay);
      this.goal.lerp(this.landing, reach);
      if (step) {
        const climb = smoothstep(swing, 0, 0.48);
        const descend = smoothstep(swing, 0.52, 1);
        this.goal.y = this.anchor.y + rise * lerp(blend, rise > 0 ? climb : descend, step);
      }
      footYaw += wrap(this.landingYaw - this.yaw) * blend;
      const sampled = clamp(pitch, -0.36, 1.22 - step * 0.77) * rollScale;
      const start = s.terrain ? (this.departure ?? toeOut) : toeOut;
      angle = lerp(lerp(start, sampled, smoothstep(swing, 0, 0.27)), strike, smoothstep(swing, 0.7, 1));
      const recorded = Math.max(0.018, recordedHeight - roll(sampled).y);
      const height = lerp(
        lerp(recorded, Math.min(0.056, recorded), Math.max(step, s.rough)),
        0.032,
        s.narrow
      );
      const arc = Math.sin(Math.PI * swing);
      lift = arc * (0.016 + 0.04 * s.recovery) + s.active * height * smoothstep(arc, 0, 0.72);
    }
    const yaw = rotation(Y, footYaw);
    if (this.tilt) yaw.premultiply(new Quaternion().setFromUnitVectors(Y, this.tilt));
    this.goal.add(roll(angle).applyQuaternion(yaw));
    this.goal.y += lift;
    this.lift = lift;
    this.arrival = arrival;
    this.orientation.copy(yaw).multiply(rotation(X, angle)).multiply(this.rest);
    this.pitch = angle;
    this.footYaw = footYaw;
    if (s.terrain) clearance(this, s, swing);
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
    bindBoots(this.mesh, this.feet);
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
    this.hipHeight = null;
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
    for (const foot of this.feet) {
      foot.previousPlant = foot.currentPlant;
      foot.currentPlant =
        s.terrain && (foot.planted || (foot.recovery && s.fall?.rise >= foot.recovery.end))
          ? {
              patch: foot.patch,
              goal: foot.goal.clone(),
              orientation: foot.orientation.clone(),
              pole: s.fall ? point(foot.knee).sub(point(foot.thigh)).normalize() : null,
              relaxed: s.fall?.assisted,
            }
          : null;
    }
    if (s.fall) {
      // Follow the centre of the moving torso rather than a rotating up axis.
      // Filtering here keeps the camera independent of render frequency.
      const down = s.terrain
        ? Math.max(
            1 - smoothstep(s.body.com.y - s.position.y, 0.18, 0.83),
            smoothstep(s.fall.angle, 0.25, 1.32) * (1 - s.fall.rise)
          )
        : 1 - smoothstep(s.body.com.y, 0.18, 0.83);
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
      heights: [point(b.Head).y + 0.075, lerp(hips.y, chest.y, 0.67), elbows.y, knees.y].map(
        (y) => y - s.position.y
      ),
      spread: clamp(point(b.LeftForeArm).distanceTo(point(b.RightForeArm)) / 0.42, 0.78, 1.35),
      feet: this.feet.map((f) => ({
        patch: f.patch,
        target: f.targetPatch,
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
    const slope = -(s.contactNormal?.dot(s.forward) ?? 0);
    const pitch = clamp(
      front +
        0.55 * s.balance.dot(s.forward) +
        0.023 * s.accel +
        slope * 0.32 -
        s.braking * 0.14 * Math.min(1, s.speed),
      -0.4,
      0.56
    );
    const bank = clamp(side + 0.68 * s.balance.dot(s.left) + 0.036 * s.turn, -0.48, 0.48);
    const swing = Math.sin(s.phase * Math.PI * 2);
    hip.position.x += 0.104 * bank + 0.018 * swing * s.recovery;
    hip.position.z += 0.105 * pitch - 0.018 * s.brace;
    hip.position.y -= 0.036 * s.brace + 0.036 * s.recovery + 0.009 * s.imbalance;
    // Load each heel gradually, pass over the planted sole, then unload
    // the toe. Overlapping stance curves keep both hips moving continuously.
    let transfer = 0;
    if (s.terrain) {
      const walking = s.active * (1 - s.run) * (1 - s.recovery);
      const [l, r] = this.feet;
      transfer = (l.load - r.load) * walking;
      const lateral = lerp(0.019, 0.029, s.narrow);
      hip.position.x += (transfer * lateral - shift.x * H * walking * 0.42) / H;
      hip.position.y -=
        (s.compression + 0.018 * s.narrow + 0.018 * s.rough + 0.011 * (walking - Math.abs(transfer))) / H;
    }
    hip.position.y += 0.0015 * Math.sin(s.time * 2.7) * (1 - s.active);
    const torso = (joint, p, y, r) => {
      joint.updateWorldMatrix(true, false);
      const q = rotation(Y, s.yaw);
      const local = new Quaternion().setFromEuler(new Euler(p, y, r, 'YXZ'));
      const adjust = q.clone().multiply(local).multiply(q.invert());
      setWorld(joint, adjust.multiply(worldQ(joint)));
    };
    torso(hip, pitch * 0.2, 0, -bank * 0.22 + 0.038 * transfer);
    torso(b.Spine, pitch * 0.29 + 0.08 * s.recovery, 0, -bank * 0.32 - 0.055 * transfer);
    torso(b.Spine1, pitch * 0.31 + 0.14 * s.recovery, side * 0.18, -bank * 0.24);
    torso(b.Spine2, pitch * 0.28 + 0.09 * s.brace, swing * 0.19 * s.recovery, -bank * 0.22);
    torso(b.Neck, -pitch * 0.24 + 0.05 * s.brace, 0.062 * s.turn, bank * 0.32);
    torso(
      b.Head,
      -pitch * 0.36 + 0.09 * s.brace + 0.15 * s.narrow + 0.1 * s.rough,
      0.043 * s.turn,
      bank * 0.34
    );
    for (const [name, sign] of [
      ['Left', 1],
      ['Right', -1],
    ]) {
      const spread =
        (0.1 * s.brace + 0.1 * s.imbalance + s.recovery * (0.7 + 0.23 * sign * swing)) *
          (1 - s.narrow * 0.68) +
        s.narrow * (0.2 - 0.18 * s.active + 0.045 * sign * Math.sin(s.time * 3.1));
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
    if (s.terrain && s.narrow > 0) {
      // The beam recording has asymmetric torso sway. Bring the mass of
      // the trunk over the loaded foot without cancelling wind response.
      const center = point(hip).lerp(point(b.Spine2), 0.4).sub(s.position).dot(s.left);
      const error = 0.035 * transfer - center;
      hip.position.x +=
        (clamp(error, -0.026, 0.026) * s.narrow * 0.72 * (1 - s.recovery) * (1 - s.brace)) / H;
      this.group.updateMatrixWorld(true);
    }
    let lower = 0;
    for (const f of this.feet) {
      const delta = point(f.thigh).sub(f.goal);
      const length = f.upper + f.lower - 0.003;
      const maxHeight = Math.sqrt(Math.max(0, length * length - delta.x ** 2 - delta.z ** 2));
      lower = Math.max(lower, delta.y - maxHeight);
      if (s.terrain && !f.planted && f.targetPatch && f.landing.y < s.position.y - 0.045) {
        // Begin bending the stance knee before the free heel clears a lip.
        // Estimate the hip at touchdown without borrowing the next stride.
        const ahead = point(f.thigh).addScaledVector(s.velocity, f.arrival).sub(f.landing);
        const reach = Math.sqrt(Math.max(0, length ** 2 - ahead.x ** 2 - ahead.z ** 2));
        lower = Math.max(lower, (1 - smoothstep(f.arrival, 0, 0.28)) * (ahead.y - sole - reach));
      }
    }
    hip.position.y -= Math.min(s.terrain ? 0.245 : 0.18, lower) / H;
    if (s.terrain) {
      const y = s.position.y + hip.position.y * H;
      // Respect the current reach limit immediately, ease out of flexion.
      if (this.hipHeight != null && !s.fall) {
        hip.position.y -= (Math.max(0, y - this.hipHeight) * Math.exp(-27 * s.dt)) / H;
      }
      this.hipHeight = s.fall ? null : s.position.y + hip.position.y * H;
    }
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
    if (alpha <= 0 || alpha >= 1) return;
    // Interpolating bent knees describes an arc even when both endpoint
    // soles are fixed. Reconstruct the leg from the world-space plant.
    for (const foot of this.feet) {
      const a = foot.previousPlant,
        b = foot.currentPlant;
      if (!a || !b || a.patch !== b.patch) continue;
      const ahead = new Vector3(0, 0, 1).applyQuaternion(this.group.quaternion);
      const left = X.clone().applyQuaternion(this.group.quaternion);
      const goal = a.goal.clone().lerp(b.goal, alpha);
      const orientation = a.orientation.clone().slerp(b.orientation, alpha);
      if (a.orientation.angleTo(b.orientation) > 1e-6) {
        seatSole(foot, goal, orientation, b.patch.anchor.y + 0.12);
      }
      const pole = a.pole && b.pole ? a.pole.clone().lerp(b.pole, alpha) : null;
      solve(foot, ahead, left, goal, orientation, pole, undefined, b.relaxed);
      foot.thigh.updateWorldMatrix(false, true);
    }
  }
}
