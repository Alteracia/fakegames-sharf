import { Vector3, Quaternion, MathUtils } from 'three';
import { SEA, bed, sample, coord, N } from './environment-coast.js';

const { abs, sin, cos, hypot, atan2, PI, min, max } = Math;
const { clamp, smoothstep } = MathUtils;
const v = (x, y, z) => new Vector3(x, y, z);
const Y = v(0, 1, 0);
const MASS = 165;
export const STERN = -1.76, BOW = 1.94, MAST = 0.62, HEAD = 4.12;
// Local +Z points toward the bow. Each station flares out from the keel.
export function section(z) {
  const bow = max(0, z);
  const rise = 0.031 * z * z + 0.028 * bow * bow;
  return { width: 0.79 - 0.095 * z * z - 0.108 * bow * bow,
    bottom: -0.31 + rise, rim: 0.43 + rise * 0.7 };
}
export function hullPoint(z, t, side) {
  const { width, bottom, rim } = section(z);
  return v(side * width * (0.44 + 0.56 * Math.sqrt(t)), bottom + (rim - bottom) * t, z);
}

// The near edge of the distant scenery crosses sea level at radius 35 m.
// Only the collision grid needs this bank. Keep the existing wave field intact.
function outerBed(x, z) {
  return SEA + clamp((hypot(x, z) - 35) * 0.72, -3, 1.6);
}
function bottom(x, z) {
  return max(sample(bed, x, z), outerBed(x, z));
}
function installHull(boat, physics) {
  const grid = physics.A.HEAPF32.subarray(physics.grid / 4, physics.grid / 4 + bed.length);
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    const k = j * N + i;
    grid[k] = max(grid[k], outerBed(coord(i), coord(j)));
  }
  const shape = physics.keep(new physics.A.btConvexHullShape());
  for (let i = 0; i <= 10; i++) for (const t of [0, 0.22, 1]) for (const sign of [-1, 1]) {
    const p = hullPoint(STERN + i * (BOW - STERN) / 10, t, sign);
    shape.addPoint(physics.vector(p.x, p.y, p.z), true);
  }
  shape.setMargin(0.012);
  const body = physics.add(boat, MASS, shape);
  body.setDamping(0.04, 0.28);
  body.setFriction(0.6);
  body.setActivationState(4); // Disable sleeping while the water moves.
  return body;
}

const floats = [];
for (const z of [-1.4, -0.7, 0, 0.7, 1.4]) {
  const x = section(z).width * 0.72;
  for (const side of [-1, 1]) floats.push(v(side * x, 0, z));
}

export class Sailboat {
  constructor(sim) {
    this.sim = sim;
    const yaw = PI - sim.wind.bearing * PI / 180;
    // Begin on a tangent to the island, with a long clear reach downwind.
    this.center = v(26, 0, 9).applyAxisAngle(Y, yaw - PI);
    this.center.y = sim.surf.waves.at(this.center.x, this.center.z) + 0.05;
    this.rotation = new Quaternion().setFromAxisAngle(Y, yaw);
    this.velocity = v();
    this.spin = v();
    this.forward = v();
    this.right = v();
    this.up = v();
    this.axes();
    this.center.copy(this.clearWater(this.center, false));
    this.center.y = sim.surf.waves.at(this.center.x, this.center.z) + 0.05;
    this.heel = 0;
    this.immersion = 0;
    this.capsized = false;
    this.grounded = false;
    this.recovery = null;
    this.trim = 1.12;
    this.fill = 0;
    this.load = 0;
    this.sheetSide = 1;
    this.body = installHull(this, sim.physics);
  }
  axes() {
    this.forward.set(0, 0, 1).applyQuaternion(this.rotation);
    this.right.set(1, 0, 0).applyQuaternion(this.rotation);
    this.up.set(0, 1, 0).applyQuaternion(this.rotation);
    this.heel = atan2(this.right.y, this.up.y);
  }
  get speed() {
    return hypot(this.velocity.x, this.velocity.z);
  }
  // Search rings in increasing distance. Check both the hull footprint and
  // the arc swept by the mast on the side where the sail went down.
  clearWater(origin, sweep) {
    const f = v(this.forward.x, 0, this.forward.z).normalize();
    const r = v(f.z, 0, -f.x);
    const obstacles = [...this.sim.solids.filter(b => !b.soft && b.solid !== false), ...this.sim.fallenObstacles()];
    const p = v(), local = v();
    function clear(radius) {
      if (bottom(p.x, p.z) > p.y - radius) return false;
      for (const box of obstacles) {
        if (p.distanceToSquared(box.center) > (box.radius + radius) ** 2) continue;
        local.subVectors(p, box.center).applyQuaternion(box.inverse);
        if (abs(local.x) < box.half.x + radius && abs(local.y) < box.half.y + radius &&
            abs(local.z) < box.half.z + radius) return false;
      }
      return true;
    }
    const candidate = v();
    function safe() {
      for (let k = -4; k <= 4; k++) for (const side of [-1, 0, 1]) {
        const z = k * 0.41;
        p.copy(candidate).addScaledVector(f, z).addScaledVector(r, side * section(z).width * 0.72);
        if (!clear(0.6)) return false;
      }
      return true;
    }
    for (let ring = 0; ring <= 40; ring++) {
      const count = max(1, ring * 6);
      for (let i = 0; i < count; i++) {
        const a = i * 2 * PI / count;
        candidate.set(origin.x + 0.35 * ring * cos(a), SEA, origin.z + 0.35 * ring * sin(a));
        if (!safe()) continue;
        let blocked = false;
        for (let j = 0; j <= (sweep ? 12 : 0) && !blocked; j++) {
          const angle = j * this.heel / 12;
          for (let h = 0.4; h <= HEAD + 0.01; h += 0.24) {
            p.copy(candidate).addScaledVector(f, MAST).addScaledVector(r, -h * sin(angle));
            p.y += h * cos(angle);
            if (!clear(0.24)) { blocked = true; break; }
          }
        }
        if (!blocked) return candidate;
      }
    }
    return null;
  }
  recover() {
    if (!this.capsized || this.recovery) return false;
    const target = this.clearWater(this.center, true);
    if (!target) return false;
    const upright = new Quaternion().setFromAxisAngle(Y, atan2(this.forward.x, this.forward.z));
    this.recovery = { elapsed: 0, start: this.center.clone(), target, initial: this.rotation.clone(), upright };
    this.velocity.setScalar(0);
    this.spin.setScalar(0);
    this.sim.physics.world.removeRigidBody(this.body);
    return true;
  }
  rightBoat(dt) {
    const { physics, surf } = this.sim;
    const state = this.recovery;
    state.elapsed += dt;
    const t = state.elapsed / 1.65;
    const move = smoothstep(t, 0, 0.42);
    this.center.lerpVectors(state.start, state.target, move);
    const level = surf.waves.at(this.center.x, this.center.z);
    this.center.y += (level + 0.06 - this.center.y) * move;
    this.rotation.slerpQuaternions(state.initial, state.upright, smoothstep(t, 0.25, 1));
    this.axes();
    if (t < 1) return;
    this.body.setWorldTransform(physics.transform(this.center, this.rotation));
    this.body.setLinearVelocity(physics.vector(0, 0, 0));
    this.body.setAngularVelocity(physics.vector(0, 0, 0));
    physics.world.addRigidBody(this.body);
    this.body.activate();
    this.capsized = this.grounded = false;
    this.recovery = null;
    this.immersion = this.load = 0;
  }
  applyForces(dt) {
    if (this.recovery) return;
    const { sim, body, center, forward, right, up, velocity, spin, capsized } = this;
    const physics = sim.physics;
    const f = v(forward.x, 0, forward.z).normalize();
    const r = v(f.z, 0, -f.x);
    const arm = v(), point = v(), motion = v();
    let clearance = Infinity, wetRim = false;
    // Vertical springs at both chines respond to the velocity at each point.
    // Once rolled over, support the submerged side instead of righting it.
    for (const local of floats) {
      arm.copy(local).applyQuaternion(this.rotation);
      if (capsized) arm.copy(forward).multiplyScalar(local.z);
      point.copy(center).add(arm);
      const level = sim.surf.waves.at(point.x, point.z);
      const floor = bottom(point.x, point.z);
      clearance = min(clearance, level - floor);
      wetRim ||= point.y + up.y * 0.43 < level;
      if (level <= floor) continue;
      motion.crossVectors(spin, arm).add(velocity);
      const depth = level + (capsized ? 0.08 : 0.045) - point.y;
      const lift = clamp(9.81 + 43 * depth - 6.1 * motion.y, 0, 26);
      physics.arm.setValue(arm.x, arm.y, arm.z);
      body.applyForce(physics.vector(0, MASS * lift / floats.length, 0), physics.arm);
    }
    this.grounded = clearance < (this.grounded ? 0.55 : 0.38);
    if (!capsized) {
      this.immersion = wetRim && abs(this.heel) > 1.03 ? this.immersion + dt : 0;
      if (this.immersion > 0.1 || up.y < 0.1) {
        this.capsized = true;
        this.fallSide = Math.sign(this.heel) || 1;
      }
    }

    point.copy(center).addScaledVector(up, 2.0);
    const wind = sim.local(point);
    const speed = hypot(wind.x, wind.z);
    const cross = wind.dot(r), along = wind.dot(f);
    const drift = velocity.dot(r), ahead = velocity.dot(f);
    const apparent = cross - drift;
    const error = atan2(cross, along);
    const sheet = smoothstep(abs(error), 0, PI);
    if (abs(apparent) > 0.8) this.sheetSide = Math.sign(apparent);
    this.trim += (this.sheetSide * (1.12 - 1.01 * sheet) - this.trim) * (1 - Math.exp(-4 * dt));
    this.fill += ((capsized ? 0 : min(1, hypot(apparent, along - ahead) / 9)) - this.fill) * (1 - Math.exp(-5 * dt));

    // The compass only assists yaw. Crosswind still loads the sail above
    // the centre of mass and can roll the hull over during a hard turn.
    const authority = smoothstep(speed, 0, 6);
    const steer = capsized || this.grounded ? 0 : authority * clamp(error * 2, -1.24, 1.24);
    const yaw = 5.2 * (steer - spin.y);
    const rollRate = spin.dot(forward);
    const roll = capsized
      ? 6 * sin(this.fallSide * 1.67 - this.heel) - 2.6 * rollRate
      : -0.42 * rollRate;
    const torque = motion.copy(forward).multiplyScalar(roll).addScaledVector(Y, yaw).multiplyScalar(MASS);
    body.applyTorque(physics.vector(torque.x, torque.y, torque.z));

    this.load = min(1, this.load + dt * 1.35);
    const side = capsized || this.grounded ? 0 : this.load * clamp(0.0085 * apparent * abs(apparent), -7, 7);
    arm.copy(up).multiplyScalar(1.7);
    physics.arm.setValue(arm.x, arm.y, arm.z);
    body.applyForce(physics.vector(r.x * side * MASS, 0, r.z * side * MASS), physics.arm);

    const drive = capsized || this.grounded ? 0 : this.load * min(4.5, 0.017 * max(0, along - ahead) ** 2 + abs(side) * 0.25);
    const force = motion.copy(f).multiplyScalar(drive - ahead * ((capsized ? 2 : 0.52) + 0.21 * abs(ahead)))
      .addScaledVector(r, -drift * (2.9 + 0.5 * abs(drift)));
    if (this.grounded || capsized) {
      // A hard offshore gust acts at the hull when beached. Normal wind
      // cannot push a stranded boat up the beach.
      const outward = v(center.x, 0, center.z).normalize().multiplyScalar(center.length() > 27 ? -1 : 1);
      const launch = this.grounded && wind.dot(outward) > 18;
      force.addScaledVector(wind, launch ? 12 / speed : capsized ? 0.038 : 0.012);
      if (launch) force.y += 6;
    }
    force.multiplyScalar(MASS);
    body.applyCentralForce(physics.vector(force.x, force.y, force.z));
  }
  readMotion(dt) {
    if (this.recovery) return this.rightBoat(dt);
    const t = this.body.getWorldTransform(), p = t.getOrigin(), q = t.getRotation();
    const vel = this.body.getLinearVelocity(), w = this.body.getAngularVelocity();
    this.center.set(p.x(), p.y(), p.z());
    this.rotation.set(q.x(), q.y(), q.z(), q.w()).normalize();
    this.velocity.set(vel.x(), vel.y(), vel.z());
    this.spin.set(w.x(), w.y(), w.z());
    this.axes();
  }
}
