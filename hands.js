import { Vector3, Quaternion, MathUtils, Matrix4 } from 'three';
import { up, below, clearBend } from './terrain.js';

const { lerp, smoothstep, clamp } = MathUtils;
const v = () => new Vector3();
const pos = (bone) => bone.getWorldPosition(v());
const world = (bone) => bone.getWorldQuaternion(new Quaternion());
const inverse = (q) => q.clone().invert();
const turn = (axis, angle) => new Quaternion().setFromAxisAngle(axis, angle);
const between = (from, to) => new Quaternion().setFromUnitVectors(from, to);
const unit = (n) => clamp(n, 0, 1);
const digits = ['Index', 'Middle', 'Ring', 'Pinky', 'Thumb'];
const down = new Vector3(0, -1, 0);

function orient(bone, q) {
  bone.quaternion.copy(world(bone.parent).invert()).multiply(q);
  bone.updateWorldMatrix(false, false);
}

// Z runs from the wrist to the knuckles, Y points out of the palm. Measure
// both hands independently because their joint axes and bind curls differ.
function frame(forward, normal) {
  const x = normal.clone().cross(forward).normalize();
  return new Quaternion().setFromRotationMatrix(
    new Matrix4().makeBasis(x, forward.clone().cross(x), forward)
  );
}

export class Hand {
  constructor(bones, side) {
    this.side = side;
    this.sign = side === 'Left' ? 1 : -1;
    this.shoulder = bones[side + 'Arm'];
    this.elbow = bones[side + 'ForeArm'];
    const get = (suffix) => bones[side + 'Hand' + suffix];
    this.wrist = get('');
    this.bind = world(this.wrist);
    this.neutral = this.wrist.quaternion.clone();
    this.lowerBind = world(this.elbow);
    this.forearm = pos(this.wrist).sub(pos(this.elbow));
    this.upperLength = pos(this.elbow).distanceTo(pos(this.shoulder));
    this.lowerLength = this.forearm.length();
    this.upperAxis = this.elbow.position.clone().normalize();
    this.lowerAxis = this.wrist.position.clone().normalize();
    this.forearm.normalize();
    const z = pos(get('Middle1'))
      .lerp(pos(get('Ring1')), 0.5)
      .sub(pos(this.wrist))
      .normalize();
    const n = z
      .clone()
      .cross(pos(get('Index1')).sub(pos(get('Pinky1'))))
      .normalize()
      .multiplyScalar(this.sign);
    const across = n.clone().cross(z).multiplyScalar(this.sign);
    this.forward = z;
    this.normal = n;
    this.across = across;
    this.toWrist = inverse(frame(z, n)).multiply(this.bind);
    this.flexAxis = z.clone().cross(n).applyQuaternion(inverse(this.bind));
    this.rollAxis = z.clone().applyQuaternion(inverse(this.bind));

    // Store a straight reference for each phalanx. From there, joint angles
    // are measured relative to the preceding phalanx, including at the DIP.
    this.chains = digits.map((name) => {
      let parent = this.bind;
      return [1, 2, 3].map((i) => {
        const bone = get(name + i);
        const ray = pos(get(name + (i + 1)))
          .sub(pos(bone))
          .normalize();
        const straight = between(ray, z).multiply(world(bone));
        const local = inverse(parent);
        const joint = {
          bone,
          end: get(name + (i + 1)),
          zero: local.clone().multiply(straight),
          flex: z.clone().cross(n).applyQuaternion(local),
          fan: z.clone().cross(across).applyQuaternion(local),
          ray,
          bind: world(bone),
        };
        parent = straight;
        return joint;
      });
    });
    this.joints = this.chains.flat().map((j) => j.bone);
    this.reset();
  }

  reset() {
    this.grip = null;
    this.spread = 0;
    this.thumb = 0;
    this.support = 0;
    this.brace = 0;
    this.previousArm = null;
  }

  // The thumb opposes the other fingers. The basal joint swings across the
  // palm and the two distal joints curl around the outside of the index.
  poseThumb(t, open, flat) {
    const opposition = this.thumb;
    const wave = 0.035 * Math.sin(t * 2.7 + this.sign);
    const targets = [
      [0.42 + open * 0.24, 0.37 + wave, 0.85],
      [0.23 + open * 0.2, 0.12 + wave, 0.98],
      [0.12 + open * 0.21, 0.1 - wave, 0.99],
    ];
    const folded = [
      [0.59, 0.77, 0.35],
      [0.12, 0.77, 0.66],
      [-0.88, 0.06, 0.51],
    ];
    let parent = this.bind;
    this.chains[4].forEach((j, i) => {
      // Delay the thumb tip until the fingers have made room for it.
      const fold = i === 2 ? smoothstep(opposition, 0.51, 0.98) : opposition;
      const vec = new Vector3(...targets[i]).lerp(new Vector3(...folded[i]), fold);
      vec.lerp(new Vector3(0.76 - i * 0.14, i === 0 ? -0.35 : 0.08, 0.66 + i * 0.1), flat);
      const dir = this.across
        .clone()
        .multiplyScalar(vec.x)
        .addScaledVector(this.normal, vec.y)
        .addScaledVector(this.forward, vec.z)
        .normalize();
      const q = between(j.ray, dir).multiply(j.bind);
      j.bone.quaternion.copy(inverse(parent)).multiply(q);
      parent = q;
    });
  }

  fingers(s, grip, spread, flat = 0) {
    const t = s.time;
    // Flexion closes more slowly than a reflex opening. Only fixed simulation
    // samples update these values, so seeking and render interpolation agree.
    const blend = 1 - Math.exp(-s.dt * (grip < this.grip ? 29 : 13));
    this.grip = lerp(this.grip ?? grip, grip, blend);
    this.spread = lerp(this.spread, spread, 1 - Math.exp(-s.dt * 21));
    this.thumb = lerp(
      this.thumb,
      unit(this.grip * 1.12 - 0.09 + 0.045 * Math.sin(t * 2 + this.sign)),
      1 - Math.exp(-s.dt * 16)
    );
    const fan = lerp(this.spread, 0.86, flat);
    for (let i = 0; i < 4; i++) {
      const ripple = 0.02 * Math.sin(t * (2.5 + i * 0.22) + i * 1.34 + this.sign);
      const close = this.grip + 0.125 * smoothstep(this.grip, 0.58, 0.88);
      const c = unit(close + (i - 1.3) * 0.043 * Math.sin(close * Math.PI) + ripple) * (1 - flat);
      const splay = [0.205, 0.05, -0.092, -0.29][i] * fan * (1 - c);
      const bends = [1.16 * c, 1.64 * c, 0.96 * c];
      this.chains[i].forEach((j, k) => {
        j.bone.quaternion
          .copy(turn(j.fan, k === 0 ? splay : 0))
          .multiply(turn(j.flex, bends[k]))
          .multiply(j.zero);
      });
    }
    this.poseThumb(t, fan, flat);
  }

  swing(s) {
    this.support = this.brace = 0;
    const stride = this.sign * Math.sin(2 * Math.PI * s.phase) * s.active;
    const effort = unit(s.run * 0.87 + s.brace * 0.69);
    const wave = Math.sin(s.time * 2.15 + this.sign);
    const grip = unit(0.235 + 0.036 * wave + effort * 0.765 + stride * 0.059);
    const balance = unit(s.recovery + 0.32 * s.imbalance);
    this.fingers(s, lerp(grip, 0.08, balance), lerp(0.18, 0.91, balance));
    this.wrist.quaternion
      .multiply(turn(this.flexAxis, 0.045 * wave + 0.088 * stride - 0.08 * balance))
      .multiply(turn(this.rollAxis, this.sign * (0.058 * stride + 0.125 * effort + 0.034 * wave)));
    this.wrist.updateWorldMatrix(true, true);
    this.previousArm = null;
  }

  // Rotate the forearm about the elbow-wrist axis to carry pronation.
  // This distributes twist through the sleeve without moving the wrist.
  alignPalm(target, weight) {
    const current = world(this.wrist);
    const desired = current.clone().slerp(target, weight);
    const axis = pos(this.wrist).sub(pos(this.elbow)).normalize();
    const delta = desired.clone().multiply(inverse(this.bind));
    const lower = between(this.forearm.clone().applyQuaternion(delta), axis)
      .multiply(delta)
      .multiply(this.lowerBind);
    const prior = world(this.elbow);
    orient(this.elbow, prior.slerp(lower, weight));
    orient(this.wrist, desired);
  }

  palm(direction) {
    // A small pitch puts the thinner finger pads level with the palm heel.
    return frame(direction.clone().setY(-0.05).normalize(), down).multiply(this.toWrist);
  }

  captureLanding() {
    this.plant = null;
    this.landedWrist = world(this.wrist);
    this.start = pos(this.wrist);
    this.startElbow = pos(this.elbow);
  }

  // Blend heading and roll separately. A direct quaternion blend from a
  // supinated landing can swing the fingertips through the ground.
  approachPalm(direction, weight) {
    const basis = this.landedWrist.clone().multiply(inverse(this.bind));
    const z = this.forward.clone().applyQuaternion(basis);
    const normal = this.normal.clone().applyQuaternion(basis);
    const roll = Math.atan2(z.dot(down.clone().cross(normal)), down.dot(normal));
    const yaw = Math.atan2(z.x, z.z);
    const delta = Math.atan2(direction.x, direction.z) - yaw;
    const angle = yaw + weight * Math.atan2(Math.sin(delta), Math.cos(delta));
    const pitch = lerp(Math.asin(clamp(z.y, -1, 1)), -Math.atan(0.05), weight);
    const axis = new Vector3(
      Math.sin(angle) * Math.cos(pitch),
      Math.sin(pitch),
      Math.cos(angle) * Math.cos(pitch)
    );
    const n = down.clone().applyAxisAngle(axis, roll * (1 - weight));
    return frame(axis, n).multiply(this.toWrist);
  }

  // Slerp can pick the other half-turn as a tumbling arm crosses 180°.
  // Transport the last roll onto the current forearm axis and limit the
  // twist. This keeps the wrist endpoint fixed as the elbow moves.
  stabilize(dt, rising) {
    let upper = world(this.shoulder),
      lower = world(this.elbow),
      wrist = world(this.wrist);
    if (this.previousArm) {
      const last = this.previousArm;
      const transport = (prior, next, axis) => {
        const from = axis.clone().applyQuaternion(prior);
        const to = axis.clone().applyQuaternion(next);
        const swing = between(from, to);
        const aligned = swing.multiply(prior).rotateTowards(next, 15 * dt);
        // A cap on swing should never pull a planted palm off its anchor.
        return rising && this.support < 0.98 ? prior.clone().rotateTowards(aligned, 20 * dt) : aligned;
      };
      if (rising) {
        upper = transport(last.upper, upper, this.upperAxis);
        orient(this.shoulder, upper);
      }
      lower = transport(last.lower, lower, this.lowerAxis);
      wrist = last.wrist.rotateTowards(wrist, (rising ? 19 : 28) * dt);
      orient(this.elbow, lower);
      orient(this.wrist, wrist);
    }
    this.previousArm = { upper, lower, wrist };
  }

  fall(s, reflexes) {
    this.support = 0;
    const wrist = pos(this.wrist);
    const ground = s.terrain ? below(wrist) : null;
    const height = wrist.y - (ground?.y ?? 0);
    const limb = reflexes.limbs[this.sign === 1 ? 0 : 1];
    const shield = smoothstep(-this.sign * reflexes.direction.dot(s.left), 0.34, 0.89);
    const age = reflexes.groundTime === null ? 0 : reflexes.time - reflexes.groundTime;
    const active = 1 - smoothstep(age, 0.055, 0.38);
    const touch = s.fall.contacts.includes(limb.hand.key);
    const reach = active * (1 - shield);
    const near = 1 - smoothstep(height, 0.18, 0.56);
    const brace = reach * near;
    this.brace = lerp(this.brace, brace, 1 - Math.exp(-s.dt * 42));
    if (this.brace > 0.001) {
      // The physics capsule guides the reach. Resolve its free roll using
      // the palm plane, so the pad faces the floor before a hand lands.
      const aim = limb.hand.ray
        .clone()
        .setY(0)
        .addScaledVector(reflexes.direction, 0.42)
        .addScaledVector(s.left, 0.15 * this.sign)
        .normalize();
      // The collision capsule is thicker than the palm. Bring the visible
      // pad onto the same plane while the arm bears the impact.
      const place = this.brace * (1 - smoothstep(height, 0.05, 0.14));
      if (place > 0) {
        const pole = pos(this.elbow).sub(pos(this.shoulder)).normalize();
        this.supportArm(wrist.clone().setY((ground?.y ?? 0) + 0.026), pole, place);
      }
      const palm = this.palm(aim);
      if (ground) palm.premultiply(between(up, ground.normal));
      this.alignPalm(palm, this.brace);
    }
    const flat = Math.max(this.brace, touch ? 0.76 : 0);
    this.fingers(s, lerp(0.26, 0.045, reach), lerp(0.27, 0.98, reach), flat);
    this.stabilize(s.dt, false);
  }

  // Two-link solve with a backward, slightly flared elbow pole. This lets
  // the shoulders travel while the whole hand stays fixed on the floor.
  supportArm(target, pole, weight, swivel, terrain = false) {
    const root = pos(this.shoulder);
    const elbow = pos(this.elbow);
    const wrist = pos(this.wrist);
    const axis = wrist.clone().lerp(target, weight).sub(root);
    const a = this.upperLength,
      b = this.lowerLength;
    const d = clamp(axis.length(), 0.125, a + b - 0.002);
    axis.normalize();
    const along = (a * a - b * b + d * d) / (2 * d);
    const height = Math.sqrt(Math.max(0, a * a - along * along));
    const bend = elbow.clone().sub(root).normalize().lerp(pole, weight);
    bend.addScaledVector(axis, -bend.dot(axis)).normalize();
    if (swivel && this.previousArm) {
      // The pole becomes ambiguous when a folded elbow changes sides.
      // Limit its swivel around the reach line without moving the hand.
      const prior = this.upperAxis.clone().applyQuaternion(this.previousArm.upper);
      prior.addScaledVector(axis, -prior.dot(axis)).normalize();
      const angle = Math.atan2(axis.dot(prior.clone().cross(bend)), prior.dot(bend));
      bend.copy(prior).applyAxisAngle(axis, clamp(angle, -swivel, swivel));
    }
    if (terrain) clearBend(root.clone().addScaledVector(axis, along), axis, height, bend, 0.077, this.sign);
    const goal = axis.clone().multiplyScalar(along).addScaledVector(bend, height);
    const upper = between(elbow.sub(root).normalize(), goal.clone().normalize());
    orient(this.shoulder, upper.multiply(world(this.shoulder)));
    const lower = between(
      pos(this.wrist).sub(pos(this.elbow)).normalize(),
      axis.multiplyScalar(d).sub(goal).normalize()
    );
    orient(this.elbow, lower.multiply(world(this.elbow)));
  }

  // Fit the ground at the heel of the palm and at the pads, not at the
  // wrist joint. Cache the resulting frame until this hand is unloaded.
  palmPlant(origin, spot, direction, sit) {
    let best;
    for (const turn of [0, 0.55, -0.45, 0.95, 1.35]) {
      const axis = direction.clone().applyAxisAngle(up, turn * this.sign);
      for (const reach of [0, -0.055, 0.055, -0.11, 0.11, -0.16, 0.16]) {
        const target = spot.clone().addScaledVector(direction, reach);
        const fit = this.fitPalm(origin, target, axis, sit);
        const cost =
          Math.abs(reach) +
          Math.abs(turn) * 0.07 +
          Math.max(0, Math.abs(fit.hit.y - origin.y) - 0.07) +
          8 * Math.max(0, fit.error - 0.009);
        if (!best || cost < best.cost) best = { ...fit, cost, axis };
        if (cost === 0) return best;
      }
    }
    return best;
  }

  fitPalm(origin, target, direction, sit) {
    const lateral = new Vector3(direction.z, 0, -direction.x);
    const pad = (z, x = 0) =>
      below(target.clone().setY(origin.y).addScaledVector(direction, z).addScaledVector(lateral, x), 0.23);
    const hit = pad(0.055);
    const grade = MathUtils.clamp((pad(0.19).y - hit.y) / 0.135, -0.7, 0.7);
    const cross = MathUtils.clamp((pad(0.098, 0.035).y - pad(0.098, -0.035).y) / 0.07, -0.7, 0.7);
    hit.normal = up.clone().addScaledVector(direction, -grade).addScaledVector(lateral, -cross).normalize();
    hit.y -= grade * 0.055;
    let error = 0;
    for (const z of [-0.015, 0.05, 0.115, 0.165, 0.205]) {
      for (const x of [-0.073, 0, 0.073]) {
        const diff = pad(z, x).y - (hit.y + grade * z + cross * x);
        error = Math.max(error, Math.abs(diff));
      }
    }
    target.setY(hit.y).addScaledVector(hit.normal, sit ? 0.028 : 0.025);
    return { hit, target, error };
  }

  planSupport(s, origin, sit) {
    const direction = s.forward
      .clone()
      .addScaledVector(s.left, this.sign * (sit ? 0.6 : 0.12))
      .normalize();
    const spot = origin
      .clone()
      .addScaledVector(s.left, this.sign * (sit ? 0.177 : 0.19) - (sit ? 0 : 0.05))
      .addScaledVector(s.forward, sit ? (s.terrain ? -0.095 : -0.163) : 0.254)
      .setY(0.024);
    if (!s.terrain) return { target: spot, axis: direction };
    const fit = this.palmPlant(origin, spot, direction, sit);
    if (fit.error <= 0.042 && Math.abs(fit.hit.y - origin.y) <= 0.21) return fit;
    // At a split surface use a fixed plane beside the hips. Don't chase
    // the bevel or reach down a cliff with the supporting arm.
    return {
      target: spot.setY(origin.y + (sit ? 0.028 : 0.025)),
      axis: direction,
      hit: { y: origin.y, normal: up },
      error: fit.error,
      relaxed: true,
    };
  }

  rise(s, origin, sit, prep) {
    const t = s.fall.rise;
    const plant = sit ? (s.terrain ? 0.172 : 0.215) : prep * 0.88;
    const release = s.terrain ? (sit ? 0.315 : 0.41) : sit ? 0.31 : prep + 0.067;
    const approach = smoothstep(t, 0.025, plant);
    const ease = 1 - smoothstep(t, release, release + 0.14);
    this.plant ??= this.planSupport(s, origin, sit);
    const { target, hit, axis: direction } = this.plant;
    const constrained = s.terrain && !s.fall.assisted;
    if (hit && constrained && this.plant.ledge == null) {
      let ledge = below(origin).id !== hit.id ? Math.abs(hit.y - origin.y) : 0;
      for (let i = 0; i < 12; i++) {
        const rim = below(
          target.clone().addScaledVector(direction.clone().applyAxisAngle(up, (i * Math.PI) / 6), 0.25),
          0.21
        );
        if (rim.id !== hit.id) ledge = Math.max(ledge, rim.y - hit.y);
      }
      this.plant.ledge = smoothstep(ledge, 0.08, 0.17) * 0.18;
    }
    const ledge = this.plant?.ledge ?? 0;
    const tilt = hit ? between(up, hit.normal) : new Quaternion();
    this.surface = hit;
    const extension = pos(this.shoulder).distanceTo(target) - this.upperLength - this.lowerLength;
    this.support = approach * ease * (1 - smoothstep(extension, -0.01, 0.115));
    // The push-up clip holds the same extended wrist after lift-off.
    // Unload toward the natural hand/forearm angle as the arm swings free.
    const unload = smoothstep(t, plant, release) * (1 - smoothstep(t, 0.74, 0.98));
    this.wrist.quaternion.slerp(this.neutral, 0.81 * unload);
    const flat = approach * (1 - smoothstep(t, release + 0.025, release + 0.16));
    if (t < release + 0.2) {
      const pole = s.left
        .clone()
        .multiplyScalar(this.sign * (s.terrain ? 1.1 : 0.68))
        .addScaledVector(s.forward, -1)
        .normalize();
      if (s.terrain) pole.y += 0.55;
      if (t < plant) {
        const path = this.start.clone().lerp(target, approach);
        const lift = Math.sin(approach * Math.PI);
        path.y += (0.078 + ledge) * lift;
        // Sweep across the front of the shoulder if the arm was trapped
        // across the body. Passing through that socket would invert the elbow.
        const across = this.sign * this.start.clone().sub(origin).dot(s.left);
        path.addScaledVector(s.forward, lift * 0.15 * (1 - smoothstep(across, -0.1, 0.12)));
        const bend = this.startElbow
          .clone()
          .sub(pos(this.shoulder))
          .normalize()
          .lerp(pole, smoothstep(approach, 0, 0.76))
          .normalize();
        this.supportArm(path, bend, 1, s.dt * 13, constrained);
        // Take one continuous path from the actual landing, even when the
        // recorded wrist rolls through the opposite direction mid-blend.
        const q = this.approachPalm(direction, approach);
        if (hit) q.premultiply(new Quaternion().slerp(tilt, approach));
        orient(this.wrist, q);
        this.alignPalm(q, approach);
      } else {
        if (s.terrain) {
          // Lift clear before blending into the recorded arm swing. A
          // wrist in the source clip may be below the local hillside.
          const free = smoothstep(t, release, release + 0.2);
          const path = target.clone().lerp(pos(this.wrist), free);
          const lift = (0.12 + ledge) * Math.sin(Math.PI * free);
          const ground = constrained ? below(path.clone().setY(hit.y), 0.18) : hit;
          path.y = Math.max(path.y + lift, lerp(target.y, ground.y + 0.185 + ledge, free));
          const natural = pos(this.elbow).sub(pos(this.shoulder)).normalize();
          pole.lerp(natural, smoothstep(free, 0.28, 1)).normalize();
          this.supportArm(path, pole, 1, s.dt * 9, constrained);
        } else if (this.support > 0) this.supportArm(target, pole, this.support, s.dt * 13);
        // Peel off the floor from heel to fingertips as weight returns to
        // the feet. Keep the palm facing down until the fingers can clear.
        const peel = 1 - smoothstep(pos(this.wrist).y - (hit?.y ?? 0) - ledge, hit ? 0.115 : 0.045, 0.255);
        this.alignPalm(
          this.palm(direction).premultiply(tilt),
          s.terrain ? Math.max(this.support, peel) : Math.max(this.support, peel * ease)
        );
      }
    }
    this.fingers(s, lerp(0.265, 0.045, flat), lerp(0.27, 0.85, flat), flat);
    this.stabilize(s.dt, true);
  }
}
