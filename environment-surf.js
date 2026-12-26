import { MathUtils, Vector3 } from 'three';
import { SEA, N, CELL, HALF, coord, bed, beach, sample } from './environment-coast.js';
import { sectionAt } from './environment-sections.js';
import { firstContact, intersect } from './environment-wind.js';

const { sin, cos, exp, PI, hypot, min, max } = Math;
const { clamp, smoothstep } = MathUtils;
const DIRECTIONS = 16,
  TAU = 2 * PI;
const INITIAL_SPRAY = 1700;
export const MAX_SPRAY = INITIAL_SPRAY + 1600;
export const MAX_SPLASHES = 192;

// Sample a single waterline on both sides of the contact. Advance along the
// tangent, then project back toward the flooded edge of the rock. Limit the
// turn so the two ends of the sheet cannot wrap back through each other.
export const SHEET_COLUMNS = 49;
const middle = (SHEET_COLUMNS - 1) / 2;

function traceEdge(s, span) {
  const edge = [];
  const step = span / middle;
  const start = Math.atan2(-s.nz, -s.nx);
  edge[middle] = { x: s.x, z: s.z };
  for (const sign of [-1, 1]) {
    let x = s.x, z = s.z, angle = start;
    for (let j = 1; j <= middle; j++) {
      x -= sign * step * sin(angle);
      z += sign * step * cos(angle);
      if (!s.owner) {
        const gx = sample(bed, x - CELL, z) - sample(bed, x + CELL, z);
        const gz = sample(bed, x, z - CELL) - sample(bed, x, z + CELL);
        const slope = hypot(gx, gz) / (2 * CELL);
        if (slope > 0.17) {
          const turn = Math.atan2(gz * cos(angle) - gx * sin(angle), gx * cos(angle) + gz * sin(angle));
          const bend = angle - start + clamp(turn * 0.33, -0.15, 0.15);
          angle = start + clamp(bend, -1.65, 1.65);
          const correction = clamp((sample(bed, x, z) - s.y) / slope, -0.42 * step, 0.42 * step);
          x += cos(angle) * correction;
          z += sin(angle) * correction;
        }
      }
      edge[middle + j * sign] = { x, z };
    }
  }
  return edge;
}

function makeSheet(s) {
  const span = min(1.35, 0.34 + s.jet * 0.098);
  const height = min(1.44, 0.013 * s.jet * s.jet);
  const edge = traceEdge(s, span);
  const phase = TAU * s.seed;
  return edge.map(({ x, z }, i) => {
    const u = (i - middle) / middle;
    // Average the local tangent across several grid samples to keep the
    // outward roll continuous across the low-poly facets.
    const a = edge[max(0, i - 7)], b = edge[min(i + 7, SHEET_COLUMNS - 1)];
    const arc = Math.atan2(a.x - b.x, b.z - a.z);
    const yaw = arc + 0.32 * u;
    const swell = sin(5.3 * u + phase) + 0.51 * sin(11 * u - 2 * phase);
    const fray = sin(18 * u + phase) + 0.63 * cos(29 * u - 3 * phase);
    const envelope = 1 - smoothstep(Math.abs(u), 0.37, 1);
    const h = height * (0.82 + 0.155 * swell + 0.074 * fray) * envelope;
    const start = Math.abs(u) * span * 0.16 + 0.018 * (1.55 + swell);
    const life = 0.23 + Math.sqrt(8 * h / 9.81) * 0.84;
    s.duration = max(s.duration, start + life);
    const root = new Vector3(x, s.y, z);
    return {
      x, z, dx: cos(yaw), dz: sin(yaw), h, start, life, t: 0,
      reach: span * (0.43 + 0.047 * swell + 0.033 * fray) * (0.4 + 0.6 * envelope),
      split: 0.392 + 0.049 * swell + 0.043 * fray,
      emit: envelope > 0.25 && sin(41 * u + 2 * phase) > -0.48,
      root, tip: root.clone(), velocity: new Vector3(),
    };
  });
}

const shelf = [];
for (let i = N; i < bed.length - N; i++) {
  if (beach[i] < SEA - 2.25 || beach[i] > SEA + 0.6) continue;
  const x = coord(i % N),
    z = coord(Math.floor(i / N));
  const r = hypot(x, z);
  shelf.push({ i, x, z, nx: -x / r, nz: -z / r });
}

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
      // Shorter wavelength in the shallows slows the front and bends the
      // wave toward shore. Use the same phase for contact and the rolling lip.
      const onshore = smoothstep(-along, 0, 15);
      const shoal = onshore * smoothstep(beach[k] - SEA, -2.15, 0.25);
      const main = along * 1.17 + 0.59 * sin(side * 0.57 + index) + 0.16 * sin(side * 1.55) + 0.86 * shoal;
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
    this.phase = new Float32Array(N * N);
    this.roll = new Float32Array(N * N);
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
    for (const { i, nx, nz } of shelf) {
      const main = c * modes[i * 4] + s * modes[i * 4 + 1];
      this.phase[i] = c * modes[i * 4 + 1] - s * modes[i * 4];
      if (main <= 0.038) {
        this.roll[i] = 0;
        continue;
      }
      const depth = SEA - beach[i];
      const incident = smoothstep(nx * this.direction.x + nz * this.direction.z, 0.05, 0.65);
      const shoal = smoothstep(1.7 + this.strength - depth, 0, 0.85) * smoothstep(depth, -0.24, 0.5);
      const roll = incident * shoal * smoothstep(main, 0.038, 0.19);
      this.roll[i] = roll;
      dst[i] += roll * min(0.095, main * 0.45) * (1 - smoothstep(dst[i] - SEA, 0.52, 0.74));
    }
  }

  // Trace the maximum of the travelling primary mode through the same
  // triangles as the water. Sub-cell intersections let the lip move smoothly
  // even when a crest crosses a vertex or splits in a rock's shadow.
  crests(segment) {
    if (this.strength < 0.038) return;
    const { phase, roll, height } = this;
    const a = new Float32Array(5), b = new Float32Array(5);
    function point(out, i, j, x, z, dx, dz) {
      const t = phase[i] / (phase[i] - phase[j]);
      out[0] = x + t * dx;
      out[1] = z + t * dz;
      out[2] = height[i] + t * (height[j] - height[i]);
      out[3] = roll[i] + t * (roll[j] - roll[i]);
      out[4] = smoothstep(beach[i] + t * (beach[j] - beach[i]) - SEA, -1.32, -0.12);
    }
    function triangle(i, x, z, step) {
      const j = i + step, k = i + step * N;
      const u = phase[i] > 0, v = phase[j] > 0, w = phase[k] > 0;
      if (u === v && u === w) return;
      const d = step * CELL;
      if (u !== v) point(a, i, j, x, z, d, 0);
      if (u !== w) point(b, i, k, x, z, 0, d);
      if (v !== w) point(u === v ? a : b, j, k, x + d, z, -d, d);
      if (a[3] + b[3] > 0.002) segment(a, b);
    }
    for (const { i, x, z } of shelf) {
      if (!(roll[i] || roll[i + 1] || roll[i + N] || roll[i + N + 1])) continue;
      triangle(i, x, z, 1);
      triangle(i + N + 1, x + CELL, z + CELL, -1);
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
      const shade = 0.81 * fade * smoothstep(freeboard, 0, 0.4);
      waves.height[k] += (SEA - waves.height[k]) * shade;
      waves.roll[k] *= 1 - shade;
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
  if (bed[i] < SEA - 1.14 || bed[i] > SEA + 0.78) continue;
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
    spill: smoothstep(beach[i] - SEA, -1.12, -0.5),
    slope,
    uphill,
  });
}

const shoreline = new Uint8Array(N * N);
for (const site of sites) shoreline[site.i] = 1;

export class Surf {
  constructor(wind, random) {
    this.waves = new Waves(wind);
    this.random = random;
    this.drops = [];
    this.lipDrops = 0;
    this.impacts = [];
    this.splashes = [];
    this.foam = new Float32Array(N * N);
    this.backwash = new Float32Array(N * N);
    this.offshoreFoam = new Set();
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
      const wet = box.sections ? sectionAt(box,origin.set(x,h,z)) : box;
      wet.water += .075;
      const i = Math.round((z + HALF) / CELL) * N + Math.round((x + HALF) / CELL);
      this.foam[i] = 1;
    }
  }
  shore(sim, dt) {
    const { height, previous, direction, strength, roll, phase } = this.waves;
    const vigor = clamp(sim.wind.velocity.length() / 40, 0, 1);
    this.impacts.length = 0;
    // Transport the last wash with a rising crest. Once the crest has passed,
    // drain back down the local slope and soften the remnants between rocks.
    const old = this.foam;
    this.foam = this.backwash;
    this.backwash = old;
    this.foam.fill(0);
    const cling = exp(-dt / 1.9), afloat = exp(-dt / 2.35);
    // Droplets can land beyond the sloping cells handled by the surf solver.
    for (const i of this.offshoreFoam) {
      if (old[i] < 0.015) this.offshoreFoam.delete(i);
      else this.foam[i] = old[i] * afloat;
    }
    for (const site of sites) {
      const { i, x, z, nx, nz, slope } = site;
      const h = height[i],
        depth = h - bed[i],
        rise = h - previous[i];
      this.wet[i] = max(h, this.wet[i] - dt * 0.065);
      const facing = nx * direction.x + nz * direction.z;
      const crest = h - SEA;
      const breaking = max(0, facing) * smoothstep(crest, 0.012, 0.17);
      // The downturned lip spills ahead of the peak (negative cosine).
      // Entrained bubbles ride the return flow even after the peak passes.
      const spill = roll[i] * site.spill * smoothstep(-phase[i], -0.06, 0.09) * smoothstep(depth, -0.02, 0.15);
      const receding = rise < 0;
      const u = receding ? -nx : direction.x,
        v = receding ? -nz : direction.z;
      // Stranded foam sticks at the high-water mark. Only the part still
      // afloat can be pulled back down the beach with the undertow.
      const drift = min(0.12, Math.abs(rise) * 7) * smoothstep(depth, -0.02, 0.09);
      const residual =
        old[i] +
        drift *
          (Math.abs(u) * (old[u > 0 ? i - 1 : i + 1] - old[i]) +
            Math.abs(v) * (old[v > 0 ? i - N : i + N] - old[i]));
      this.foam[i] = max(
        this.foam[i],
        residual * (depth < 0 ? cling : afloat),
        spill * 0.59,
        breaking * (1 - smoothstep(depth, 0.2, 1.05)) * smoothstep(depth, -0.16, 0.045)
      );
      if (this.ready[i] > sim.time || facing < 0.14 || strength < 0.025 || rise <= 0 || crest < 0.025)
        continue;
      // A face can span the whole tidal range inside one grid cell. Intersect
      // its slope with the advancing surface, including those steep faces.
      const level = max(bed[i], SEA + 0.045);
      if (h < level || previous[i] >= level || depth > min(0.72, slope * CELL * 1.35)) continue;
      let edge;
      for (const candidate of site.uphill) {
        const index = i + candidate[0] + candidate[1] * N;
        if (bed[index] >= height[index]) {
          edge = candidate;
          break;
        }
      }
      if (!edge) continue;
      const [a, b] = edge,
        next = i + a + b * N;
      const t = depth / (depth + bed[next] - height[next] || 1);
      const px = x + a * t * CELL,
        pz = z + b * t * CELL;
      const rough = clamp((slope - 0.35) * 1.5, 0, 1);
      if (this.random(0, 1) > 0.38 + 0.6 * rough) continue;
      const strike = clamp(facing * rise / dt, 0, 1);
      this.burst(px, h + (height[next] - h) * t, pz, nx, nz, rough, max(breaking, strike), vigor);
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
    const fan = rough * (0.32 + power * 0.68);
    const count = Math.floor(3 + rough * 12 + power * 6 + vigor * 10 + fan * 19);
    this.impacts.push({ x, y, z, rough, object: owner?.id });
    const jet =
      (1.15 + rough * 2.35 + power + vigor * (1.9 + 2.35 * rough) + 4.7 * fan) *
      min(1, this.waves.strength * 6);
    // Track the lip in simulation time so droplets separate from the same
    // place and at the same instant at every display rate.
    if (rough > 0.26 && jet > 2.5 && this.splashes.length < MAX_SPLASHES) {
      // One breaker can touch several grid cells on the same rock. Keep
      // the local spray but let the first sheet cover neighbouring hits.
      const covered = this.splashes.some((s) => s.owner === owner && s.age < 0.56 &&
        s.edge.some((p) => (p.x - x) ** 2 + (p.z - z) ** 2 < 0.31));
      if (!covered) this.startSheet(x, y, z, nx, nz, jet, owner);
    }
    for (let j = 0; j < count && this.drops.length - this.lipDrops < INITIAL_SPRAY; j++) {
      // The centre of the fan shoots up the face. The edges peel out
      // sideways and the light veil separates from the heavier arcs.
      const spread = rng(-1, 1);
      const across = spread * (0.5 + vigor * 1.3 + fan * 3.2);
      const along = rng(-0.34, 0.16 - 0.18 * fan) * jet;
      const fine = rng(0, 1) < 0.23;
      const lift = jet * rng(0.42, 1.08) * (1 - 0.38 * fan * spread * spread);
      const vel = new Vector3(nx * along + nz * across, lift, nz * along - nx * across);
      const pos = new Vector3(x - nx * 0.08, y + 0.04, z - nz * 0.08);
      const size = rng(0.022, 0.071) * (1 + fan * 0.45);
      this.drops.push({ pos, prev: pos.clone(), vel, age: 0, fine, size, owner });
    }
  }
  // Stamp the aerated return into the same field that the backwash transports.
  aerate(x, z, radius, strength) {
    const u = (x + HALF) / CELL, v = (z + HALF) / CELL, r = radius / CELL;
    for (let j = max(0, Math.ceil(v - r)); j <= min(N - 1, v + r); j++)
      for (let i = max(0, Math.ceil(u - r)); i <= min(N - 1, u + r); i++) {
        const k = j * N + i;
        if (bed[k] > this.waves.height[k] + 0.025) continue;
        const d = ((i - u) ** 2 + (j - v) ** 2) / (r * r);
        if (d >= 1) continue;
        this.foam[k] = max(this.foam[k], strength * (1 - d * d));
        if (!shoreline[k]) this.offshoreFoam.add(k);
      }
  }
  startSheet(x, y, z, nx, nz, jet, owner) {
    const seed = sin(x * 58.73 + z * 37.17 + y * 23.5) * 317.89;
    const splash = {
      x, y, z, nx, nz, jet, age: 0, seed: seed - Math.floor(seed),
      duration: 0, drift: new Vector3(), owner,
    };
    splash.edge = makeSheet(splash);
    this.splashes.push(splash);
  }
  shed(s, p) {
    // Water leaves the breaking edge with its velocity. Fine spray couples
    // more strongly to the wind and disperses while heavier beads fall back.
    const phase = sin(117 * p.split);
    const count = phase > 0.28 ? 4 : 3;
    for (let j = 0; j < count && this.lipDrops < MAX_SPRAY - INITIAL_SPRAY; j++) {
      const fine = j === 1;
      const vel = p.velocity.clone();
      const push = 0.08 + j * 0.32;
      const shear = sin(185 * p.split + j * 2.4) * 1.18;
      vel.x += p.dx * push - p.dz * shear;
      vel.z += p.dz * push + p.dx * shear;
      vel.y = vel.y * 0.61 + 1.22 + j * 0.59 + 0.83 * phase;
      if (fine) vel.y += 0.9;
      const size = (0.077 + 0.023 * phase) * (j ? 0.53 : 1);
      const pos = p.tip.clone();
      this.drops.push({ pos, prev: pos.clone(), vel, age: 0, size, owner: s.owner, fine, fromLip: true });
      this.lipDrops++;
    }
  }
  advanceSheets(wind, dt) {
    for (let i = this.splashes.length - 1; i >= 0; i--) {
      const s = this.splashes[i];
      s.age += dt;
      s.drift.addScaledVector(wind, dt * min(0.054, s.age * 0.19));
      for (const p of s.edge) {
        const { dx, dz, root, tip, velocity } = p;
        const before = p.t;
        if (before >= 1) continue;
        const t = p.t = clamp((s.age - p.start) / p.life, 0, 1);
        const turn = smoothstep(t, 0.13, 0.63);
        const fall = smoothstep(t, 0.46, 1);
        const base = 0.052 + p.reach * (0.07 + 0.45 * fall);
        root.set(p.x + dx * base, 0, p.z + dz * base);
        root.y = this.waves.at(root.x, root.z) - 0.09;
        const reach = 0.052 + p.reach * (0.07 + 0.52 * t + 0.68 * turn);
        velocity.copy(tip);
        tip.set(p.x + dx * reach, 0, p.z + dz * reach);
        tip.addScaledVector(s.drift, min(0.59, p.h * 0.64) * smoothstep(t, 0, 0.49));
        const level = this.waves.at(tip.x, tip.z);
        const arch = 4 * p.h * t * (1 - t);
        tip.y = level - 0.065 + arch * (1 - 0.46 * turn);
        if (before > 0) velocity.subVectors(tip, velocity).divideScalar(dt);
        if (p.emit && before < p.split && t >= p.split && tip.y > max(level, sample(bed, tip.x, tip.z)))
          this.shed(s, p);
        if (!p.landed && t > 0.5 && tip.y <= level && p.h > 0.06) {
          p.landed = true;
          this.aerate(tip.x, tip.z, 0.18 + p.h * 0.13, 0.86);
          this.aerate(root.x, root.z, 0.22, 0.79);
        }
      }
      if (s.age >= s.duration) this.splashes.splice(i, 1);
    }
  }
  // Disturb only the strip outside the moving hull. The buoyancy samples
  // sit inboard of the bow wave and never get lift from their own wake.
  boatWake(boat) {
    const { center, forward } = boat;
    const speed = boat.velocity.dot(forward);
    const strength = smoothstep(speed, 0.12, 2.6);
    if (!strength || boat.capsized) return;
    const x = forward.x, z = forward.z;
    const u = Math.round((center.x + HALF) / CELL), v = Math.round((center.z + HALF) / CELL);
    const water = this.waves.height;
    for (let j = v - 16; j <= v + 16; j++) for (let i = u - 16; i <= u + 16; i++) {
      const dx = coord(i) - center.x, dz = coord(j) - center.z;
      const along = dx * x + dz * z;
      if (along < -2.6 || along > 2.2) continue;
      const side = Math.abs(dx * z - dz * x);
      const crest = 0.92 + 0.28 * max(0, -along) - 0.18 * max(0, along) ** 2;
      const d = (side - crest) / 0.32;
      const k = j * N + i;
      if (Math.abs(d) > 1 || bed[k] >= water[k]) continue;
      const height = strength * (1 - d * d) ** 2 * smoothstep(along, -2.6, 0.8) *
        (1 - smoothstep(along, 1.65, 2.2));
      water[k] = min(SEA + 0.79, water[k] + 0.115 * height);
    }
    for (const sign of [-1, 1]) {
      for (const [a, width, radius] of [[1.45, 0.56, 0.31], [0.98, 0.79, 0.29], [-1.4, 0.72, 0.36]]) {
        this.aerate(center.x + x * a + sign * z * width, center.z + z * a - sign * x * width, radius, 0.93 * strength);
      }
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
    if (sim.boat) this.boatWake(sim.boat);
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
      const contact = sim.contact ? sim.contact(prev,pos,null) : firstContact(prev, pos, sim.grid?.along(prev, pos) ?? sim.solids, null);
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
        const bottom = sample(bed, x, z), water = waves.at(x, z);
        if (y <= max(bottom, water)) {
          if (bottom > water) sim.grassFire?.contact(x, z, 0, fine ? 0.018 : 0.075);
          if (d.fromLip && water >= bottom && vel.y < 0)
            this.aerate(x, z, 0.14 + d.size * 1.5, 0.76);
          landed = true;
          break;
        }
      }
      if (contact && !landed && contact.hit !== d.owner) {
        // Lip fragments divide the water in a strip of the sheet. Use their
        // relative volumes so finer breakup doesn't multiply the wetting.
        const water = fine ? 0.018 : 0.075;
        const target = contact.section ?? contact.hit;
        target.water += d.fromLip ? water * (d.size / 0.125) ** 3 : water;
      }
      if (landed || contact || d.age > 1.8) {
        if (d.fromLip) this.lipDrops--;
        drops[i] = drops[drops.length - 1];
        drops.pop();
      }
    }
    this.advanceSheets(sim.wind.velocity, dt);
  }
}
