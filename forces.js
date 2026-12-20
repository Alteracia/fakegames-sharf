import { MathUtils } from 'three';
import { footprint, surfaceAt } from './terrain.js';

// SI units. Effective drag areas (Cd * projected area) for this stylized build.
// The rig supplies the heights and projected orientation from the last solved pose.
const gravity = 9.81;

export const MASS = 42,
  AIR_DENSITY = 1.225;
const { clamp } = MathUtils;
export const gustSpeed = (steady) => 26 + steady;

export function airflow(s, wind) {
  const u = wind.clone().sub(s.velocity);
  const speed = u.length();
  const frontal = Math.abs(u.dot(s.forward)) / (speed || 1);
  const p = s.body;
  const areas = [
    0.083,
    Math.hypot(0.255 * frontal, 0.172 * Math.sqrt(Math.max(0, 1 - frontal ** 2))),
    0.091 * (p?.spread ?? 1),
    0.141,
  ];
  const heights = p?.heights ?? [1.46, 1.067, 1.008, 0.46];
  // Body heights are relative to the pose origin. Crouching reduces the
  // projected silhouette, while translating the whole pose has no effect.
  const area = areas.reduce((sum, a) => sum + a, 0);
  const height = areas.reduce((sum, a, i) => sum + a * heights[i], 0) / area;
  const exposure = clamp(height / 0.94, 0.22, 1);
  const force = u.multiplyScalar(0.5 * AIR_DENSITY * area * exposure * speed);
  return { force, height, acceleration: force.clone().divideScalar(MASS) };
}

// A corrective step takes time. Freeze the available support and the swing leg
// at pulse onset, before the stumble animation can artificially widen the stance.
function stepWindow(s, axis) {
  const count = s.support.filter(Boolean).length;
  const front = axis.dot(s.forward);
  const side = Math.abs(axis.dot(s.left));
  const height = clamp(s.body ? s.body.com.y - s.position.y : 0.89, 0.51, 0.97);
  const inertia = MASS * (height ** 2 + 0.36 ** 2);
  const feet = s.body?.feet ?? [];
  let edge = count === 2 ? 0.11 : count ? 0.045 : 0;
  let arrival = count === 2 ? 0.2 : 0.32;
  if (feet.length) {
    edge = 0;
    for (const [i, foot] of feet.entries()) {
      if (s.support[i]) {
        const margin = foot.center.clone().sub(s.body.com).dot(axis);
        const length = Math.abs(foot.direction.dot(axis));
        const rim = 0.1 * length + 0.046 * Math.sqrt(Math.max(0, 1 - length ** 2));
        edge = Math.max(edge, margin + rim);
      } else {
        // A boot close to landing can take weight immediately. A high foot
        // must descend after a reaction delay, even for an emergency plant.
        const drop = Math.sqrt((2 * foot.lift) / (1.45 * gravity));
        arrival = Math.min(arrival, Math.max(0.15, Math.min(foot.arrival + 0.1, 0.16 + drop)));
      }
    }
  }
  // A backward or crossing step has less available travel than a forward step.
  const reach = 0.45 + 0.055 * front - 0.03 * side - 0.055 * (2 - count);
  return {
    axis,
    height,
    inertia,
    arrival,
    reach,
    edge: clamp(edge, 0, 0.21),
    elapsed: 0,
    velocity: 0,
    offset: 0,
  };
}

// Linearized inverted pendulum over the remaining support edge. Integrate the
// unbalanced moment until a new contact can arrest it or the step is out of reach.
export function checkBalance(s, pulse, flow, steady, dt) {
  if (s.terrain && !s.fall) return terrainBalance(s, flow, dt);
  if (!pulse || (s.fall && s.fall.rise < 0.24)) {
    s.attempt = null;
    s.capture = 0;
    s.reach = 0;
    return;
  }
  const moment = flow.force.clone().multiplyScalar(flow.height).addScaledVector(steady.force, -steady.height);
  if (!s.attempt || s.attempt.pulse !== pulse) {
    if (moment.lengthSq() < 1) return;
    s.attempt = { pulse, ...stepWindow(s, moment.clone().normalize()) };
  }
  const a = s.attempt;
  if (a.caught) {
    // A landing cannot save the character indefinitely if the new boot
    // slides. Integrate the part of the load beyond available traction.
    const slip = flow.acceleration.dot(a.axis) - 0.94 * gravity;
    a.slip = Math.max(0, (a.slip ?? 0) + slip * dt);
    if (a.slip * Math.sqrt(a.height / gravity) > a.reach) {
      s.knockDown(a.axis, a.slip / a.height);
    }
    return;
  }
  const torque = moment.dot(a.axis) + MASS * gravity * (a.offset - a.edge);
  a.velocity = Math.max(0, a.velocity + (torque * a.height * dt) / a.inertia);
  a.offset += a.velocity * dt;
  a.elapsed += dt;
  s.capture = a.offset + a.velocity * Math.sqrt(a.height / gravity);
  s.reach = a.reach;
  if (s.capture > a.reach) {
    s.knockDown(a.axis, a.velocity / a.height);
  } else if (a.elapsed + 1e-8 >= a.arrival && s.support.some(Boolean)) {
    a.caught = true;
  }
}

// Project only momentum that the intended stride cannot absorb. Treat a
// scheduled flight as ballistic motion until the next reachable touchdown.
function terrainBalance(s, flow, dt) {
  if (!s.body) return;
  const feet = s.body.feet,
    p = s.position;
  const patches = feet.filter((f, i) => s.support[i] && f.patch).map((f) => f.patch);
  const points = patches.flatMap((q) => q.points);
  const future = feet.filter((f, i) => !s.support[i] && f.target);
  const v = s.velocity,
    com = s.body.com;
  const height = clamp(com.y - p.y, 0.42, 1.08);
  const tau = Math.sqrt(height / gravity);
  const drift = v.clone().addScaledVector(s.forward, -Math.max(0, v.dot(s.forward)));
  const disturbance = flow.acceleration.clone().sub(s.load);
  // Wind and gravity about the loaded edge. A lean already contributes
  // to the measured COM offset, so do not apply a second bracing torque.
  const load = flow.acceleration
    .clone()
    .addScaledVector(s.load, -0.65)
    .multiplyScalar(flow.height / gravity);
  const imbalance = com
    .clone()
    .sub(p)
    .setY(0)
    .add(load)
    .addScaledVector(drift, tau)
    .addScaledVector(s.sway, 0.12);
  const axis = imbalance.clone().normalize();
  const support = points.length ? Math.max(...points.map((q) => q.clone().sub(p).dot(axis))) : 0;
  // A trailing stance foot normally passes behind the hips before toe-off.
  // Only count that gap once the next foot has lost its viable landing.
  const margin = imbalance.length() - (future.length ? Math.max(0, support) : support);
  const side = Math.abs(axis.dot(s.left));
  const nominal = 0.064 + 0.078 * (1 - side) + 0.05 * s.run;
  const excess = Math.max(0, margin - nominal);
  const speed = Math.max(0, drift.dot(axis));
  const free = future.sort((a, b) => a.arrival - b.arrival)[0];
  const arrival = free
    ? Math.max(0.055, Math.min(free.arrival + 0.06, 0.13 + Math.sqrt((2 * free.lift) / 14)))
    : 0.21;
  let reach = 0;
  if (excess > 0 || !points.length) {
    // Test a range of reachable catches, including a lower surface beside
    // a ledge. Limit the search by both leg reach and time left in swing.
    const travel = Math.min(0.42, 0.12 + arrival * 1.52);
    for (let d = 0.045; d <= travel; d += 0.045) {
      const q = p
        .clone()
        .addScaledVector(s.forward, Math.max(0, v.dot(s.forward)) * arrival)
        .addScaledVector(axis, d);
      const patch = footprint(q, s.yaw, s.floor + 0.22);
      if (!patch || patch.anchor.y < s.floor - 0.31 || patch.points.length < 5) break;
      reach = d;
    }
  }
  const landing = future.some((f) => {
    const q = p.clone().addScaledVector(v, f.arrival);
    const hit = surfaceAt(q.x, q.z, p.y + 0.23);
    return hit && hit.y >= p.y - 0.31 && f.target.anchor.distanceTo(q) < 0.56;
  });
  if (landing && free) {
    for (const pt of free.target.points) reach = Math.max(reach, pt.clone().sub(p).dot(axis));
  }
  const unsupported =
    (!points.length && !landing) ||
    (s.unreachable && (!landing || p.distanceTo(com.clone().setY(p.y)) > 0.42));
  s.unsupportedTime = unsupported ? (s.unsupportedTime ?? 0) + dt : 0;
  const catchable = excess < reach + 0.025 && !unsupported;
  // Integrate the uncompensated torque over a pendulum inertia. Use
  // hysteresis so transient single-support and turning poses remain legal.
  const a = (s.tipping ??= { velocity: 0, offset: 0, elapsed: 0, planted: new Set(patches) });
  const landed = patches.some((patch) => !a.planted.has(patch));
  a.planted = new Set(patches);
  const accel = (gravity * excess * height) / (height ** 2 + 0.36 ** 2);
  if (excess > 0 && (points.length || !landing)) {
    a.elapsed += dt;
    a.velocity += accel * dt;
    a.offset += a.velocity * dt;
  } else {
    a.elapsed = 0;
    a.velocity *= Math.exp(-18 * dt);
    a.offset *= Math.exp(-15 * dt);
  }
  // The measured drift and the tipping model share the wind impulse.
  // Use the larger prediction instead of applying that impulse twice.
  s.capture = a.offset + Math.max(a.velocity, speed) * tau;
  s.reach = reach;
  if (landed && support > 0 && s.capture < support + 0.07 && !unsupported) {
    a.velocity *= 0.15;
    a.offset *= 0.2;
    a.elapsed = 0;
  }
  if (!s.recovering && excess > 0.035 && (a.elapsed > 0.065 || speed > 0.28)) {
    s.recovering = true;
    s.recoveryTime = s.steps = 0;
    s.catchDirection = axis.clone();
    if (s.active < 0.15) s.phase = axis.dot(s.left) > 0 ? 0.64 : 0.14;
  }
  const escaped = !catchable && s.capture > reach + 0.04 && a.elapsed > 0.065;
  const overload = disturbance.length() > gravity && a.velocity * tau > reach + 0.025;
  if (s.unsupportedTime > 0.045 || escaped || overload || (s.capture > 0.57 && a.elapsed > 0.12)) {
    const dir = unsupported && s.speed > 0.1 ? v.clone().normalize() : axis;
    s.knockDown(dir.lengthSq() ? dir : s.forward, Math.max(0.32, a.velocity / height));
    s.tipping = null;
    s.unsupportedTime = 0;
  }
}
