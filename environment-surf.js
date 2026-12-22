import { MathUtils, Vector3 } from 'three';
import { SEA, N, CELL, HALF, coord, bed, sample } from './environment-coast.js';
import { firstContact, intersect } from './environment-wind.js';

const { sin, cos, exp, PI, hypot, min, max } = Math;
const { clamp, smoothstep } = MathUtils;
const DIRECTIONS = 16,
  TAU = 2 * PI;
export const MAX_SPRAY = 1700;

// Each direction retains its own phase when the dial turns. Interpolating two
// neighbouring bearings lets an established train cross a newly arriving one.
const cache = new Map();
function train(index) {
  if (cache.has(index)) return cache.get(index);
  const a = (index * TAU) / DIRECTIONS,
    dx = sin(a),
    dz = -cos(a);
  const modes = new Float32Array(N * N * 4);
  const rays = [],
    weights = [];
  for (let distance = 0.45; distance <= 8; distance += 0.45) {
    const u = Math.round((dx * distance) / CELL),
      v = Math.round((dz * distance) / CELL);
    rays.push(u + v * N);
    weights.push(1 - distance / 8.5);
  }
  for (let j = 0; j < N; j++)
    for (let i = 0; i < N; i++) {
      const x = coord(i),
        z = coord(j),
        k = j * N + i;
      let shadow = 0;
      if (x * x + z * z < 32 * 32 && x * x + z * z > 14 * 14) {
        // Occlusion fades with distance downstream. Shallow ledges transmit
        // some energy, tall faces block most of the incident train.
        for (let r = 0; r < rays.length && weights[r] > shadow; r++) {
          const obstruction = bed[k - rays[r]] - SEA;
          if (obstruction > -0.19) shadow = max(shadow, weights[r] * smoothstep(obstruction, -0.19, 0.21));
        }
      }
      const along = x * dx + z * dz,
        side = z * dx - x * dz;
      const gain = (1 - 0.92 * shadow) * (0.86 + 0.14 * cos(0.48 * side + sin(0.39 * along)));
      const main = along * 1.17 + 0.59 * sin(side * 0.57 + index) + 0.16 * sin(side * 1.55);
      const cross = along * 2.08 + side * 0.69 + 0.38 * cos(0.66 * side + along * 0.45) + 1.4;
      modes[k * 4] = gain * sin(main);
      modes[k * 4 + 1] = gain * cos(main);
      modes[k * 4 + 2] = gain * sin(cross) * 0.38;
      modes[k * 4 + 3] = gain * cos(cross) * 0.38;
    }
  cache.set(index, modes);
  return modes;
}

export class Waves {
  constructor(wind) {
    this.modes = new Float32Array(N * N * 4);
    this.momentum = new Vector3();
    this.strength = 0;
    this.height = new Float32Array(N * N);
    this.previous = new Float32Array(N * N);
    this.direction = new Vector3();
    this.breeze = new Vector3();
    this.drift = new Vector3();
    this.advance(wind, 0, 0);
    this.previous.set(this.height);
  }
  at(x, z) {
    return sample(this.height, x, z);
  }
  advance(wind, time, dt) {
    const speed = wind.length();
    this.breeze.copy(wind);
    this.drift.addScaledVector(wind, (dt * 0.78) / (10 + speed));
    const bin = ((Math.atan2(wind.x, -wind.z) / TAU + 1) % 1) * DIRECTIONS;
    const base = Math.floor(bin),
      t = bin - base;
    const target = 0.39 * Math.tanh(speed / 21);
    const response = dt === 0 ? 1 : 1 - exp(-dt / 1.26);
    this.strength += (target - this.strength) * response;
    this.momentum.multiplyScalar(1 - response).addScaledVector(wind, (response * target) / (speed || 1));
    this.direction.copy(this.momentum).divideScalar(this.strength || 1);
    const dst = this.previous;
    this.previous = this.height;
    this.height = dst;
    // Both frequencies advance at the same rate for every bearing. Blend the
    // sine/cosine coefficients, so a turn costs the same after 2 or 16 headings.
    const modes = this.modes,
      a = train(base);
    const b = t > 0 ? train((base + 1) % DIRECTIONS) : a;
    const wa = (1 - t) * target * response,
      wb = t * target * response,
      keep = 1 - response;
    if (this.lastBin !== bin || this.lastSpeed !== speed) this.settled = 0;
    this.lastBin = bin;
    this.lastSpeed = speed;
    if (this.settled < 10) {
      for (let k = 0; k < modes.length; k++) modes[k] = modes[k] * keep + a[k] * wa + b[k] * wb;
      this.settled = dt === 0 ? 10 : this.settled + dt;
    }
    const c = cos(3.38 * time),
      s = -sin(3.38 * time),
      c2 = cos(4.62 * time),
      s2 = -sin(4.62 * time);
    // Steepen the crest and flatten the trough without changing phase.
    for (let k = 0; k < dst.length; k++) {
      const p = k * 4;
      const h = c * modes[p] + s * modes[p + 1] + c2 * modes[p + 2] + s2 * modes[p + 3];
      dst[k] = SEA + h + 0.85 * (h * h - 0.3 * this.strength * this.strength);
    }
  }
}

// Unlike the terrain, these wave shadows move with the object each tick.
// Attenuate only the strip behind a sufficiently broad, partly emerged face.
function shelter(waves, box, dx, dz, freeboard) {
  let width = 0,
    depth = 0;
  for (const a of box.axes) {
    width += Math.abs(dz * a.x - dx * a.z);
    depth += Math.abs(dx * a.x + dz * a.z);
  }
  if (width < 0.2 || freeboard <= 0) return;
  const reach = min(3, width * 2.7),
    r = depth + reach + width + 0.25;
  const { x, z } = box.center;
  const left = max(0, Math.floor((x + HALF - r) / CELL)),
    right = min(N, (x + HALF + r) / CELL);
  const top = max(0, Math.floor((z + HALF - r) / CELL)),
    bottom = min(N, (z + HALF + r) / CELL);
  for (let j = top; j < bottom; j++)
    for (let i = left; i < right; i++) {
      const u = coord(i) - x,
        v = coord(j) - z;
      const along = u * dx + v * dz - depth;
      if (along < 0 || along > reach) continue;
      const across = Math.abs(u * dz - v * dx);
      const fade = (1 - smoothstep(across, width * 0.65, width + 0.21)) * (1 - along / reach);
      const k = j * N + i;
      waves.height[k] += (SEA - waves.height[k]) * 0.81 * fade * smoothstep(freeboard, 0, 0.4);
    }
}

// Edges of the two triangles meeting at each vertex, including the shared
// diagonal. The wave and bed both vary linearly along these segments.
const edges = [
  [-1, 0],
  [1, 0],
  [0, -1],
  [0, 1],
  [1, -1],
  [-1, 1],
];
const sites = [];
for (let i = N; i < bed.length - N; i++) {
  if (bed[i] < SEA - 0.85 || bed[i] > SEA + 0.68) continue;
  const sx = (bed[i + 1] - bed[i - 1]) / (2 * CELL),
    sz = (bed[i + N] - bed[i - N]) / (2 * CELL);
  const slope = hypot(sx, sz);
  if (slope < 0.07) continue;
  const uphill = edges
    .filter(([u, v]) => bed[i + u + v * N] > bed[i] && sx * u + sz * v > 0)
    .sort(([a, b], [c, d]) => (sx * c + sz * d) / hypot(c, d) - (sx * a + sz * b) / hypot(a, b));
  sites.push({
    i,
    x: coord(i % N),
    z: coord(Math.floor(i / N)),
    nx: sx / slope,
    nz: sz / slope,
    slope,
    uphill,
  });
}

export class Surf {
  constructor(wind, random) {
    this.waves = new Waves(wind);
    this.random = random;
    this.drops = [];
    this.impacts = [];
    this.foam = new Float32Array(N * N);
    this.backwash = new Float32Array(N * N);
    this.wet = new Float32Array(N * N).fill(SEA - 0.5);
    this.ready = new Float32Array(N * N);
    this.flow = new Vector3();
    this.lastHit = new WeakMap();
    this.origin = new Vector3();
    this.ray = new Vector3();
  }
  // Use the current pose, including for a panel or trunk crossing the
  // waterline. Cast into the solid in its own frame to find the incident face.
  obstacles(sim) {
    const { waves, origin, ray } = this;
    if (waves.strength < 0.02 || waves.direction.lengthSq() < 0.04) return;
    const dir = waves.direction,
      length = dir.length(),
      dx = dir.x / length,
      dz = dir.z / length;
    for (const box of sim.solids) {
      const { center, axes, radius } = box;
      if (box.solid === false || center.y - radius > SEA + 0.76) continue;
      const extent = Math.abs(axes[0].y) + Math.abs(axes[1].y) + Math.abs(axes[2].y);
      const lower = center.y - extent,
        upper = center.y + extent;
      if (lower > SEA + 0.76 || upper < SEA) continue;
      const level = max(SEA + 0.058, lower + 0.001);
      if (level > upper) continue;
      origin.set(-dx * radius, level - center.y, -dz * radius).applyQuaternion(box.inverse);
      ray.set(dx, 0, dz).applyQuaternion(box.inverse);
      const distance = intersect(origin, ray, box.half) - radius;
      if (!Number.isFinite(distance)) continue;
      const x = center.x + dx * distance,
        z = center.z + dz * distance;
      const h = waves.at(x, z);
      if (h <= level || sample(bed, x, z) > h) continue;
      if (sample(waves.previous, x, z) >= level || (this.lastHit.get(box) ?? -1) > sim.time) continue;
      this.lastHit.set(box, sim.time + 0.5);
      this.burst(x, h, z, dx, dz, 0.65, 0.45, min(1, waves.breeze.length() / 40), box);
      box.water += 0.075;
      const i = Math.round((z + HALF) / CELL) * N + Math.round((x + HALF) / CELL);
      this.foam[i] = 1;
    }
  }
  shore(sim, dt) {
    const { height, previous, direction, strength } = this.waves;
    const vigor = clamp(sim.wind.velocity.length() / 40, 0, 1);
    this.impacts.length = 0;
    // Transport the last wash with a rising crest. Once the crest has passed,
    // drain back down the local slope and soften the remnants between rocks.
    const old = this.foam;
    this.foam = this.backwash;
    this.backwash = old;
    this.foam.fill(0);
    for (const site of sites) {
      const { i, x, z, nx, nz, slope } = site;
      const h = height[i],
        depth = h - bed[i],
        rise = h - previous[i];
      this.wet[i] = max(h, this.wet[i] - dt * 0.065);
      const facing = nx * direction.x + nz * direction.z;
      const rough = clamp((slope - 0.35) * 1.5, 0, 1);
      const crest = h - SEA;
      const breaking = max(0, facing) * smoothstep(crest, 0.012, 0.17);
      const receding = rise < 0;
      const u = receding ? -nx : direction.x,
        v = receding ? -nz : direction.z;
      const drift = min(0.12, Math.abs(rise) * 7);
      const residual =
        old[i] +
        drift *
          (Math.abs(u) * (old[u > 0 ? i - 1 : i + 1] - old[i]) +
            Math.abs(v) * (old[v > 0 ? i - N : i + N] - old[i]));
      this.foam[i] = max(
        residual * (depth < -0.07 ? 0.92 : 0.991),
        breaking * (1 - smoothstep(depth, 0.2, 1.05)) * smoothstep(depth, -0.16, 0.045)
      );
      if (this.ready[i] > sim.time || facing < 0.14 || strength < 0.025 || rise <= 0 || crest < 0.025)
        continue;
      // A face can span the whole tidal range inside one grid cell. Intersect
      // its slope with the advancing surface, including those steep faces.
      const level = max(bed[i], SEA + 0.045);
      if (h < level || previous[i] >= level || depth > min(0.42, slope * CELL * 0.98)) continue;
      const edge = site.uphill.find(([u, v]) => bed[i + u + v * N] >= height[i + u + v * N]);
      if (!edge) continue;
      const [a, b] = edge,
        next = i + a + b * N;
      const t = depth / (depth + bed[next] - height[next] || 1);
      const px = x + a * t * CELL,
        pz = z + b * t * CELL;
      if (this.random(0, 1) > 0.38 + 0.6 * rough) continue;
      this.burst(px, h + (height[next] - h) * t, pz, nx, nz, rough, breaking, vigor);
      for (let a = -2; a <= 2; a++)
        for (let b = -2; b <= 2; b++) {
          const j = i + a * N + b;
          this.ready[j] = sim.time + 0.48;
          this.foam[j] = max(this.foam[j], 1 - 0.075 * (a * a + b * b));
        }
    }
  }
  burst(x, y, z, nx, nz, rough, power, vigor, owner = null) {
    const rng = this.random;
    const count = Math.floor(3 + rough * 12 + power * 7 + vigor * 12);
    this.impacts.push({ x, y, z, rough, object: owner?.id });
    const jet =
      (1.15 + rough * 2.35 + power + vigor * (1.9 + 2.35 * rough)) * min(1, this.waves.strength * 6);
    for (let j = 0; j < count && this.drops.length < MAX_SPRAY; j++) {
      const across = rng(-1, 1) * (0.5 + vigor * 1.3);
      const along = rng(-0.36, 0.18) * jet;
      const fine = rng(0, 1) < 0.23;
      const vel = new Vector3(nx * along + nz * across, jet * rng(0.42, 1.08), nz * along - nx * across);
      const pos = new Vector3(x - nx * 0.08, y + 0.04, z - nz * 0.08);
      this.drops.push({ pos, prev: pos.clone(), vel, age: 0, fine, size: rng(0.022, 0.071), owner });
    }
  }
  advance(sim, dt) {
    this.waves.advance(sim.wind.velocity, sim.time, dt);
    const dir = this.waves.direction;
    if (dir.lengthSq() > 0.04) {
      for (const box of sim.solids) {
        if (box.solid === false || box.center.y - box.radius > SEA + 0.21) continue;
        const [u, v, w] = box.axes;
        const half = Math.abs(u.y) + Math.abs(v.y) + Math.abs(w.y);
        if (box.center.y - half < SEA + 0.21)
          shelter(this.waves, box, dir.x / dir.length(), dir.z / dir.length(), box.center.y + half - SEA);
      }
    }
    this.shore(sim, dt);
    this.obstacles(sim);
    const { drops, flow, waves } = this;
    for (let i = drops.length - 1; i >= 0; i--) {
      const d = drops[i],
        { pos, prev, vel, fine } = d;
      prev.copy(pos);
      sim.local(pos, null, flow);
      vel.lerp(flow.multiplyScalar(fine ? 0.51 : 0.32), dt * (fine ? 4 : 1.75));
      vel.y -= dt * 9.81;
      pos.addScaledVector(vel, dt);
      d.age += dt;
      const contact = firstContact(prev, pos, sim.solids, null);
      if (contact) pos.lerpVectors(prev, pos, contact.time);
      // Check the path up to the nearest solid. In a strong gust a drop
      // can cross more than a grid cell on the way to that object.
      const steps = Math.max(1, Math.ceil(prev.distanceTo(pos) / (0.5 * CELL)));
      let landed = false;
      for (let j = 1; j <= steps; j++) {
        const t = j / steps;
        const x = prev.x + (pos.x - prev.x) * t,
          z = prev.z + (pos.z - prev.z) * t,
          y = prev.y + (pos.y - prev.y) * t;
        if (y <= max(sample(bed, x, z), waves.at(x, z))) {
          landed = true;
          break;
        }
      }
      if (contact && !landed && contact.hit !== d.owner) contact.hit.water += fine ? 0.018 : 0.075;
      if (landed || contact || d.age > 1.8) {
        drops[i] = drops[drops.length - 1];
        drops.pop();
      }
    }
  }
}
