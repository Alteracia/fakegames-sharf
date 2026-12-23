import { DodecahedronGeometry, MathUtils } from 'three';

export const SEA = -1.24;
export const CELL = 0.2,
  HALF = 40,
  N = (2 * HALF) / CELL + 1;
export const coord = (i) => i * CELL - HALF;
const { sin, cos, hypot, atan2, PI } = Math;
const { smoothstep } = MathUtils;

export function groundHeight(x, z) {
  const r = hypot(x, z);
  if (r <= 14) return -0.01;
  const a = atan2(x, z);
  const shore = 19.35 + sin(a * 4 + 1.25) * 0.82 + 0.53 * sin(a * 7 + 2.2) + 0.29 * sin(13 * a + 4);
  const d = r - shore + 0.25 * sin(x * 1.4) * cos(z * 1.6);
  return -0.01 - smoothstep(r, 14, 16.9) * 2.46 * smoothstep(d, -5, 5) - 1.6 * smoothstep(d, 3, 9);
}

export const shoreRock = new DodecahedronGeometry(1);
export const rocks = [];
function stone(x, z, w, h, d, angle, color) {
  rocks.push({ x, y: groundHeight(x, z) - 0.07 * h, z, w, h, d, angle, color });
}
// The gaps in this group let a second wash reach the bank between crests.
stone(-6, 19.65, 0.87, 0.82, 0.68, 0.21, 0x645954);
stone(-6.86, 19.32, 0.68, 0.59, 0.56, -0.44, 0x584e4c);
stone(-4.42, 20.18, 0.74, 0.58, 0.59, -0.84, 0x635653);
stone(-4.79, 19.97, 0.45, 0.43, 0.33, 0.31, 0x93806a);
stone(-3.15, 21.92, 1.18, 1.4, 0.82, 0.1, 0x5e5956);
stone(-8.3, 20.66, 1.2, 1.75, 0.95, 0.58, 0x534b4c);
stone(-8.97, 21.48, 0.96, 2.38, 1.04, -0.42, 0x887568);
stone(-9.75, 21.95, 1.31, 1.79, 0.96, 0.46, 0x625e55);
stone(-10.68, 20.87, 0.86, 1.89, 1.04, 0.08, 0x97795d);
stone(-10.12, 19.1, 1.14, 1.45, 0.65, -0.21, 0x716056);
stone(-7.88, 19.64, 0.63, 0.94, 0.61, 0.8, 0x746052);
stone(-4.24, 17.92, 0.59, 0.42, 0.49, 0.42, 0xae9277);

// Keep the rocks independent of the grass and particle random streams.
let seed = 197;
function next() {
  seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
  return seed / 4294967296;
}
const palette = [0x554f4b, 0x75645b, 0x796f63, 0x89776a, 0xa0886c];
for (let i = 0; i < 78; i++) {
  const a = ((i + next()) * PI * 2) / 78,
    r = 16 + next() * 5.4;
  const x = sin(a) * r,
    z = cos(a) * r;
  if (x > -10 && x < -1.5 && z > 13) continue;
  const size = 0.38 + next() * 0.91;
  for (let k = 0; k < 4; k++) {
    const s = size * (k === 0 ? 1 : 0.2 + next() * 0.55);
    stone(
      x + (next() - 0.5) * size * 2,
      z + (next() - 0.5) * size * 2,
      s,
      s * (0.52 + next() * 0.8),
      s * (0.55 + next() * 0.45),
      a + next(),
      palette[Math.floor(next() * 5)]
    );
  }
}
for (let i = 0; i < 860; i++) {
  const a = next() * PI * 2,
    r = 16.2 + next() * 4;
  const s = 0.032 + next() ** 3 * 0.17;
  stone(sin(a) * r, cos(a) * r, s, s * 0.48, s * 0.78, a + next(), palette[Math.floor(next() * 5)]);
}

export function sample(field, x, z) {
  const u = (x + HALF) / CELL,
    v = (z + HALF) / CELL;
  const col = Math.floor(u),
    row = Math.floor(v);
  if (col < 0 || row < 0 || col >= N - 1 || row >= N - 1) return -4;
  const i = row * N + col,
    a = u - col,
    b = v - row;
  // Match PlaneGeometry's two triangles in each cell.
  return a + b <= 1
    ? field[i] * (1 - a - b) + field[i + 1] * a + field[i + N] * b
    : field[i + N + 1] * (a + b - 1) + field[i + N] * (1 - a) + field[i + 1] * (1 - b);
}

// Rasterise the same facets used by the instanced rocks into the bathymetry.
// A height field treats the rock beneath each upper face as solid.
function stamp(field, r) {
  const p = shoreRock.attributes.position,
    c = cos(r.angle),
    s = sin(r.angle);
  function point(i) {
    return [
      (r.x + HALF + c * p.getX(i) * r.w + s * p.getZ(i) * r.d) / CELL,
      (r.z + HALF - s * p.getX(i) * r.w + c * p.getZ(i) * r.d) / CELL,
      r.y + p.getY(i) * r.h,
    ];
  }
  for (let k = 0; k < p.count; k += 3) {
    const [x, z, y] = point(k),
      [u, v, b] = point(k + 1),
      [m, n, d] = point(k + 2);
    const det = (u - x) * (n - z) - (m - x) * (v - z);
    if (Math.abs(det) < 1e-8) continue;
    for (let j = Math.ceil(Math.min(z, v, n)); j <= Math.max(z, v, n); j++)
      for (let i = Math.ceil(Math.min(x, u, m)); i <= Math.max(x, u, m); i++) {
        const f = ((i - x) * (n - z) - (j - z) * (m - x)) / det;
        const g = ((j - z) * (u - x) - (i - x) * (v - z)) / det;
        if (f >= 0 && g >= 0 && f + g <= 1)
          field[j * N + i] = Math.max(field[j * N + i], y + f * (b - y) + g * (d - y));
      }
  }
}

export const bed = new Float32Array(N * N);
for (let z = 0; z < N; z++) for (let x = 0; x < N; x++) bed[z * N + x] = groundHeight(coord(x), coord(z));
// A crest rolls over the broad underwater slope. Individual rocks interrupt
// the sheet and take impacts without making the whole wave fold around them.
export const beach = bed.slice();
for (const r of rocks) stamp(bed, r);
