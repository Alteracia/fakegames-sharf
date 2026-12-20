import { Vector3, MathUtils } from 'three';
import { up, onLog, surfaceAt, footprint, trunk, bankNormalY } from './terrain.js';

const { clamp, lerp, smoothstep } = MathUtils;
const walkUp = 0.235,
  walkDown = 0.31;
const forward = (angle) => new Vector3(Math.sin(angle), 0, Math.cos(angle));
const near = (p, dir, d) => surfaceAt(p.x + dir.x * d, p.z + dir.z * d);
const usable = (hit, y) =>
  hit &&
  (hit.normal.y >= (hit.id === 'meadow' ? bankNormalY : 0.68) ||
    hit.id.startsWith('stone') ||
    hit.id === 'shelf') &&
  hit.y - y <= walkUp &&
  hit.y - y >= -walkDown;
const approach = (a, b, f, dt) => lerp(a, b, 1 - Math.exp(-f * dt));

// Preview along both intent and actual momentum. Brake against the outward
// component only and don't mistake a side drop for the end of the log.
export function survey(s, cmd) {
  const p = s.position,
    h = s.dt;
  const dir = cmd.pace ? forward(cmd.yaw) : s.forward;
  const ground = surfaceAt(p.x, p.z, s.floor + walkUp);
  const ahead = near(p, dir, 0.42);
  // Short, deliberate steps on the grassy banks. Slow before the first
  // steep triangle so a swinging foot can reach the next patch.
  const grade = Math.max(
    ...[ground, near(p, dir, 0.22), ahead, near(p, dir, 0.64)].map((hit) =>
      hit?.id === 'meadow' ? 1 - smoothstep(hit.normal.y, 0.74, 0.87) : 0
    )
  );
  s.steepness = approach(s.steepness, grade, grade > s.steepness ? 13 : 5, h);
  const feet = s.body?.feet.filter((foot, i) => s.support[i] && foot.patch) ?? [];
  const n = new Vector3();
  for (const foot of feet) n.add(foot.patch.normal);
  s.contactNormal = n.lengthSq() ? n.normalize() : up;
  const fraction = feet.length ? Math.max(...feet.map((f) => f.patch.points.length / 9)) : 1;
  s.grip = 0.96 * Math.sqrt(fraction);
  const narrow =
    (s.floor > -0.15 && (onLog(p.x, p.z, 0.04) || onLog(p.x + dir.x * 0.49, p.z + dir.z * 0.49, 0.03))) ||
    feet.some((f) => f.patch.id === 'log');
  s.narrow = approach(s.narrow, +narrow, 9, h);
  const rough =
    ground &&
    ahead &&
    (Math.abs(ground.y - ahead.y) > 0.018 ||
      ground.normal.y < 0.995 ||
      ground.id.startsWith('stone') ||
      ground.id === 'shelf');
  s.rough = approach(s.rough, rough ? 1 : 0, rough ? 12 : 3, h);
  s.correction = -s.narrow * clamp(p.x * 3.2, -0.25, 0.25) * Math.abs(dir.z);
  s.paceLimit = Math.min(lerp(3.48, 0.63, s.narrow), lerp(3.48, 0.85, s.rough));
  if (narrow) s.paceLimit = 0.63;
  s.paceLimit = Math.min(s.paceLimit, lerp(3.48, 0.47, s.steepness));
  if (ground && ahead && Math.abs(ground.y - ahead.y) > 0.095) s.paceLimit = Math.min(s.paceLimit, 0.77);
  s.hazard = null;
  let brake = 0;
  const path = s.speed > 0.24 ? s.velocity.clone().normalize() : dir;
  for (const axis of [path, dir]) {
    const speed = Math.max(0, s.velocity.dot(axis));
    const stopping = speed * 0.15 + (speed * speed) / (2 * Math.max(1.4, 6.1 * s.grip));
    for (let d = 0.075; d < 0.53 + stopping; d += 0.075) {
      const hit = near(p, axis, d);
      if (usable(hit, s.floor) || (narrow && Math.abs(axis.x) < 0.22 && onLog(p.x, p.z + axis.z * d)))
        continue;
      // Check adjacent samples so a long walkable incline stays passable.
      const last = near(p, axis, d - 0.075);
      if (hit && last && usable(hit, last.y) && Math.abs(last.y - hit.y) < 0.1) continue;
      const b = 1 - smoothstep(d - stopping, 0.32, 0.52);
      if (b > brake) {
        brake = b;
        const x = near(p, new Vector3(Math.sign(axis.x), 0, 0), Math.abs(axis.x) * d);
        const z = near(p, new Vector3(0, 0, Math.sign(axis.z)), Math.abs(axis.z) * d);
        s.hazard =
          !usable(x, s.floor) && usable(z, s.floor)
            ? new Vector3(Math.sign(axis.x), 0, 0)
            : !usable(z, s.floor) && usable(x, s.floor)
              ? new Vector3(0, 0, Math.sign(axis.z))
              : axis;
      }
      break;
    }
  }
  s.braking = brake;
  if (s.transfer) {
    const t = (s.transfer.t += h / s.transfer.duration);
    s.transfer.weight = 0.68 * Math.sin(Math.PI * Math.min(1, t));
    if (t >= 1) s.transfer = null;
  }
}

// Follow a reachable surface with damped height changes. A ledge outside
// leg reach is left to gravity and the articulated solver.
export function followGround(s) {
  const p = s.position;
  const hit = surfaceAt(p.x, p.z);
  s.unreachable = !usable(hit, s.floor);
  if (!s.unreachable) {
    const drop = s.floor - hit.y;
    if (drop > 0.045) s.compression = Math.min(0.09, drop * 0.43);
    s.floor = hit.y;
  }
  s.compression *= Math.exp(-5 * s.dt);
  const a = clamp((s.floor - p.y) * 185 - s.verticalSpeed * 24, -9.81, 10);
  s.verticalSpeed += a * s.dt;
  p.y += s.verticalSpeed * s.dt;
}

export function foothold(s, goal, yaw) {
  const axis = forward(yaw),
    p = s.position;
  const onBeam = s.floor > -0.15 && onLog(p.x, goal.z, 0.04) && Math.abs(axis.z) > 0.58;
  if (onBeam) {
    goal.x = clamp(goal.x, -0.06, 0.06);
    yaw = Math.atan2(axis.x * 0.13, axis.z);
  } else if (onLog(p.x, goal.z, 0.28) && Math.abs(axis.x) < 0.32 && Math.abs(p.x) > trunk.radius) {
    // Keep the inside boot beside the bark. Its outer tread must not
    // catch the crown halfway through a stride along the bank.
    goal.x = Math.sign(p.x) * Math.max(Math.abs(goal.x), trunk.radius + 0.105);
  }
  // Prefer the nearest valid step. Avoid straddling a riser, planting a
  // heel over empty space or stretching the leg to a distant landing.
  const offsets = [0, 0.05, -0.05, 0.104, -0.104, -0.17, 0.17, -0.24];
  if (s.braking > 0) {
    // At running speed the unbraked mid-stance prediction can be far beyond
    // a drop. Search back to the last reachable full sole before the lip.
    const distance = goal.clone().sub(p).dot(axis);
    for (let d = 0.28; d < distance + 0.12; d += 0.06) offsets.push(-d);
  }
  let fallback = null;
  for (const dz of offsets) {
    const q = goal.clone().addScaledVector(axis, dz);
    if (surfaceAt(q.x, q.z).y > s.floor + walkUp) continue;
    let patch = footprint(q, yaw, s.floor + walkUp);
    if (!patch || patch.anchor.y < s.floor - walkDown) continue;
    if (patch.id === 'meadow') {
      // The outside of the rounded boot extends beyond the load-bearing
      // part of the sole. Tuck it in beside a high rock on the bank.
      const side = Math.sign((q.x - p.x) * axis.z - (q.z - p.z) * axis.x);
      const rim = surfaceAt(
        q.x + side * axis.z * 0.08 + axis.x * 0.07,
        q.z - side * axis.x * 0.08 + axis.z * 0.07
      );
      if (rim.id.startsWith('rock') && rim.y > patch.anchor.y + 0.08) {
        q.x -= side * axis.z * 0.04;
        q.z += side * axis.x * 0.04;
        patch = footprint(q, yaw, s.floor + walkUp);
        if (!patch || patch.id !== 'meadow' || patch.anchor.y < s.floor - walkDown) continue;
      }
    }
    if (patch.points.length < 5 && (Math.abs(dz) < 0.15 || s.braking > 0)) continue;
    if (patch.id === 'log' && Math.abs(q.x) > 0.117) continue;
    if (onBeam && patch.id !== 'log' && q.z > 0.1 && q.z < 5.4) continue;
    const target = { ...patch, yaw };
    // Keep the tread off a stone's bevel if a small stride adjustment
    // puts both heel and toe on the top of the same stone.
    if (patch.id.startsWith('stone') || patch.id === 'shelf') {
      if (patch.normal.y < 0.999 || patch.points.length < 9) {
        fallback ??= target;
        continue;
      }
    }
    if (fallback && (fallback.id !== patch.id || Math.abs(dz) > 0.11)) break;
    return target;
  }
  return fallback;
}

export function alignFoot(foot, s, swing, support, wasPlanted, next, yaw) {
  const first = !foot.patch;
  if (first || (!support && swing < 0.78) || !foot.targetPatch) {
    const patch = foothold(s, first ? foot.anchor : next, yaw);
    if (
      patch &&
      (first || support || swing < 0.45 || !foot.targetPatch || patch.anchor.distanceTo(foot.landing) < 0.025)
    ) {
      foot.targetPatch = patch;
      foot.landing.copy(patch.anchor);
      foot.landingYaw = patch.yaw;
      const rise = patch.anchor.y - foot.anchor.y;
      if (!first && !s.transfer && rise > 0.075 && swing < 0.48 && patch.id !== 'log') {
        s.transfer = {
          key: foot.sign > 0 ? 'stepL' : 'stepR',
          t: swing * 0.42,
          duration: 0.94 / Math.max(0.7, s.hz),
          weight: 0,
        };
      }
    } else if (!patch && (first || (!support && swing < 0.45))) {
      foot.targetPatch = null;
      // Continue a free swing even when there is no surface to land on.
      // Do not pull the pelvis back towards the abandoned anchor.
      foot.landing.copy(next).setY(s.floor);
      foot.landingYaw = yaw;
    }
  }
  if (first || (support && !wasPlanted)) {
    foot.patch = foot.targetPatch;
    if (foot.patch) {
      foot.anchor.copy(foot.patch.anchor);
      foot.yaw = foot.patch.yaw;
    }
  }
  if (support && !foot.patch) foot.planted = false;
  foot.tilt = (foot.patch?.normal ?? up)
    .clone()
    .lerp(foot.targetPatch?.normal ?? up, support ? 0 : smoothstep(swing, 0, 1))
    .normalize();
}

// Match the rendered tread, including the rounded heel and asymmetric toe.
// A signed correction lets a planted boot settle right down onto the ground.
// Keep the correction along the support normal to avoid skating on inclines.
export function clearance(foot, s, swing) {
  if (foot.planted && foot.pitch === 0 && foot.patch.seated) {
    foot.goal.copy(foot.patch.seated);
    return;
  }
  if (!foot.planted) {
    const arc = Math.sin(Math.PI * swing);
    const rise = foot.landing.y - foot.anchor.y;
    const extra = arc * (0.012 + s.rough * 0.012 + Math.min(0.035, Math.abs(rise) * 0.18));
    foot.goal.y += extra;
    foot.lift += extra;
  }
  const ceiling =
    foot.planted && foot.patch.id === 'meadow'
      ? Math.max(s.floor + walkUp, foot.anchor.y + 0.2)
      : s.floor + walkUp;
  const adjustment = seatSole(foot, foot.goal, foot.orientation, ceiling);
  // At the crest the first normal correction can put the heel onto
  // a triangle of a different grade. Refine the same anchor once.
  if (foot.planted && s.steepness > 0.1) seatSole(foot, foot.goal, foot.orientation, ceiling);
  if (foot.planted && foot.pitch === 0) foot.patch.seated = foot.goal.clone();
  if (!foot.planted) foot.lift += adjustment;
}

export function seatSole(foot, goal, orientation, ceiling) {
  const q = orientation.clone().multiply(foot.rest.clone().invert());
  const v = new Vector3();
  const axis = foot.planted ? foot.tilt : up;
  let gap = Infinity;
  for (const pt of foot.sole) {
    v.copy(pt).applyQuaternion(q).add(goal);
    const h = surfaceAt(v.x, v.z, ceiling);
    if (!h) continue;
    const projection = foot.planted ? h.normal.y / Math.max(0.5, h.normal.dot(axis)) : 1;
    gap = Math.min(gap, (v.y - h.y) * projection);
  }
  if (!Number.isFinite(gap)) return 0;
  const adjustment = foot.planted ? clamp(0.0004 - gap, -0.045, 0.055) : Math.max(0, 0.0004 - gap);
  goal.addScaledVector(axis, adjustment);
  return adjustment;
}
