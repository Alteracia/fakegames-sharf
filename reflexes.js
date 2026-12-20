import { Vector3, MathUtils } from 'three';
import { MASS } from './forces.js';
import { below, surfaceAt, footprint } from './terrain.js';

const { smoothstep, clamp, lerp } = MathUtils;
const UP = new Vector3(0, 1, 0);
const FORWARD = new Vector3(0, 0, 1);
const sides = ['Left', 'Right'];
const horizontal = (v) => v.clone().setY(0);
const down = () => new Vector3(0, -1, 0);
const normals = Array.from(
  { length: 16 },
  (_, i) => new Vector3(Math.sin((i * Math.PI) / 8), 0, Math.cos((i * Math.PI) / 8))
);

// Approximate the convex hull of all supporting soles by its support planes.
// Each sole is a capsule, 94 mm wide and ~210 mm long. The smallest
// signed distance also rejects a step that lands far off to one side.
function supportMargin(boots, capture) {
  let margin = Infinity;
  for (const n of normals) {
    let edge = -Infinity;
    for (const boot of boots) {
      const radius = 0.047 + 0.058 * Math.abs(boot.ray.dot(n));
      edge = Math.max(edge, boot.center.dot(n) + radius);
    }
    margin = Math.min(margin, edge - capture.dot(n));
  }
  return margin;
}

// Every actuator is an internal joint couple. Only air, gravity and collision
// impulses can change the momentum of the whole ragdoll.
export class Reflexes {
  constructor(doll, s) {
    this.doll = doll;
    this.time = 0;
    this.direction = s.fall.direction.clone();
    this.initial = s.fall.direction.clone();
    this.chest = this.part('Spine2');
    this.spine = this.part('Spine');
    this.head = this.part('Neck');
    this.hips = this.part('Hips');
    this.limbs = sides.map((side, i) => ({
      side,
      sign: i ? -1 : 1,
      arm: this.part(side + 'Arm'),
      elbow: this.part(side + 'ForeArm'),
      hand: this.part(side + 'Hand'),
      thigh: this.part(side + 'UpLeg'),
      knee: this.part(side + 'Leg'),
      boot: this.part(side + 'Foot'),
      planted: s.body?.feet[i]?.lift < 0.008,
      contact: null,
    }));
    // Prefer a free foot, then the leg with room to step downwind.
    const score = (l) => (l.planted ? 0 : 0.65) + l.sign * this.direction.dot(s.left) - l.boot.center.y * 1.6;
    this.lead = score(this.limbs[0]) > score(this.limbs[1]) ? this.limbs[0] : this.limbs[1];
    this.forward = s.forward.clone();
    this.left = s.left.clone();
    this.stable = 0;
    this.groundTime = null;
  }

  part(key) {
    return this.doll.byName.get(key);
  }

  couple(p, torque, limit) {
    torque.clampLength(0, limit).multiplyScalar(this.activation);
    p.body.applyTorque(this.doll.vector(torque));
    p.parentPart.body.applyTorque(this.doll.vector(torque.negate()));
  }

  // Bounded proportional/derivative control on the two swing axes. The
  // gains are Nm/rad and Nm·s/rad. Twist about the limb stays free.
  point(p, ray, target, kp, kd, max, follow = 0) {
    const axis = ray.clone().cross(target);
    const angle = Math.atan2(axis.length(), ray.dot(target));
    const rate = p.spin.clone().addScaledVector(p.parentPart.spin, -follow);
    rate.addScaledVector(ray, -rate.dot(ray));
    this.couple(p, axis.setLength(kp * angle).addScaledVector(rate, -kd), max);
  }

  bend(p, angle, kp, kd, max) {
    const parent = p.parentPart;
    const axis = p.hinge.clone().applyQuaternion(parent.q);
    const flex = Math.atan2(axis.dot(parent.ray.clone().cross(p.ray)), parent.ray.dot(p.ray));
    const speed = p.spin.clone().sub(parent.spin).dot(axis);
    this.couple(p, axis.multiplyScalar(kp * (angle - flex) - kd * speed), max);
  }

  // A recoverable tip gets a long step. If the body is moving too fast
  // to plant, soften the hips and draw the knees up to avoid vaulting.
  legs(l, load, protect) {
    const lead = l === this.lead;
    const plant = lead ? 1 : -0.23;
    const step = this.direction.clone().multiplyScalar(plant * (0.43 - 0.18 * load));
    step.addScaledVector(this.left, l.sign * 0.095);
    const time = l.touchdown === undefined ? 0.18 : clamp(0.1 + l.touchdown, 0.12, 0.22);
    const lift = lead ? Math.sin(Math.PI * clamp(this.time / time, 0, 1)) : 0;
    const reach = step.setY(-0.68 + 0.12 * lift).normalize();
    const fold = down()
      .addScaledVector(this.forward, 0.67)
      .addScaledVector(this.left, l.sign * 0.19)
      .normalize();
    reach.lerp(fold, protect * 0.79).normalize();
    const line = l.boot.joint.clone().sub(l.thigh.joint).normalize();
    this.point(l.thigh, line, reach, 156 - 116 * protect, 10 - 7 * protect, 75 - 52 * protect);
    this.bend(l.knee, lerp(0.31 + 0.48 * lift, 1.63, protect), 98, 5.1, 54);
    this.point(l.boot, l.boot.ray, this.forward, 26, 0.95, 16);
  }

  arms(l, front, side, load, urgent) {
    const near = side * l.sign;
    const shield = smoothstep(-near, 0.34, 0.89);
    const sideReach = smoothstep(near, 0.12, 0.9);
    const back = smoothstep(-front, 0.18, 0.87);
    const aim = this.direction.clone().multiplyScalar(0.97 - 0.52 * urgent);
    aim.addScaledVector(this.left, l.sign * (0.3 + 0.44 * back + 0.08 * sideReach));
    aim.y = -0.33 - 0.52 * urgent;
    aim.normalize();
    // The upper arm on the uphill side wraps toward the temple while the
    // downhill palm looks for support. Reach with two arms on a forward fall.
    const guard = this.head.center
      .clone()
      .sub(l.arm.joint)
      .addScaledVector(this.left, l.sign * 0.16)
      .addScaledVector(this.forward, 0.14)
      .normalize();
    const spread = down()
      .addScaledVector(this.left, l.sign * 1.8)
      .addScaledVector(this.direction, 0.45)
      .normalize();
    const commit = smoothstep(Math.max(load, urgent, this.time * 2.7), 0.15, 0.69);
    aim.lerp(guard, shield).normalize();
    spread.lerp(aim, commit).normalize();
    const armLine = l.hand.joint.clone().sub(l.arm.joint).normalize();
    // Let each elbow give independently as its hand or forearm takes load.
    const yieldArm = l.contact === null ? 0 : smoothstep(this.time - l.contact, 0, 0.105);
    const strength = 1 - 0.55 * yieldArm;
    this.point(l.arm, armLine, spread, 96 * strength, 3.8, 38 * strength);
    this.bend(l.elbow, lerp(0.24 + yieldArm * 0.85, 1.62, shield), 35 * strength, 1.42, 22 * strength);
    const palm = spread.clone().addScaledVector(this.left, l.sign * 0.29);
    palm.y *= 0.42;
    this.point(l.hand, l.hand.ray, palm.normalize(), 4.3, 0.16, 3.2);
  }

  drive(s, dt) {
    this.time += dt;
    const f = s.fall;
    const age = this.groundTime === null ? 0 : this.time - this.groundTime;
    this.activation = smoothstep(this.time, 0, 0.046) * (1 - smoothstep(age, 0.045, 0.34));
    if (!this.activation) {
      f.reflex = 'Settling';
      return;
    }
    const massVelocity = new Vector3();
    for (const p of this.doll.parts) {
      massVelocity.addScaledVector(p.velocity, p.mass / MASS);
    }
    // Blend near-term head travel and body momentum with a bias toward
    // the original tipping direction. Freeze the response once grounded.
    const predicted = horizontal(this.head.velocity)
      .multiplyScalar(0.13)
      .addScaledVector(horizontal(massVelocity), 0.12)
      .addScaledVector(s.wind, 0.008)
      .addScaledVector(this.initial, 0.35);
    if (this.groundTime === null)
      this.direction.lerp(predicted.normalize(), 1 - Math.exp(-11 * dt)).normalize();
    const front = this.direction.dot(this.forward),
      side = this.direction.dot(this.left);
    const load = smoothstep(s.windForce / (MASS * 9.81), 0.63, 2.1);
    // Ballistic time to contact from the moving head collider. Re-evaluate
    // during the fall, since a planted boot or palm changes this trajectory.
    const h = Math.max(0, this.head.center.y - this.head.radius);
    const vy = this.head.velocity.y;
    let tHit = (vy + Math.sqrt(vy * vy + 19.62 * h)) / 9.81;
    if (s.terrain) {
      const impact = (part) => {
        const p = part.center,
          v = part.velocity;
        let last = p.y;
        for (let t = 0; t <= 0.7; t += 0.025) {
          const y = p.y + v.y * t - 4.905 * t * t;
          const hit = surfaceAt(p.x + v.x * t, p.z + v.z * t, last + part.radius);
          if (hit && y <= hit.y + part.radius) return t;
          last = y;
        }
        return 0.725;
      };
      tHit = impact(this.head);
      for (const l of this.limbs) {
        l.impact = impact(l.hand);
        l.touchdown = impact(l.boot);
      }
    }
    const urgent = 1 - smoothstep(tHit, 0.075, 0.36);
    const topple = smoothstep(horizontal(massVelocity).length(), 1.15, 3.25);
    const protect = Math.max(urgent, load * 0.78, topple);
    const chestUp = UP.clone().applyQuaternion(this.chest.basis);
    const facing = FORWARD.clone().applyQuaternion(this.chest.basis);
    const away = this.direction.clone().multiplyScalar(-0.42);
    const upright = UP.clone().add(away).normalize();
    const curl = clamp(0.22 - 0.38 * front, 0.08, 0.55) * protect;
    const bodyTarget = UP.clone()
      .applyQuaternion(this.hips.basis)
      .addScaledVector(facing, curl)
      .lerp(upright, 0.72 * (1 - protect))
      .normalize();
    this.point(this.spine, this.spine.ray, bodyTarget, 118, 7.8, 46, 0.45);
    this.point(this.chest, chestUp, bodyTarget, 91, 5, 39, 0.55);
    // Flex toward the chest when falling backwards. On a forward impact
    // lift the face away from the floor and behind the bracing palms.
    const chin = chestUp
      .clone()
      .addScaledVector(facing, 0.72 - 1.1 * Math.max(0, front))
      .addScaledVector(this.direction, -0.34)
      .addScaledVector(UP, 0.58 + urgent * 0.8)
      .normalize();
    this.point(this.head, this.head.ray, chin, 113, 7.2, 35, 0.42);
    for (const limb of this.limbs) {
      this.legs(limb, load, protect);
      this.arms(
        limb,
        front,
        side,
        load,
        s.terrain ? Math.max(urgent, 1 - smoothstep(limb.impact, 0.03, 0.23)) : urgent
      );
    }
    f.reflex =
      this.groundTime !== null
        ? 'Tuck'
        : this.limbs.some((l) => l.contact !== null)
          ? 'Cushion'
          : Math.max(load, urgent, topple) < 0.37
            ? 'Catch step'
            : Math.abs(side) > 0.56
              ? side > 0
                ? 'Left brace'
                : 'Right brace'
              : front < 0
                ? 'Chin tuck'
                : 'Reach';
    f.headTime = this.groundTime === null ? tHit : null;
  }

  observe(s, dt) {
    const f = s.fall;
    if (f.contacts.includes(this.head.key)) f.headContactTime ??= this.time;
    if (this.groundTime !== null) return;
    for (const l of this.limbs) {
      if (f.contacts.includes(l.hand.key) || f.contacts.includes(l.elbow.key)) {
        l.contact ??= this.time;
        f.braceTime ??= this.time;
        f.firstBrace ??= f.contacts.includes(l.hand.key) ? l.hand.key : l.elbow.key;
      }
    }
    if (f.contacts.some((k) => /Neck|Spine|Hips|UpLeg/.test(k))) {
      this.groundTime = this.time;
      f.coreTime = this.time;
    }
    f.saved = false;
    f.saveMargin = null;
    if (this.groundTime !== null || f.braceTime !== undefined) return;
    this.checkStep(s, dt);
  }

  checkStep(s, dt) {
    const f = s.fall;
    // Require a foot to clear the floor before a new contact can save a step.
    const boots = [];
    let support = null;
    for (const l of this.limbs) {
      if (!f.contacts.includes(l.boot.key) || (s.terrain && !this.doll.supports.has(l.boot.key))) {
        if (l.boot.center.y - (s.terrain ? below(l.boot.center).y : 0) > 0.064) l.free = true;
        continue;
      }
      boots.push(l.boot);
      if (l.free && (!support || l.boot.center.dot(this.direction) > support.boot.center.dot(this.direction)))
        support = l;
    }
    if (support !== this.support) this.stable = 0;
    this.support = support;
    if (!support) return;
    const com = new Vector3(),
      velocity = new Vector3();
    for (const p of this.doll.parts) {
      com.addScaledVector(p.center, p.mass / MASS);
      velocity.addScaledVector(p.velocity, p.mass / MASS);
    }
    // Extrapolate one pendulum time constant. Allow 35 mm of ankle
    // correction and require 54 ms of continuous support under the load.
    const base = s.terrain ? this.doll.supports.get(support.boot.key).point.y : 0;
    const reach = horizontal(velocity).multiplyScalar(Math.sqrt(Math.max(0, com.y - base) / 9.81));
    f.saveMargin = supportMargin(boots, com.add(reach));
    if (s.terrain) {
      const points = boots.flatMap((b) => footprint(b.center, s.yaw, b.center.y + 0.07)?.points ?? []);
      if (!points.length) return;
      f.saveMargin = Math.min(...normals.map((n) => Math.max(...points.map((p) => p.dot(n))) - com.dot(n)));
    }
    const balanced =
      f.saveMargin > -0.035 &&
      this.hips.center.y - base > 0.6 &&
      this.chest.ray.y > 0.8 &&
      velocity.y > -1.25 &&
      s.windForce < 0.92 * MASS * 9.81 &&
      reach.length() < 0.31;
    this.stable = balanced ? this.stable + dt : 0;
    f.saved = this.stable >= 0.054;
  }
}
