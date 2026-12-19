import { MathUtils } from 'three';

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
  // Near the floor, limbs overlap in projection and are sheltered by the ground.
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
  const height = clamp(s.body?.com.y ?? 0.89, 0.51, 0.97);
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
  } else if (a.elapsed + 1e-8 >= a.arrival) {
    a.caught = true;
  }
}
