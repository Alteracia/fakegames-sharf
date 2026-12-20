import { Vector3, MathUtils } from 'three';

const { smoothstep } = MathUtils;
const v = (x, y, z) => new Vector3(x, y, z);
export const up = v(0, 1, 0);
// The steepest grassy bank rises about 1.05 m per metre of travel.
// Use the same slope limit for walking, landing and fitting the tread.
const bankGrade = 1.16;
export const bankNormalY = 1 / Math.hypot(1, bankGrade);
const here = (y, normal = up, id = 'meadow') => ({ y, normal, id });
const ramp = (t, a, b) => smoothstep(t, a, b);
const band = (t, a, b, d) => ramp(t, a - d, a) * (1 - ramp(t, b, b + d));

// The meadow is piecewise planar. Sample its actual triangles rather than
// the smooth function that generated their vertices.
function hill(x, z) {
  const hollow = -0.83 * band(x, -1.65, 1.65, 2.15) * band(z, 1.3, 4.2, 1.12);
  const hummocks = band(x, -6.8, -4.1, 1.4) * band(z, -6, 3.2, 1.5);
  const ridge = 0.81 * band(z, -1.4, -0.9, 3.45);
  return (
    hollow +
    hummocks *
      (ridge +
        0.055 * Math.sin(z * 4 + x) +
        0.06 * Math.sin(x * 3 - z * 2.3) +
        0.021 * Math.cos(5.1 * x + 7 * z))
  );
}

const x0 = -11,
  z0 = -10,
  nx = 88,
  nz = 104,
  density = 4;
const grid = [];
const extras = [];
export const surfaces = new Map();
function triangle(id, a, b, c) {
  const normal = b.clone().sub(a).cross(c.clone().sub(a)).normalize();
  const face = { a, b, c, normal, id };
  if (!surfaces.has(id)) surfaces.set(id, []);
  surfaces.get(id).push(face);
  if (id !== 'meadow' && normal.y > 0.001) extras.push(face);
  return face;
}
function quad(id, a, b, c, d) {
  return [triangle(id, a, b, c), triangle(id, c, d, a)];
}
function point(x, z) {
  return v(x, hill(x, z), z);
}
for (let j = 0; j < nz; j++) {
  for (let i = 0; i < nx; i++) {
    const x = x0 + i / density,
      z = z0 + j / density,
      h = 1 / density;
    grid.push(quad('meadow', point(x, z), point(x, z + h), point(x + h, z + h), point(x + h, z)));
  }
}
// An apron outside the detailed area, with no plane underneath the ravine.
function apron(l, r, a, b) {
  quad('meadow', v(l, 0, a), v(l, 0, b), v(r, 0, b), v(r, 0, a));
}
apron(-250, x0, -250, 250);
apron(11, 250, -250, 250);
apron(x0, 11, -250, z0);
apron(x0, 11, 16, 250);

export const trunk = { radius: 0.216, y: -0.139, start: 0, end: 5.5 };
function buildLog() {
  const { radius: r, y, start, end } = trunk;
  function rim(i, z) {
    const a = (i * Math.PI) / 14;
    return v(Math.sin(a) * r, y + Math.cos(a) * r, z);
  }
  for (let i = 0; i < 28; i++) {
    const a = rim(i, start),
      b = rim(i, end),
      c = rim(i + 1, end),
      d = rim(i + 1, start);
    quad('log', a, b, c, d);
    triangle('cut', v(0, y, start), a, d);
    triangle('cut', v(0, y, end), c, b);
  }
}
buildLog();

// Flat-topped field stones with irregular bevels. Winding is outward.
function outcrop(id, x, z, rx, rz, height, bevel, segments = 9) {
  const base = hill(x, z),
    top = base + height;
  const ring = (i, h, k) => {
    const a = (i * 2 * Math.PI) / segments;
    const r = k * (1 + 0.076 * Math.cos(i * 13.4 + x));
    return v(x + rx * r * Math.sin(a), h, z + rz * r * Math.cos(a));
  };
  for (let i = 0; i < segments; i++) {
    const j = (i + 1) % segments;
    const a = ring(i, top, 0.79),
      b = ring(j, top, 0.79);
    const c = ring(i, top - bevel, 1),
      d = ring(j, top - bevel, 1);
    triangle(id, v(x, top, z), a, b);
    quad(id, a, c, d, b);
    quad(id, c, ring(i, base - 0.18, 1.08), ring(j, base - 0.18, 1.08), d);
  }
}
outcrop('stoneA', -5.06, 6.65, 0.65, 0.46, 0.113, 0.042);
outcrop('stoneB', -4.92, 8.05, 0.56, 0.52, 0.162, 0.053);
outcrop('shelf', -5, 10.45, 1.03, 1.29, 0.194, 0.04);
outcrop('rockA', -3.63, 7.44, 0.47, 0.58, 0.52, 0.21);
outcrop('rockB', -6.46, 9.24, 0.7, 0.54, 0.42, 0.16);
outcrop('rockC', -6.07, 5.92, 0.36, 0.41, 0.21, 0.1);
outcrop('rockD', -1.42, 5.61, 0.44, 0.54, 0.28, 0.15);
outcrop('rockE', 1.31, -0.34, 0.45, 0.34, 0.23, 0.08);
outcrop('rockF', -6.31, -0.41, 0.4, 0.38, 0.33, 0.09);
// A grassy spur tapers away on both sides. The broken rock face has a
// vertical drop in the middle and a clear landing area at the bottom.
function bluffPoint(x, z) {
  const edge = band(x, 6.375, 8.5, 2.375);
  const y = edge * ramp(z, -8, -2) * (1.32 + 0.12 * (1 - edge) * Math.sin(4 * x + z));
  return v(x, y, z);
}
for (let x = 4; x < 11; x += 0.25) {
  for (let z = -8; z < 3; z += 0.25) {
    quad(
      'bluff',
      bluffPoint(x, z),
      bluffPoint(x, z + 0.25),
      bluffPoint(x + 0.25, z + 0.25),
      bluffPoint(x + 0.25, z)
    );
  }
  const seam = (x) => v(x, bluffPoint(x, 3).y * 0.57, 3 + 0.045 + 0.045 * Math.sin(x * 13));
  quad('cliff', bluffPoint(x, 3), seam(x), seam(x + 0.25), bluffPoint(x + 0.25, 3));
  quad('cliff', seam(x), v(x, -0.05, 3.16), v(x + 0.25, -0.05, 3.16), seam(x + 0.25));
}

function planeY({ a, normal: n }, x, z) {
  return a.y - ((x - a.x) * n.x + (z - a.z) * n.z) / n.y;
}
export function meadowAt(x, z) {
  const i = (x - x0) * density,
    j = (z - z0) * density;
  if (i < 0 || j < 0 || i >= nx || j >= nz) return here(0);
  const a = Math.floor(i),
    b = Math.floor(j);
  const face = grid[b * nx + a][j - b >= i - a ? 0 : 1];
  return here(planeY(face, x, z), face.normal);
}
const cells = new Map();
const key = (i, j) => i + j * 1024;
for (const f of extras) {
  const { a, b, c } = f;
  for (let i = Math.floor(2 * Math.min(a.x, b.x, c.x)); i <= 2 * Math.max(a.x, b.x, c.x); i++)
    for (let j = Math.floor(2 * Math.min(a.z, b.z, c.z)); j <= 2 * Math.max(a.z, b.z, c.z); j++) {
      const k = key(i, j);
      if (!cells.has(k)) cells.set(k, []);
      cells.get(k).push(f);
    }
}
const side = (a, b, x, z) => (x - a.x) * (b.z - a.z) - (z - a.z) * (b.x - a.x);
export function surfaceAt(x, z, ceiling = Infinity, low = -Infinity) {
  let best = meadowAt(x, z);
  if (best.y > ceiling || best.y < low) best = null;
  const bucket = cells.get(key(Math.floor(x * 2), Math.floor(z * 2)));
  if (bucket)
    for (const f of bucket) {
      const { a, b, c } = f;
      if (side(a, b, x, z) < -1e-8 || side(b, c, x, z) < -1e-8 || side(c, a, x, z) < -1e-8) continue;
      const y = planeY(f, x, z);
      if (y <= ceiling && y >= low && (!best || y > best.y)) best = here(y, f.normal, f.id);
    }
  return best;
}
export function below(p, allowance = 0.1) {
  return surfaceAt(p.x, p.z, p.y + allowance) ?? meadowAt(p.x, p.z);
}

// The knee or elbow can swivel about the line between its two endpoints.
// Find the nearest direction on that circle which clears the local surface.
export function clearBend(center, axis, radius, pole, padding, side) {
  const joint = v();
  for (let i = 0; i < 3 && radius > 0.001; i++) {
    joint.copy(center).addScaledVector(pole, radius);
    const h = below(joint, 0.21);
    const gap = (joint.y - h.y) * h.normal.y - padding;
    if (gap > -0.0001) break;
    const n = h.normal.clone().projectOnPlane(axis);
    const range = n.length() * radius;
    if (range < 0.001) break;
    n.normalize();
    const target = Math.min(1, n.dot(pole) - gap / range);
    const tangent = n.clone().cross(axis);
    const sign = Math.sign(tangent.dot(pole)) || side;
    pole
      .copy(n)
      .multiplyScalar(target)
      .addScaledVector(tangent, sign * Math.sqrt(1 - target * target));
  }
}
export function onLog(x, z, margin = 0) {
  return Math.abs(x) < 0.135 + margin && z >= trunk.start - margin && z <= trunk.end + margin;
}

// A boot is supported by the actual patch under its sole. Project the heel,
// ball and toe onto the contact plane, then lift that plane out of any bumps.
export function footprint(p, yaw, ceiling) {
  const f = v(Math.sin(yaw), 0, Math.cos(yaw)),
    lateral = v(f.z, 0, -f.x);
  const hit = surfaceAt(p.x, p.z, ceiling);
  if (!hit || hit.normal.y < (hit.id === 'meadow' ? bankNormalY : 0.7)) return null;
  const samples = [];
  let y = hit.y;
  for (const dz of [-0.05, 0.046, 0.148])
    for (const dx of [-0.044, 0, 0.044]) {
      const pt = p.clone().addScaledVector(f, dz).addScaledVector(lateral, dx);
      // The toe may extend farther up a continuous bank than the ankle
      // can step. Keep the step-height cutoff for separate obstacles.
      const h = surfaceAt(pt.x, pt.z, ceiling) ?? (hit.id === 'meadow' ? meadowAt(pt.x, pt.z) : null);
      if (!h) continue;
      if (h.normal.y < 0.62) {
        if (h.y > hit.y + 0.012) return null;
        continue;
      }
      samples.push({ pt: pt.setY(h.y), dx, dz });
    }
  // Fit across the length and width of the boot. A single triangle at
  // the ankle can have a very different slope from the ball of the foot.
  let across = 0,
    along = 0,
    width = 0,
    length = 0;
  const grade = hit.id === 'meadow' ? bankGrade : 0.85;
  for (const a of samples)
    for (const b of samples) {
      const dy = b.pt.y - a.pt.y;
      if (a.dz === b.dz && b.dx > a.dx && Math.abs(dy) < grade * (b.dx - a.dx)) {
        across += dy;
        width += b.dx - a.dx;
      }
      if (a.dx === b.dx && b.dz > a.dz && Math.abs(dy) < grade * (b.dz - a.dz)) {
        along += dy;
        length += b.dz - a.dz;
      }
    }
  const n = up
    .clone()
    .addScaledVector(f, -along / (length || 1))
    .addScaledVector(lateral, -across / (width || 1))
    .normalize();
  for (const q of samples) {
    const pt = q.pt;
    q.level = pt.y + ((pt.x - p.x) * n.x + (pt.z - p.z) * n.z) / n.y;
    y = Math.max(y, q.level);
  }
  const points = samples.filter((q) => y - q.level < 0.028).map((q) => q.pt);
  if (y - hit.y > 0.065 || points.length < 3) return null;
  return { id: hit.id, anchor: p.clone().setY(y), normal: n, points };
}
