import { Vector3, Quaternion, MathUtils } from 'three';

const { clamp, smoothstep } = MathUtils;
export const gustSpeed = (steady) => 26 + steady;
export const gustEnvelope = (t) => smoothstep(t, 0, 0.13) * (1 - smoothstep(t, 0.49, 1.65));
// Bearings match v2: north is +Z, east is -X; the wind travels away from its source.
export const windVector = (bearing, speed) => {
  const a = (bearing * Math.PI) / 180;
  return new Vector3(Math.sin(a) * speed, 0, -Math.cos(a) * speed);
};

export class Wind {
  constructor(speed = 12, bearing = 0) {
    this.speed = speed;
    this.bearing = this.source = bearing;
    this.age = Infinity;
    this.velocity = new Vector3();
    this.advance(0);
  }
  trigger() {
    this.source = this.bearing;
    this.age = 0;
  }
  advance(dt) {
    this.age += dt;
    if (this.age >= 1.65) this.age = Infinity;
    this.velocity.copy(windVector(this.bearing, this.speed));
    if (this.age < Infinity)
      this.velocity.add(windVector(this.source, gustSpeed(this.speed) * gustEnvelope(this.age)));
  }
}

const Y = new Vector3(0, 1, 0);
const p = new Vector3(),
  d = new Vector3();
export function obstacle(center, size) {
  const box = {
    center,
    half: size.clone().multiplyScalar(0.5),
    rotation: new Quaternion(),
    inverse: new Quaternion(),
    previous: center.clone(),
    prevInverse: new Quaternion(),
    axes: [new Vector3(), new Vector3(), new Vector3()],
    radius: size.length() * 0.5,
  };
  return pose(box);
}

export function pose(box) {
  const { rotation, inverse, axes, half } = box;
  inverse.copy(rotation).invert();
  for (let i = 0; i < 3; i++)
    axes[i].setScalar(0).setComponent(i, half.getComponent(i)).applyQuaternion(rotation);
  box.height = 2 * (Math.abs(axes[0].y) + Math.abs(axes[1].y) + Math.abs(axes[2].y));
  return box;
}

// Slab intersection in obstacle coordinates. Use a unit ray for distances
// and an unnormalized displacement with limit 1 for particle flight times.
export function intersect(origin, delta, half, limit = Infinity) {
  let enter = 0,
    leave = limit;
  for (let i = 0; i < 3; i++) {
    const x = origin.getComponent(i),
      v = delta.getComponent(i),
      h = half.getComponent(i);
    if (Math.abs(v) < 1e-8) {
      if (Math.abs(x) > h) return Infinity;
    } else {
      const t = -x / v,
        r = h / Math.abs(v);
      enter = Math.max(enter, t - r);
      leave = Math.min(leave, t + r);
      if (enter > leave) return Infinity;
    }
  }
  return enter;
}

// Follow a particle relative to each moving obstacle over one 1/60 s step.
// Using both poses catches panels swept across an otherwise stationary drop.
export function firstContact(a, b, solids, owner) {
  let hit = null,
    time = Infinity;
  for (const o of solids) {
    if (o === owner || o.solid === false) continue;
    if (o.prevInverse.equals(o.inverse)) {
      const r = o.radius;
      const ax = a.x - o.previous.x, bx = b.x - o.center.x;
      if ((ax > r && bx > r) || (ax < -r && bx < -r)) continue;
      const az = a.z - o.previous.z, bz = b.z - o.center.z;
      if ((az > r && bz > r) || (az < -r && bz < -r)) continue;
    }
    p.subVectors(a, o.previous).applyQuaternion(o.prevInverse);
    d.subVectors(b, o.center).applyQuaternion(o.inverse).sub(p);
    const t = intersect(p, d, o.half, 1);
    if (t < time) {
      hit = o;
      time = t;
    }
  }
  return hit && { hit, time };
}

function upright(o) {
  const b = obstacle(new Vector3(o.x, o.y + o.height / 2, o.z), new Vector3(o.width, o.height, o.depth));
  b.rotation.setFromAxisAngle(Y, o.angle || 0);
  b.shelterLength = o.shelterLength;
  return pose(b);
}

// Keep the input order for ties. Fine wind and contact tests still run on
// the original oriented shapes. Long sweeps fall back to the full list.
export class ObstacleGrid {
  constructor(solids) {
    this.solids = solids;
    this.cells = new Map();
    this.refresh();
  }
  refresh() {
    for (const cell of this.cells.values()) {
      cell.wind.length = 0;
      cell.contact.length = 0;
    }
    for (const o of this.solids) {
      const { x, z } = o.center;
      const sweep = o.radius + 1.5 + o.previous.distanceTo(o.center);
      const reach = Math.max(sweep, o.radius + (o.shelterLength ?? o.height * 1.25) + 1);
      for (let j = Math.floor((z - reach) / 4); j <= Math.floor((z + reach) / 4); j++)
        for (let i = Math.floor((x - reach) / 4); i <= Math.floor((x + reach) / 4); i++) {
          const key = i + 1024 * j;
          let cell = this.cells.get(key);
          if (!cell) this.cells.set(key, cell = { wind: [], contact: [] });
          cell.wind.push(o);
          if (Math.abs(i * 4 + 2 - x) <= sweep + 2 && Math.abs(j * 4 + 2 - z) <= sweep + 2)
            cell.contact.push(o);
        }
    }
  }
  at(p) {
    return this.cells.get(Math.floor(p.x / 4) + 1024 * Math.floor(p.z / 4));
  }
  along(a, b) {
    return a.distanceToSquared(b) > 2.25 ? this.solids : this.at(a)?.contact ?? [];
  }
}

export function sampleWind(point, wind, obstacles, ignore = null, result = new Vector3()) {
  const speed = Math.hypot(wind.x, wind.z);
  if (speed < 1e-6) return result.setScalar(0);
  const x = wind.x / speed,
    z = wind.z / speed;
  let exposure = 1,
    side = 0,
    lift = 0;
  for (const src of obstacles) {
    if (src === ignore || src.enabled === false || (src.owner === ignore && ignore !== null)) continue;
    const o = src.half ? src : upright(src);
    const h = o.height;
    if (h < 0.5 || o.radius < 0.3) continue;
    const dx = point.x - o.center.x,
      dy = point.y - o.center.y,
      dz = point.z - o.center.z;
    const length = o.shelterLength ?? h * 1.25,
      top = h / 2 - dy;
    if (top < -0.5 || top > h || Math.abs(dx) > o.radius + length + 1 || Math.abs(dz) > o.radius + length + 1)
      continue;
    const across = dx * z - dz * x,
      along = dx * x + dz * z;
    if (Math.abs(across) > o.radius + 0.6 || along < -o.radius - 1.2) continue;
    let width = 0,
      depth = 0;
    for (const axis of o.axes) {
      width += Math.abs(axis.x * z - axis.z * x);
      depth += Math.abs(axis.x * x + axis.z * z);
    }
    const edge = width - Math.abs(across);
    if (edge < -0.55 || width < 0.23) continue;
    p.set(dx, dy, dz).applyQuaternion(o.inverse);
    d.set(-x, 0, -z).applyQuaternion(o.inverse);
    const near = intersect(p, d, o.half);
    if (near < Infinity) {
      if (near <= length) return result.setScalar(0);
      exposure = Math.min(exposure, smoothstep(near, length, length + 0.35));
    }
    // Turn the incoming flow near the rim. Use the actual front face for
    // oblique panels and a short fade just outside the projected outline.
    if (along > depth + 0.6) continue;
    const front = intersect(p, d.negate(), o.half);
    const distance = front < Infinity ? front : Math.max(0, -along - depth, along - depth);
    const influence = 1 - smoothstep(distance, 0.04, 1.1);
    if (influence <= 0) continue;
    const turn = influence * (1 - smoothstep(Math.abs(edge), 0, 0.55)) * (1 - smoothstep(-top, 0, 0.4));
    const rise = influence * (1 - smoothstep(Math.abs(top), 0.02, 0.52)) * (1 - smoothstep(-edge, 0, 0.5));
    if (Math.abs(side) < turn) side = Math.sign(across) * turn;
    lift = Math.max(lift, rise);
  }
  return result.set(x + z * side, lift, z - x * side).setLength(speed * exposure);
}

// Segment/sphere contact prevents fast visual particles skipping small targets.
export function segmentHitsSphere(a, b, center, radius) {
  const ab = b.clone().sub(a),
    denom = ab.lengthSq();
  const t = denom ? clamp(center.clone().sub(a).dot(ab) / denom, 0, 1) : 0;
  return a.clone().addScaledVector(ab, t).distanceToSquared(center) <= radius * radius;
}

// Two-axis damped pendulums. Contact is tested at the clapper's height
// against each tube's offset, and an impulse transfers motion to the tube.
export function stepChime(chime, flow, dt, time) {
  const strikes = [];
  // Limit swing in high winds so the hanging tubes stay below the cap.
  const scale = 1 / Math.max(1, flow.length() / 20);
  flow = flow.clone().multiplyScalar(scale);
  const drag = .018 + .072 * (chime.sail ?? 1);
  chime.vx += (flow.x * drag - chime.x * 3.1 - chime.vx * 0.9) * dt;
  chime.vz += (flow.z * drag - chime.z * 3.1 - chime.vz * 0.9) * dt;
  chime.x += chime.vx * dt;
  chime.z += chime.vz * dt;
  for (let i = 0; i < chime.tubes.length; i++) {
    const tube = chime.tubes[i],
      a = (i * Math.PI * 2) / chime.tubes.length;
    tube.vx += (flow.x * 0.027 - tube.x * 3.7 - tube.vx * 0.8) * dt;
    tube.vz += (flow.z * 0.027 - tube.z * 3.7 - tube.vz * 0.8) * dt;
    tube.x += tube.vx * dt;
    tube.z += tube.vz * dt;
    const dx = (chime.x - tube.x) * 0.73 - Math.cos(a) * 0.33;
    const dz = (chime.z - tube.z) * 0.73 - Math.sin(a) * 0.33;
    const vx = (chime.vx - tube.vx) * 0.73,
      vz = (chime.vz - tube.vz) * 0.73;
    const distance = Math.hypot(dx, dz);
    if (distance >= 0.186 || distance < 1e-8) continue;
    const nx = dx / distance,
      nz = dz / distance;
    const impact = -(nx * vx + nz * vz);
    // Always separate touching surfaces. Only approaching impacts ring.
    const correction = (0.186 - distance) / (0.73 * 2);
    chime.x += nx * correction;
    chime.z += nz * correction;
    tube.x -= nx * correction;
    tube.z -= nz * correction;
    if (impact <= 0) continue;
    const impulse = (0.82 * impact) / 0.73;
    chime.vx += nx * impulse;
    chime.vz += nz * impulse;
    tube.vx -= nx * impulse;
    tube.vz -= nz * impulse;
    if (impact > 0.027 && time - tube.lastStrike > 0.18) {
      tube.lastStrike = time;
      strikes.push({ index: i, impact });
    }
  }
  return strikes;
}
