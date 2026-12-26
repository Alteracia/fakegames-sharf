import * as T from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { randomStream } from './environment-model.js';
import { bed, N, CELL, sample } from './environment-coast.js';
import { trunkIndex } from './environment-sections.js';
import { seasons, section } from './environment-trees.js';

const { sin, cos, PI } = Math;
const v = (x, y, z) => new T.Vector3(x, y, z);
const up = v(0, 1, 0);
const radial = (angle, distance, height) => v(cos(angle) * distance, height, sin(angle) * distance);
const rgb = n => new T.Color(n);
const bark = { oak: 0x725441, birch: 0xdbd6c6, aspen: 0xb9b99b, spruce: 0x715341, pine: 0x77523e };
const summer = { oak: 0x627732, birch: 0x82963e, aspen: 0x8a9b45, spruce: 0x325244, pine: 0x486845 };
const autumn = { oak: 0xb14b20, birch: 0xe59a21, aspen: 0xffc235 };

// A single vertex buffer serves both levels of detail. Indices run in
// three ranges [distant only | common | close only].
export class Sprigs {
  constructor(rng, structuralCount = 0) {
    this.rng = rng;
    if (structuralCount) {
      this.bindings = [];
      this.shoots = [];
      this.joint = 0;
      this.structuralCount = structuralCount;
    }
    this.positions = [];
    this.colors = [];
    this.uv = [];
    this.traits = [];
    this.far = [];
    this.near = [];
    this.main = [];
    this.seams = [];
    this.blends = [];
  }
  vertex(p, color, shade, u, w, bend, kind, seed) {
    this.positions.push(p.x, p.y, p.z);
    if (this.bindings) this.bindings.push(this.joint);
    this.colors.push(color.r * shade, color.g * shade, color.b * shade);
    this.uv.push(u, w);
    this.traits.push(bend, kind, seed);
  }
  // Bind the entire shoot, including its paper foliage, to one pivot.
  // Child attachments are recorded in the same frame as the woody skeleton.
  attach(path, parent, order) {
    const root = path[0];
    return this.addJoint(parent, root.p, path.at(-1).p, root.r, order);
  }
  addJoint(parent, pivot, end, radius, order) {
    this.joint = this.structuralCount + this.shoots.length;
    this.shoots.push([parent, pivot.toArray(), end.toArray(), radius, order]);
    return this.joint;
  }
  // Sweep a furrowed, tapering ring along a crooked twig. Keep the same
  // radial grooves along its length so the bark reads like scored clay.
  rod(points, radii, color, sides, flex = 0, fine = false, tipFlex = flex, joints) {
    const rng = this.rng, indices = fine ? this.near : this.main;
    const ridges = Array.from({ length: sides }, () => rng(0.86, 1.12));
    let length = 0, side;
    const seed = rng();
    for (let j = 0; j < points.length; j++) {
      if (joints) this.joint = joints[j];
      const p = points[j], prev = points[Math.max(0, j - 1)];
      length += p.distanceTo(prev);
      const axis = points[Math.min(j + 1, points.length - 1)].clone().sub(prev).normalize();
      if (!side) side = Math.abs(axis.x) < 0.9 ? v(1, 0, 0) : v(0, 0, 1);
      side.addScaledVector(axis, -side.dot(axis)).normalize();
      const other = axis.clone().cross(side);
      const f = j / (points.length - 1);
      for (let k = 0; k <= sides; k++) {
        const a = 2 * PI * k / sides + 0.15 * sin(j * 0.76 + seed * 5);
        const ridge = ridges[k % sides], r = radii[j] * ridge;
        const q = p.clone().addScaledVector(side, r * cos(a)).addScaledVector(other, r * sin(a));
        const ix = this.positions.length / 3;
        const shade = (0.76 + 0.28 * f) * ridge ** 2 * rng(0.84, 1.14);
        this.vertex(q, color, shade, k / sides, length, flex + (tipFlex - flex) * f, 0, seed);
        if (j && k) indices.push(ix - sides - 2, ix - sides - 1, ix, ix - sides - 2, ix, ix - 1);
      }
    }
  }
  leaf(base, angle, size, rise, color, kind, shade, fine = false, flex = 1) {
    const ix = this.positions.length / 3;
    const edge = radial(angle + PI / 2, size * (kind === 2 ? 0.12 : 0.37), size * this.rng(-0.2, 0.2));
    const dir = radial(angle, size, rise);
    const center = base.clone().addScaledVector(dir, 0.46);
    const seed = this.rng();
    const card = (p, value, u, w) => this.vertex(p, color, value * shade, u, w, flex, kind, seed);
    card(base, 0.54, 0.5, 0);
    const indices = fine ? this.near : this.main;
    if (kind === 1 && size > 0.06) {
      const shoulder = base.clone().addScaledVector(dir, 0.26);
      const nearTip = center.clone().addScaledVector(dir, 0.22);
      card(shoulder.clone().addScaledVector(edge, -0.91), 0.93, 0.05, 0.26);
      card(nearTip.clone().addScaledVector(edge, -0.82), 1.19, 0.09, 0.68);
      card(base.clone().add(dir), 1.28, 0.5, 1);
      card(nearTip.addScaledVector(edge, 0.7).addScaledVector(up, size * 0.13), 1, 0.85, 0.68);
      card(shoulder.addScaledVector(edge, 0.93).addScaledVector(up, size * 0.12), 0.83, 0.96, 0.26);
      indices.push(ix,ix+1,ix+2, ix,ix+2,ix+3, ix,ix+3,ix+4, ix,ix+4,ix+5);
    } else {
      card(center.clone().sub(edge), 1.1, 0, 0.46);
      card(base.clone().add(dir), 1.28, 0.5, 1);
      card(center.add(edge).addScaledVector(up, size * 0.12), 0.83, 1, 0.46);
      indices.push(ix, ix + 1, ix + 2, ix, ix + 2, ix + 3);
    }
  }
  finish() {
    const geo = new T.BufferGeometry();
    for (const [name, data, size] of [
      ['position', this.positions, 3], ['color', this.colors, 3], ['uv', this.uv, 2], ['plant', this.traits, 3],
    ]) geo.setAttribute(name, new T.Float32BufferAttribute(data, size));
    if (this.bindings) {
      geo.setAttribute('branch', new T.Uint16BufferAttribute(this.bindings, 1));
      geo.userData.shoots = this.shoots;
    }
    geo.setIndex(this.main.concat(this.near));
    geo.computeVertexNormals();
    const normal = geo.attributes.normal;
    for (const [a, b] of this.seams) {
      const n = v().fromBufferAttribute(normal, a).add(v().fromBufferAttribute(normal, b)).normalize();
      normal.setXYZ(a, n.x, n.y, n.z);
      normal.setXYZ(b, n.x, n.y, n.z);
    }
    for (const [i, parent, weight] of this.blends) {
      const n = v().fromBufferAttribute(normal, i).lerp(parent, weight).normalize();
      normal.setXYZ(i, n.x, n.y, n.z);
    }
    if (this.far.length) {
      // Only the detailed surface should contribute to the normals.
      geo.setIndex(this.far.concat(this.main, this.near));
      geo.setDrawRange(this.far.length, Infinity);
    }
    geo.userData.closeStart = this.far.length;
    geo.userData.distant = this.far.length + this.main.length;
    return geo;
  }
}

// The root flare, stem and large limbs have enough cross sections to
// sculpt the cambium. Small twigs still use the cheaper Sprigs sweep.
function barkSweep(g, tree, path, color, sides, parent = null, roots = []) {
  const { rng, far, near } = g;
  const stem = !parent, oak = tree.species === 'oak';
  const seed = stem ? (tree.seed % 97) / 97 : rng();
  // More rings close to the junction resolve the gentle flare even on
  // long, slim branches. The samples stay on the physical centreline.
  if (parent) {
    const n = path.length - 1;
    const rings = [];
    for (let i = 0; i < n; i++) {
      const length = path[i].p.distanceTo(path[i + 1].p);
      const pieces = i < 4 && path[0].r > 0.024 ? Math.min(5, Math.ceil(length / (0.53 * path[0].r))) : 1;
      for (let k = 0; k < pieces; k++) rings.push(section(path, (i + k / pieces) / n));
    }
    rings.push(path[n]);
    path = rings;
  }
  const first = g.positions.length / 3;
  const stride = sides + 1, n = path.length - 1;
  let side, length = 0;
  for (let j = 0; j <= n; j++) {
    const { p, r, flex, y } = path[j], prev = path[Math.max(0, j - 1)].p;
    if (path[j].joint !== undefined) g.joint = path[j].joint;
    const axis = path[Math.min(j + 1, n)].p.clone().sub(prev).normalize();
    if (stem) {
      // Horizontal cuts share a loop, grain and UVs with the stump.
      side = v(1, 0, 0);
      axis.copy(up);
      length = y;
    } else {
      length += p.distanceTo(prev);
      if (!side) side = Math.abs(axis.x) < 0.9 ? v(1, 0, 0) : v(0, 0, 1);
      side.addScaledVector(axis, -side.dot(axis)).normalize();
    }
    const other = axis.clone().cross(side);
    const f = 1 - r / path[0].r;
    const tint = color.clone();
    const level = stem ? y : p.y + tree.trunk.half.y + tree.cut;
    tint.lerp(rgb(0x48392c), 0.88 * Math.exp(-level / (tree.radius * 2.3)));
    if (tree.species === 'pine') tint.lerp(rgb(0xbc7c53), Math.min(1, level / tree.height));
    if (parent) tint.lerp(rgb(0x513b30), Math.min(0.98, f * f + f * 0.042 / path[0].r));
    const sockets = stem && path === tree.leader && (j !== 0 || !tree.cut)
      ? tree.limbs.filter(b => Math.abs(b.root.p.y - p.y) < b.spine[0].r * 4) : [];
    for (let k = 0; k <= sides; k++) {
      const u = k / sides, a = 2 * PI * u + 0.084 * sin(seed * 19 + 3.3 * length);
      const dir = side.clone().multiplyScalar(cos(a)).addScaledVector(other, sin(a));
      // Long ridges twist around the stem, with shorter ridges following
      // the grain. Use a periodic profile so the UV seam stays closed.
      const wave = a + seed * 12 + length * 0.28;
      const fluting = 0.048 * sin(5 * wave) + 0.032 * sin(9 * a - length * 2.1)
        + 0.021 * sin(17 * a + seed * 53 + length * 4);
      let swell = fluting * (oak ? 1.24 : tree.species === 'aspen' ? 0.45 : 0.78);
      let shade = 0.96 + 1.12 * swell;
      let warp = 0;
      if (stem) {
        for (const root of roots) {
          const d = (1 - cos(a + root.angle)) * 14 + (y / root.h) ** 2 * 2.8;
          if (!tree.cut || j < n) swell += 0.41 * Math.exp(-d);
        }
        // Old branch wounds are recessed into the stem, with a raised
        // rim and curved grain where new wood grew around the scar.
        for (const scar of g.scars) {
          if (y === tree.cut) break;
          const dy = (y - scar.y) / (scar.r * 2.2);
          if (Math.abs(dy) > 2.6) continue;
          const dx = 2 * sin((a + scar.angle) / 2) * r / (scar.r * 1.29);
          const d = dx * dx + dy * dy, ring = Math.exp(-1.9 * (d - 1) ** 2);
          swell += 0.093 * ring - 0.1 * Math.exp(-d * 4);
          warp += 0.06 * dx * Math.exp(-d * 0.67);
          shade *= 1 - 0.71 * Math.exp(-d * 2) + 0.11 * ring;
        }
        // Pull the grain up the lower sides of each lateral before it
        // divides, leaving a crease above the crotch.
        for (const b of sockets) {
          const gap = (p.y - b.root.p.y) / b.spine[0].r;
          const ridge = Math.exp(-((gap + 0.51) ** 2) * 0.32 - (1 - cos(a + b.angle)) * 4.7);
          swell += 0.19 * ridge;
          shade -= 0.11 * ridge;
        }
      }
      const q = p.clone().addScaledVector(dir, r * (1 + swell));
      const ix = g.positions.length / 3;
      if (parent && j < n * 0.55) {
        // Measure the clearance from the parent's bark on each side of
        // the branch. Flare the cuff farther down its underside, then
        // blend shading normals from the parent into the emerging wood.
        const normal = q.clone().sub(parent.p);
        normal.addScaledVector(parent.axis, -normal.dot(parent.axis));
        const gap = (normal.length() - parent.r) / path[0].r;
        const under = Math.max(0, -dir.dot(parent.axis));
        const collar = Math.exp(-((gap - 0.06) ** 2) / (0.51 + 1.68 * under));
        q.addScaledVector(dir, r * collar * (0.29 + 0.61 * under));
        shade *= 1 - 0.065 * collar;
        if (collar > 0.01) g.blends.push([ix, normal.normalize(), 0.93 * collar]);
      }
      g.vertex(q, tint, shade, u - warp, length, flex, 0, seed);
      if (j && k) near.push(ix-stride-1, ix-stride, ix, ix-stride-1, ix, ix-1);
    }
    g.seams.push([first + stride * j, first + stride * j + sides]);
  }
  // Preserve the actual bend at distance, with fewer samples around it.
  const step = stem ? 4 : sides > 9 ? 3 : 2;
  for (let j = 0; j < n; j += 3) {
    for (let k = 0; k < sides; k += step) {
      const i = first + stride * j + k, b = i + stride * Math.min(3, n - j);
      const w = Math.min(step, sides - k);
      far.push(i, i+w, b+w, i, b+w, b);
    }
  }
  if (stem) {
    // Separate normals on the exposed heartwood. The moving tip of the
    // leader is hidden in its terminal spray.
    const bottom = path === tree.leader;
    const start = bottom ? first : first + n * stride;
    const end = g.positions.length / 3;
    for (let k = 0; k <= sides; k++) {
      const p = v().fromArray(g.positions, (start + k) * 3);
      g.vertex(p, rgb(0xb78a58), 0.77, k / sides, 0, 0, 0, seed);
    }
    g.vertex(path[bottom ? 0 : n].p, rgb(0xefca86), 1, 0.5, 0.5, 0, 0, seed);
    for (let k = 0; k < sides; k++)
      g.main.push(end + k + Number(bottom), end + k + Number(!bottom), end + sides + 1);
  }
}

function rootFlare(g, t, path, color) {
  const { rng } = g, roots = [];
  if (t.cut && path === t.leader) return roots;
  const { radius, base } = t, foot = path[0].p;
  const count = t.species === 'oak' ? 6 : 4;
  for (let i = 0; i < count; i++) {
    const angle = 2 * PI * i / count + rng(-0.49, 0.49);
    const h = radius * rng(1.6, 3.1), r = radius * rng(0.31, 0.55);
    roots.push({ angle, h });
    const turn = rng(-0.56, 0.56), span = radius * rng(2.2, 4.3);
    const rootPoint = (a, d, rise) => {
      const offset = radial(a, d, 0);
      const ground = sample(bed, base.x + offset.x, base.z + offset.z) - (base.y - t.cut);
      return foot.clone().add(offset).addScaledVector(up, Math.max(-0.14, ground + rise));
    };
    const points = new T.CatmullRomCurve3([
      foot.clone().add(radial(angle, radius * 0.46, h)),
      rootPoint(angle, radius * 1.09, h * 0.42),
      rootPoint(angle + turn * 0.34, radius * 1.48, r * 0.42),
      rootPoint(angle + turn, span * 0.83, -0.02),
      rootPoint(angle + turn * 0.62, span, -0.083),
    ]).getPoints(10);
    const brown = color.clone().lerp(rgb(0x453526), 0.8);
    g.rod(points, points.map((_, j) => r * (1.09 - j * 0.105)), brown, 9);
    for (let j = 5; j < 9; j += 2) {
      const p = points[j], phi = angle + rng(-1.28, 1.28);
      g.rod([p, p.clone().add(radial(phi, 0.14, -0.039)), p.clone().add(radial(phi + 0.25, 0.33, -0.12))],
        [r * 0.37, r * 0.23, 0.003], brown, 4, 0.12, true);
    }
  }
  return roots;
}

// Scars, snapped pegs and dead side shoots on the bare lower bole.
function snags(g, t, path, color) {
  const { rng } = g;
  const low = t.limbs[0].root.p.y + t.trunk.half.y + t.cut;
  const count = t.species === 'pine' ? 15 : t.species === 'oak' ? 4 : 8;
  for (let i = 0; i < count; i++) {
    const f = (i + 0.3) / count, y = low * (0.23 + f * 0.76);
    const u = (y - path[0].y) / (path.at(-1).y - path[0].y);
    if (u < 0.02 || u > 0.98) continue;
    const root = section(path, u), angle = i * 2.4 + t.seed + rng(-0.32, 0.32);
    const stub = t.conifer && f > 0.48 && rng() < 0.73;
    const r = root.r * rng(0.13, 0.29);
    if (!stub) {
      g.scars.push({ angle, y, r });
      continue;
    }
    const p = root.p, cap = p.clone().add(radial(angle, root.r + r * 0.46, r * 0.37));
    const woody = color.clone().lerp(rgb(0x33231a), 0.63);
    const end = cap.clone().add(radial(angle, rng(0.09, 0.52), rng(-0.15, 0.17)));
    const mid = cap.clone().lerp(end, 0.48).addScaledVector(up, 0.054);
    const dead = shoot([p, cap, mid, end], 8, r, 0, 0.085);
    // The short dead spur and its side twig burn as one shoot.
    if (path === t.leader) g.attach(dead, 0, 3);
    barkSweep(g, t, dead, woody, 9, root);
    g.rod([mid, mid.clone().add(radial(angle + 0.8, 0.08, 0.11)), mid.clone().add(radial(angle + 1.1, 0.15, 0.14))],
      [0.012, 0.006, 0.001], woody, 4, 0.06, true, 0.15);
    g.joint = 0;
  }
}

// A folded leaf grows from its petiole. Birch has a pointed blade, aspen
// a round one and the larger oak leaves have two pairs of shallow lobes.
const outlines = {
  birch: [[0.21, 0.86], [0.39, 1], [0.69, 0.57]],
  aspen: [[0.23, 0.82], [0.52, 1.05], [0.83, 0.68]],
  oak: [[0.22, 0.63], [0.35, 0.41], [0.52, 0.96], [0.63, 0.67], [0.79, 0.88]],
};
export function broadLeaf(g, root, a, size, color, shade, species, tilt) {
  const { rng } = g, seed = rng();
  const slope = tilt ?? (rng(-0.94, 0.69) - (species === 'birch' ? 0.31 : 0));
  const blade = radial(a, size, size * slope);
  const wing = radial(a + PI / 2, size * (species === 'aspen' ? 0.51 : 0.38), size * rng(-0.35, 0.35));
  const indices = g.near;
  const start = g.positions.length / 3;
  const add = (p, value, u, w, bend) => g.vertex(p, color, value * shade, u, w, bend, 1, seed);
  add(root.p, 0.54, 0.5, 0, root.flex);
  const tip = root.p.clone().add(blade);
  add(tip, 1.19, 0.5, 1, 1);
  let prev = start;
  for (const [f, w] of outlines[species]) {
    const mid = root.p.clone().addScaledVector(blade, f).addScaledVector(up, size * sin(f * PI) * 0.17);
    mid.addScaledVector(wing, (seed - 0.5) * 0.42 * sin(f * PI));
    const bend = root.flex + (1 - root.flex) * f;
    const i = g.positions.length / 3;
    add(mid.clone().addScaledVector(wing, -w), 0.89 + f * 0.28, 0.5 - w * 0.47, f, bend);
    add(mid.addScaledVector(wing, w).addScaledVector(up, size * 0.09), 0.72 + f * 0.27, 0.5 + w * 0.47, f, bend);
    if (prev === start) indices.push(start, i, i+1);
    else indices.push(prev, i, i+1, prev, i+1, prev+1);
    prev = i;
  }
  indices.push(prev, start+1, prev+1);
  // One folded diamond at distance retains the location and color of
  // every leaf, including its thinning seed.
  const wide = start + (species === 'oak' ? 6 : 4);
  g.far.push(start, wide, start+1, start, start+1, wide+1);
}

function shoot(points, n, radius, flex, tipFlex) {
  const curve = Array.isArray(points) ? new T.CatmullRomCurve3(points) : points;
  return curve.getPoints(n).map((p, i) => ({
    p, r: radius * (1 - 0.92 * i / n), flex: flex + (tipFlex - flex) * i / n,
  }));
}

function twig(g, path, color, sides, fine) {
  g.rod(path.map(s => s.p), path.map(s => s.r), color, sides, path[0].flex, fine, path.at(-1).flex);
}

function broadSpray(g, t, branch, scale) {
  const { rng } = g, { species } = t;
  const oak = species === 'oak', birch = species === 'birch';
  const brown = rgb(0x51382b);
  const count = oak ? 8 : birch ? 5 : 4;
  for (let i = 0; i < count; i++) {
    // Fork repeatedly along the parent. Shorter shoots fill the light
    // gaps at the ends. Leave large windows between the main limbs.
    const u = 0.34 + 0.66 * (i + rng(0.1, 1)) / count;
    const base = section(branch.spine, i === count - 1 ? 1 : u);
    const a = branch.angle + (i % 2 ? -1 : 1) * rng(0.37, 1.61);
    const length = scale * rng(0.42, 0.91) * (1.22 - 0.51 * u);
    const reach = length * (oak ? 1.22 : birch ? 0.94 : 0.61);
    const rise = length * rng(oak ? 0.26 : 0.51, 1.23);
    const dir = rng(-0.41, 0.41);
    const at = (s, h, turn) => base.p.clone().add(radial(a + dir * turn, reach * s, rise * h));
    const fork = shoot([base.p, at(0.32, 0.27, 1), at(0.62, rng(0.37, 0.76), 0.35),
      at(0.8, 0.77, -0.3), at(1, 1, 0)], 8, Math.min(0.047, base.r * 0.56 + 0.007),
      base.flex, 0.72);
    const forkJoint = g.attach(fork, base.joint, 3);
    if (fork[0].r > 0.018) barkSweep(g, t, fork, rgb(bark[species]), 8, base);
    else twig(g, fork, brown, 5, false);
    const tint = rgb(summer[species]).offsetHSL(rng(-0.029, 0.024), 0, rng(-0.052, 0.049));
    const shade = rng(0.74, 1.24) * (1 + 0.1 * base.p.y);
    const sprays = oak || birch ? 7 : 6;
    for (let j = 0; j < sprays; j++) {
      const root = section(fork, j === sprays - 1 ? 1 : rng(0.21, 0.48) + j * 0.08);
      const phi = a + j * 2.4 + rng(-0.31, 0.31);
      const out = rng(0.16, 0.44) * scale;
      const upturn = scale * rng(0.025, 0.33);
      const drop = birch ? rng(0.11, 0.95) * scale : rng(-0.18, 0.2);
      // Lower birch switches hang freely. Stiffer, younger shoots in the
      // crown keep their lift. Leave the stem tangent to the new growth.
      const start = root.p.clone().addScaledVector(root.axis, out * 0.24)
        .add(radial(phi - 0.19, out * 0.54, upturn * 0.67));
      const bow = root.p.clone().add(radial(phi + 0.15, out * (birch ? 1.41 : 0.94), upturn * 1.2));
      const end = root.p.clone().add(radial(phi + 0.28, out * 1.44, upturn - drop));
      const stem = shoot(new T.CubicBezierCurve3(root.p, start, bow, end),
        birch ? 8 : 5, rng(0.0043, 0.009), root.flex, 0.97);
      g.attach(stem, forkJoint, 4);
      twig(g, stem, brown, 3, true);
      const side = rng(-0.62, 0.62);
      const n = birch ? 15 : 12;
      for (let k = 0; k < n; k++) {
        const node = section(stem, 0.09 + 0.91 * (k + rng()) / n);
        const size = rng(0.066, 0.147) * scale * (oak ? 1.14 : birch ? 0.86 : 1);
        broadLeaf(g, node, phi + k * 2.39 + side, size, tint, shade * rng(0.68, 1.4), species);
      }
    }
  }
}

// Fan out a few narrow paper needles at each node, lit along the tips.
// Their shared bases keep the bundles attached as the twig bends.
function needles(g, shoot, angle, scale, color, pine) {
  const { rng } = g;
  const shade = rng(0.74, 1.32);
  for (let k = 0; k < 10; k++) {
    const f = (k + 0.7) / 10;
    const { p, flex } = section(shoot, f);
    const phi = angle + (k % 2 ? 1 : -1) * rng(0.28, 1.24);
    const size = scale * rng(0.115, 0.221) * (1.1 - f * 0.26);
    const lift = pine ? rng(0.03, 0.91) : rng(-1.25, 0.04);
    const tip = p.clone().add(radial(phi, size, size * lift));
    const edge = radial(phi + PI / 2, size * 0.1, size * rng(-0.065, 0.065));
    const i = g.positions.length / 3, seed = rng();
    const add = (q, value, u, w) => g.vertex(q, color, value * shade * (0.62 + 0.65 * f), u, w,
      flex + (1 - flex) * w, 2, seed);
    add(p, 0.66, 0.5, 0);
    const mid = p.clone().lerp(tip, 0.42);
    add(mid.clone().sub(edge), 1.04, 0, 0.42);
    add(tip, 1.38, 0.5, 1);
    add(mid.add(edge), 0.93, 1, 0.42);
    add(tip.clone().add(radial(phi + 1.38, size * 0.32, size * 0.14)), 1.32, 1, 1);
    g.near.push(i,i+1,i+2, i,i+2,i+3, i,i+3,i+4);
    // Merge the two needles into one rather than thinning entire sprays.
    g.far.push(i, i+2, i+4);
  }
}

function coniferSpray(g, t, path, angle, scale, parent = 0) {
  const { rng } = g, pine = t.species === 'pine';
  const color = rgb(summer[t.species]).offsetHSL(rng(-0.023, 0.025), 0, rng(-0.027, 0.055));
  const n = pine ? 14 : 18;
  for (let j = 0; j < n; j++) {
    const f = (j + 1) / n;
    const base = section(path, f);
    const phi = angle + (j % 2 ? 1 : -1) * rng(0.58, 1.42) * (1.22 - f * 0.63);
    const reach = (1 - 0.54 * f) * scale * rng(0.24, 0.58);
    const rise = pine ? rng(0.06, 0.27) * scale : reach * rng(-1.32, -0.21);
    const mid = base.p.clone().add(radial(phi + rng(-0.16, 0.16), reach * 0.61, rise * 0.46 - 0.042 * scale));
    const tip = base.p.clone().add(radial(phi, reach, rise));
    const spray = shoot([base.p, mid, tip], 3, 0.009 * scale, base.flex, 0.89);
    g.attach(spray, base.joint ?? parent, 4);
    twig(g, spray, rgb(0x58432f), 3, true);
    needles(g, spray, phi, scale, color, pine);
  }
}

function pineFans(g, t, branch, scale) {
  const { rng } = g;
  // Scots pine carries most of its needles in irregular pads on the
  // sunlit ends of the branch. Keep the inner forks exposed.
  for (let i = 0; i < 5; i++) {
    const root = section(branch.spine, 0.44 + i * 0.14);
    const a = branch.angle + (i % 2 ? 1 : -1) * rng(0.16, 1.31);
    const r = rng(0.24, 0.7) * scale, h = rng(0.08, 0.34) * scale;
    const fan = shoot([root.p, root.p.clone().add(radial(a + 0.23, r * 0.51, h * 0.18)),
      root.p.clone().add(radial(a, r, h))], 5, 0.017, root.flex, 0.63);
    const fanJoint = g.attach(fan, root.joint, 3);
    twig(g, fan, rgb(0x674534), 5, false);
    coniferSpray(g, t, fan, a, scale, fanJoint);
  }
}

// Smaller, less regular boughs grow in the space between spruce whorls,
// especially where the main limbs thin out just below the spire.
function spruceFill(g, tree, scale) {
  const { rng } = g;
  for (let i = 0; i < 27; i++) {
    const f = rng(0.39, 0.98);
    const root = section(tree.leader, f);
    const a = i * 2.4 + rng(-0.74, 0.74);
    const r = (0.12 + 0.93 * (1 - f)) * scale, h = rng(-0.11, 0.23);
    const bough = shoot([root.p, root.p.clone().add(radial(a + 0.18, r * 0.53, h * 0.5 - 0.052)),
      root.p.clone().add(radial(a, r, h))], 4, r * 0.032, 0, 0.58);
    const boughJoint = g.attach(bough, 0, 3);
    twig(g, bough, rgb(0x513b30), 4, false);
    const c = rgb(summer.spruce).multiplyScalar(rng(0.87, 1.29));
    for (let j = 0; j < 5; j++) {
      const base = section(bough, (j + 1) / 5);
      const phi = a + (j % 2 ? 1 : -1) * rng(0.29, 1.31);
      const tip = base.p.clone().add(radial(phi, 0.12, -0.19));
      const spray = shoot([base.p, base.p.clone().lerp(tip, 0.46).addScaledVector(up, 0.043), tip],
        3, 0.006, base.flex, 0.84);
      g.attach(spray, boughJoint, 4);
      twig(g, spray, rgb(0x51412e), 3, true);
      needles(g, spray, phi, scale * 0.79, c, false);
    }
  }
}

export function treeGeometry(tree, stump = false) {
  const { leader, species, height } = tree;
  const rng = randomStream(tree.seed + 8);
  const g = new Sprigs(rng, tree.rig.structuralCount), trunkColor = rgb(bark[species]);
  const path = stump ? tree.stumpPath : leader;
  const roots = rootFlare(g, tree, path, trunkColor);
  g.scars = [];
  snags(g, tree, path, trunkColor);
  barkSweep(g, tree, path, trunkColor, 44, null, roots);
  if (stump) return g.finish();
  const scale = T.MathUtils.clamp(height / 4.8, 0.79, 1.19);
  for (const b of tree.limbs) {
    const r = b.spine[0].r;
    barkSweep(g, tree, b.spine, trunkColor, r > 0.046 ? 18 : 8, b.root);
    if (species === 'spruce') {
      const size = scale * (1 - 0.96 * b.root.p.y / height);
      coniferSpray(g, tree, b.spine, b.angle, size);
    } else if (species === 'pine') pineFans(g, tree, b, scale);
    else broadSpray(g, tree, b, scale);
  }
  if (species === 'spruce') spruceFill(g, tree, scale);
  if (tree.conifer) {
    const tip = leader.slice(-5);
    for (let i = 0; i < 4; i++) coniferSpray(g, tree, tip, i * PI / 2, species === 'pine' ? 0.86 : 0.38);
  }
  return g.finish();
}

const terrain = new T.DataTexture(bed, N, N, T.RedFormat, T.FloatType);
terrain.needsUpdate = true;

export function branchPalette(material, count) {
  const rows = Math.ceil(count / 64);
  const data = new Float32Array(128 * rows * 4);
  data[3] = 1; // identity transform for trunk, stump and roots
  const pose = new T.DataTexture(data, 128, rows, T.RGBAFormat, T.FloatType);
  pose.needsUpdate = true;
  material.addEventListener('dispose', () => pose.dispose());
  return pose;
}

// Each shrub uses a contiguous slice of the same texture. Apply the
// joint in local space before Three transforms the instance or its shadow.
export function skinBranches(shader, pose, stride = 0) {
  shader.uniforms.branchPose = { value: pose };
  shader.vertexShader = `
    attribute float branch;
    uniform highp sampler2D branchPose;
    vec3 rotateJoint(vec4 q,vec3 p) {
      return p + 2. * cross(q.xyz, cross(q.xyz,p) + q.w*p);
    }
    ` + shader.vertexShader.replace('#include <uv_vertex>', `
    #include <uv_vertex>
    int joint = int(branch) ${stride ? '+ gl_InstanceID * ' + stride : ''};
    ivec2 address = ivec2((joint % 64)*2, joint / 64);
    vec4 orientation = texelFetch(branchPose,address,0);
    vec3 offset = texelFetch(branchPose,address + ivec2(1,0),0).xyz;
    `).replace('#include <beginnormal_vertex>', `
    #include <beginnormal_vertex>
    objectNormal = rotateJoint(orientation,objectNormal);
    #ifdef USE_TANGENT
      objectTangent = rotateJoint(orientation,objectTangent);
    #endif
    `).replace('#include <begin_vertex>', `
    #include <begin_vertex>
    transformed = rotateJoint(orientation,position) + offset;
    `);
}

// A single section ID per vertex keeps close and distant geometry, picking,
// and the shadow pass in sync. Secondary forks and twigs share the quick
// burn of their local crown cluster, even after seasonal leaf fall.
function bindFire(mesh, t, stump) {
  const box = stump ? t.stump : t.trunk;
  const { position, plant, branch } = mesh.geometry.attributes;
  const ids = new Uint16Array(position.count);
  const limbs = [];
  if (!stump) {
    for (const limb of t.limbs) limbs[limb.baseJoint] = limbs[limb.tipJoint] = limb;
    // Extra spruce boughs attach directly to the leader. Match them to
    // nearby foliage so selecting one does not ignite the distant tip.
    t.rig.shoots.forEach(([parent, , end], i) => {
      const index = t.rig.structuralCount + i;
      if (parent) limbs[index] = limbs[parent];
      else if (end[1] < t.trunk.half.y - 0.35) {
        const p = v().fromArray(end);
        limbs[index] = t.limbs.reduce((a, b) =>
          a.end.distanceToSquared(p) < b.end.distanceToSquared(p) ? a : b
        );
      }
    });
  }
  const split = box.sections.length;
  for (let i = 0; i < ids.length; i++) {
    const joint = branch.getX(i);
    const limb = limbs[joint];
    const thin = joint >= t.rig.structuralCount || plant.getY(i) > 0.5;
    ids[i] = thin
      ? split + (limb?.leaves.index ?? t.crown.sections.length - 1)
      : (limb?.wood.index ?? trunkIndex(box, position.getY(i)));
  }
  mesh.geometry.setAttribute('fuelIndex', new T.BufferAttribute(ids, 1));
  // Row zero holds live fuel and one extra sample across the stump seam.
  // Row one describes the rest-space collar where each limb meets the stem.
  const width = split + (stump ? 0 : t.crown.sections.length) + 1;
  const data = new Float32Array(8 * width);
  const map = new T.DataTexture(data, width, 2, T.RGBAFormat, T.FloatType);
  if (!stump) for (const limb of t.limbs) {
    const start = 4 * (width + limb.wood.index);
    limb.root.p.toArray(data, start);
    data[start+3] = limb.root.r;
  }
  map.needsUpdate = true;
  mesh.material.addEventListener('dispose', () => map.dispose());
  let tree = t,
    wasClean;
  const fuel = (i) =>
    ids[i] >= split
      ? tree.crown.sections[ids[i] - split]
      : (stump ? tree.stump : tree.trunk).sections[ids[i]];
  mesh.userData.fuelAt = fuel;
  // Raycast the bent geometry only on a click. Ignore holes in the crown.
  mesh.getVertexPosition = (i, out) => {
    out.fromBufferAttribute(position, i);
    if (!stump) tree.rig.transform(branch.getX(i), out, out);
    return out;
  };
  return {
    map,
    update(next) {
      const trunk = stump ? next.stump : next.trunk;
      const clean =
        next.trunk.remaining === 1 && !next.trunk.wetness && next.crown.remaining === 1 &&
        !next.crown.wetness && (!next.stump || (next.stump.remaining === 1 && !next.stump.wetness));
      if (clean && wasClean && tree === next) return;
      wasClean = clean;
      tree = next;
      let dirty = false;
      const write = (s, i) => {
        const offset = i * 4;
        const scar = Math.fround(1 - s.remaining);
        const heat = Math.fround(s.intensity);
        const wet = Math.fround(s.wetness);
        if (data[offset] === scar && data[offset+1] === heat && data[offset+2] === wet) return;
        data[offset] = scar;
        data[offset+1] = heat;
        data[offset+2] = wet;
        dirty = true;
      };
      trunk.sections.forEach(write);
      const joined = tree.stump && tree.state === 'standing';
      const across = stump ? tree.trunk.sections[0] : tree.stump?.sections.at(-1);
      const end = stump ? trunk.sections.at(-1) : trunk.sections[0];
      write(joined ? across : end, width-1);
      if (!stump) tree.crown.sections.forEach((s, i) => write(s, split + i));
      if (dirty) map.needsUpdate = true;
    },
  };
}

function treeMaterial(mesh, t, stump) {
  const { id } = t;
  if (!stump) t.rig.bind(mesh.geometry.userData.shoots);
  const fire = bindFire(mesh,t,stump);
  const wood = stump ? t.stump : t.trunk;
  const pose = branchPalette(mesh.material, stump ? 1 : t.rig.joints.length);
  mesh.geometry.computeBoundingSphere();
  if (!stump) mesh.geometry.boundingSphere.radius += 1.25;
  const uniforms = {
    season: { value: 0 },
    stemHeight: { value: stump ? t.cut / 2 : t.cut + t.trunk.half.y },
    fuelMap: { value: fire.map },
    stem: { value: new T.Vector4(wood.stemCount, wood.half.y, stump ? 1 : 0, wood.sections.length) },
    fallTint: { value: rgb(autumn[t.species] || summer[t.species]) },
    barkKind: { value: t.species === 'birch' ? 1 : t.species === 'aspen' ? 2 : t.conifer ? 3 : 0 },
    fallen: { value: 0 }, heights: { value: terrain }, gridWidth: { value: N * CELL },
  };
  const shaderPatch = (shader, depth) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = `
      ${depth ? '#define DEPTH_PASS' : ''}
      attribute vec3 plant;
      attribute float fuelIndex;
      uniform sampler2D fuelMap;
      uniform vec4 stem;
      vec3 stemState(float y) {
        float count = stem.x;
        float t = clamp((y/stem.y*.5+.5)*count,0.,count)-.5;
        int pad = textureSize(fuelMap,0).x-1;
        int a = int(floor(t)), b = a+1;
        if (a<0) a = stem.z>.5 ? 0 : pad;
        if (b>=int(count)) b = stem.z>.5 ? pad : int(count)-1;
        return mix(texelFetch(fuelMap,ivec2(a,0),0).rgb,
                   texelFetch(fuelMap,ivec2(b,0),0).rgb,fract(t));
      }
      varying vec3 fuelState;
      uniform float season,fallen,gridWidth,stemHeight;
      uniform sampler2D heights;
      uniform vec3 fallTint;
      varying vec4 twig;
      varying vec3 localWood;
      varying vec3 pigment;
      varying float facingUp;
      ` + shader.vertexShader.replace('#include <begin_vertex>', `
      #include <begin_vertex>
      bool thin = fuelIndex >= stem.w;
      #ifdef DEPTH_PASS
      fuelState = thin ? texelFetch(fuelMap,ivec2(int(fuelIndex),0),0).rgb : vec3(0.);
      #else
      if (fuelIndex < stem.x) {
        fuelState = stemState(position.y);
      } else {
        fuelState = texelFetch(fuelMap,ivec2(int(fuelIndex),0),0).rgb;
        if (!thin) {
          vec4 collar = texelFetch(fuelMap,ivec2(int(fuelIndex),1),0);
          float gap = distance(position,collar.xyz)-collar.w;
          if (gap < .32) fuelState = mix(stemState(position.y),fuelState,smoothstep(.0,.32,gap));
        }
      }
      #endif
      twig = vec4(uv, plant.yz);
      localWood = position + vec3(0.,stemHeight,0.);
      pigment = vec3(1.);
      facingUp = (mat3(modelMatrix)*rotateJoint(orientation,normal)).y;
      float flex = plant.x;
      if(plant.y > .5 && plant.y < 1.5){
        if ((season == 1. && plant.z < .22) || (season == 2. && plant.z < .973))
          transformed = vec3(0.);
        else if(season > .5) pigment = fallTint * (.72 + .62*plant.z) * vec3(3.3,3.8,5.);
      }
      if (fallen > .5 && flex > 0.) {
        vec3 world = (modelMatrix*vec4(transformed,1.)).xyz;
        float floorY = texture2D(heights, world.xz / gridWidth + .5).r;
        float contact = max(0.,floorY + .082 - world.y);
        // Ground compression is a contact correction after skinning.
        vec3 shift = vec3(0.,contact * smoothstep(0.,.036,flex),0.);
        shift.xz = contact*.14 * normalize(world.xz-modelMatrix[3].xz+vec2(.0001));
        transformed += shift * mat3(modelMatrix);
      }
      // Keep every leaf and twig opaque until the fire covers it. The
      // shadow pass removes exactly the same geometry on the same tick.
      if (thin) {
        if (fuelState.x >= 1.) transformed = vec3(0.);
        fuelState.x = 0.;
      }
      `);
    skinBranches(shader, pose);
    if (depth) return;
    shader.fragmentShader = `
      varying vec4 twig;
      varying vec3 localWood;
      varying vec3 pigment;
      varying float facingUp;
      uniform float season, barkKind;
      varying vec3 fuelState;
      float speck(vec2 p) {
        vec3 h = fract(vec3(p.xyx)*vec3(.1031,.103,.0973));
        h += dot(h,h.yzx+33.33);
        return fract((h.x+h.y)*h.z);
      }
      float grain(vec2 p) {
        vec2 i=floor(p), f=fract(p); f=f*f*(3.-2.*f);
        return mix(mix(speck(i),speck(i+vec2(1,0)),f.x),mix(speck(i+vec2(0,1)),speck(i+vec2(1)),f.x),f.y);
      }
      float mottling(vec3 p) {
        vec2 plane = p.xz + floor(p.y)*vec2(13.,47.);
        return mix(grain(plane),grain(plane+vec2(13.,47.)),smoothstep(0.,1.,fract(p.y)));
      }
      ` + shader.fragmentShader.replace('#include <color_fragment>', `
      #include <color_fragment>
      vec2 paper = twig.xy;
      float fleck = speck(floor(paper * vec2(512.,370.)));
      // Fibre, split scales and deep clefts have different lengths and
      // depths. Distort across the grain as well as along it.
      float relief = 0.;
      if(twig.z < .5) {
        paper.y += 6.*twig.w;
        vec2 warp = vec2(grain(paper*vec2(8.,3.)),grain(paper*vec2(14.,6.)))-.5;
        // A shared 3D pattern crosses UV seams and carries the same
        // weathering through a crotch and across a possible fracture.
        float chips = mottling(localWood*vec3(83.,91.,83.));
        vec3 surface = localWood + .014*(chips-.5);
        float patina = mottling(surface*vec3(15.,6.,15.));
        vec2 wood = paper + warp * vec2(.071,.067) + .008*(chips-.5);
        float fibre = grain(wood * vec2(112.,16.));
        float patchiness = mix(grain(wood*vec2(13.,4.)),patina,.78);
        float scales = grain(wood * vec2(32.,14.))+.18*(fibre-.5);
        float lines = mix(grain(wood * vec2(47.,7.)),mottling(surface*vec3(28.,6.,28.)),.43)+.28*(scales-.5);
        float groove = 1.-smoothstep(.10,.31,lines);
        float split = 1.-smoothstep(.012,.098,abs(scales-.36));
        float weathering = smoothstep(.49,.85,patchiness+.24*(chips-.5));
        if(barkKind > .5 && barkKind < 2.5) {
          float scars = mottling(localWood*vec3(14.,70.,14.)+vec3(0.,patina*1.3+chips*.31,0.));
          float knot = mottling(surface*vec3(11.,6.,11.));
          float ink = smoothstep(.73,.88,max(scars,knot*.98)+.14*(chips-.5));
          float white = barkKind<1.5 ? 1. : .45;
          relief = .0017*(scales + .5*chips - .74*ink);
          diffuseColor.rgb *= (1.-ink*(.38+.53*white))*(.73+.39*patchiness+.19*chips);
          diffuseColor.rgb *= 1.-.24*split;
        } else {
          float cleft = barkKind > 2.5 ? .68*split+.32*groove : groove+.33*split;
          float ridge = .36*fibre+.32*chips+.42*lines+.38*scales;
          relief = .0046*(ridge-.66*cleft);
          diffuseColor.rgb *= .55 + .67*ridge;
          diffuseColor.rgb *= 1. - .64*cleft;
          diffuseColor.rgb = mix(diffuseColor.rgb,vec3(.155,.146,.11),weathering*.31);
        }
        diffuseColor.rgb *= .83+.34*fleck;
        // Use the same ridges and clefts as the bark normal. Only the
        // transition zone shifts: intact and exhausted fuel stay stable.
        float ridge = clamp(relief*190. + .43*(patina-.5),-.7,.7);
        float wet = smoothstep(.01,.94,fuelState.z*(1.-.53*ridge));
        float burn = fuelState.x;
        float spread = .66*ridge + .39*(patchiness-.5) - .16*wet;
        float scar = smoothstep(.02,.84,burn + 3.2*burn*(1.-burn)*spread);
        diffuseColor.rgb = mix(diffuseColor.rgb,vec3(.016,.012,.01)*(.48+fleck+.32*ridge),scar);
        diffuseColor.rgb *= mix(vec3(1.),vec3(.47,.59,.72),wet);
        float coals = (split*1.6 + groove*.6) * smoothstep(.34,.78,patina);
        totalEmissiveRadiance += fuelState.y*(1.-.83*wet)*vec3(1.,.112,.004)*(.075 + coals*1.7);
      } else {
        diffuseColor.rgb *= pigment * (.84 + .32*fleck);
        diffuseColor.rgb *= 1. + .17*(1.-smoothstep(.0,.055,abs(paper.x-.5)));
        // Incandescent leaves are bright even on the shaded side of the crown.
        totalEmissiveRadiance += fuelState.y * vec3(1.7,.74,.082)*(.64+.6*twig.w);
      }
      if(season > 1.5){
        float snow = smoothstep(.33,.86,(gl_FrontFacing ? facingUp : -facingUp)+.24*fleck);
        diffuseColor.rgb = mix(diffuseColor.rgb,vec3(.74,.82,.86),snow*.94);
      }
      `).replace('#include <roughnessmap_fragment>', `
      #include <roughnessmap_fragment>
      roughnessFactor = mix(roughnessFactor,.38,smoothstep(.0,1.,fuelState.z));
      `).replace('#include <normal_fragment_maps>', `
      #include <normal_fragment_maps>
      // Surface gradient of the bark relief. Suppress subpixel bumps on
      // thin twigs and preserve artist-authored normal maps.
      vec3 dx = -dFdx(vViewPosition), dy = -dFdy(vViewPosition);
      vec3 sx = cross(dy, normal), sy = cross(normal, dx);
      float area = dot(dx,sx);
      vec3 gradient = (sx*dFdx(relief)+sy*dFdy(relief)) * sign(area) / max(1e-8,abs(area));
      float detail = 1.-smoothstep(.018,.056,fwidth(twig.x));
      normal = normalize(normal - detail*gradient/(1.+length(gradient)));
      `);
  };
  const material = mesh.material;
  material.onBeforeCompile = shader => shaderPatch(shader, false);
  mesh.customDepthMaterial = new T.MeshDepthMaterial({ depthPacking: T.RGBADepthPacking, side: T.DoubleSide });
  mesh.customDepthMaterial.onBeforeCompile = shader => shaderPatch(shader, true);
  mesh.castShadow = mesh.receiveShadow = true;
  let lastTree, lastTick;
  return (sim, camera, low) => {
    const tree = sim.byId.get(id).owner;
    const distance = camera.position.distanceTo(tree.trunk.center);
    const geo = mesh.geometry;
    if (geo.userData.distant) {
      if (distance > (low ? 12 : 21)) geo.setDrawRange(0, geo.userData.distant);
      else geo.setDrawRange(geo.userData.closeStart, Infinity);
    }
    uniforms.season.value = seasons.indexOf(sim.season);
    fire.update(tree);
    uniforms.fallen.value = !stump && tree.state !== 'standing' ? 1 : 0;
    if (!stump && (tree !== lastTree || sim.tick !== lastTick)) {
      tree.rig.writePalette(pose.image.data);
      pose.needsUpdate = true;
      lastTree = tree;
      lastTick = sim.tick;
    }
  };
}

// Older artist models only supplied _PLANT. A whole leaf must pick the
// same joint even if a different branch is closer to one of its corners.
function bindLegacy(geometry, tree) {
  const { position, plant } = geometry.attributes;
  const reference = treeGeometry(tree);
  const { branch } = reference.attributes;
  const same = branch.count === position.count &&
    position.array.every((x, i) => Math.abs(x - reference.attributes.position.array[i]) < 0.0001);
  if (same) {
    geometry.setAttribute('branch', branch);
    geometry.userData.shoots = reference.userData.shoots;
  } else {
    const ids = new Uint16Array(position.count), leaves = new Map(), p = v();
    for (let i = 0; i < ids.length; i++) {
      const leaf = plant.getY(i) > 0.5, key = plant.getZ(i);
      if (!leaf && plant.getX(i) < 0.01) continue;
      if (leaf && leaves.has(key)) {
        ids[i] = leaves.get(key);
        continue;
      }
      p.fromBufferAttribute(position, i);
      let nearest = Infinity;
      for (const limb of tree.limbs) {
        for (const ring of limb.spine) {
          const d = p.distanceToSquared(ring.p);
          if (d < nearest) {
            nearest = d;
            ids[i] = ring.joint;
          }
        }
      }
      if (leaf) leaves.set(key, ids[i]);
    }
    geometry.setAttribute('branch', new T.Uint16BufferAttribute(ids, 1));
    geometry.userData.shoots = [];
  }
  reference.dispose();
}

function bindArtist(geometry, source, tree) {
  const ids = geometry.getAttribute('_branch');
  const { shoots, structuralCount } = source.userData;
  if (!ids || !shoots) return bindLegacy(geometry, tree);
  const point = p => Array.isArray(p) && p.length === 3 && p.every(Number.isFinite);
  if (structuralCount !== tree.rig.structuralCount || !Array.isArray(shoots) ||
      shoots.length + structuralCount > 65535 ||
      !shoots.every(([parent, a, b, radius, order], i) =>
        Number.isInteger(parent) && parent >= 0 && parent < structuralCount + i &&
        point(a) && point(b) && Number.isFinite(radius) && radius > 0 && (order === 3 || order === 4)) ||
      ids.itemSize !== 1 || ids.count !== geometry.attributes.position.count)
    throw Error('Invalid branch hierarchy or wrong skeleton for ' + tree.id);
  // glTF may align each 16-bit index to a four-byte vertex stride.
  const packed = new Uint16Array(ids.count);
  for (let i = 0; i < ids.count; i++) {
    const id = ids.getX(i);
    if (!Number.isInteger(id) || id < 0 || id >= shoots.length + structuralCount)
      throw Error('Invalid branch index for ' + tree.id);
    packed[i] = id;
  }
  geometry.setAttribute('branch', new T.BufferAttribute(packed, 1));
  geometry.deleteAttribute('_branch');
  geometry.userData.shoots = shoots;
}

// An artist mesh has its origin at the root or at a snapped tree's cut.
export async function artistMesh(url, tree) {
  const { scene } = await new GLTFLoader().loadAsync(url);
  const items = [];
  scene.updateMatrixWorld(true);
  scene.traverse(o => { if (o.isMesh) items.push(o); });
  if (items.length !== 1 || Array.isArray(items[0].material)) throw Error('Expected one tree mesh and material');
  const source = items[0], geometry = source.geometry.clone();
  geometry.applyMatrix4(source.matrixWorld);
  const plant = geometry.getAttribute('_plant');
  if (plant?.itemSize !== 3 || !geometry.attributes.uv || !geometry.attributes.normal)
    throw Error('Tree requires _PLANT, normals and UV coordinates');
  geometry.setAttribute('plant', plant);
  geometry.computeBoundingBox();
  const bounds = geometry.boundingBox;
  // Root fibres and drooping spruce needles can extend below the cut.
  let base = Infinity;
  for (let i = 0; i < plant.count; i++) {
    if (plant.getY(i) === 0 && plant.getX(i) < 0.01)
      base = Math.min(base, geometry.attributes.position.getY(i));
  }
  if (Math.abs(base) > 0.17 || Math.abs(bounds.max.y - tree.trunk.half.y * 2) > tree.height * 0.45)
    throw Error('Check root position and scale (metres)');
  geometry.translate(0, -tree.trunk.half.y, 0);
  bindArtist(geometry, source, tree);
  if (!source.material.isMeshStandardMaterial) throw Error('Expected a lit glTF material');
  const material = source.material.clone();
  material.vertexColors = !!geometry.attributes.color;
  material.side = T.DoubleSide;
  return new T.Mesh(geometry, material);
}

export async function addTree(group, box, updates, url) {
  const t = box.stumpFor || box.owner;
  const stump = !!box.stumpFor;
  let mesh;
  if (!stump && url) {
    try {
      mesh = await artistMesh(url, t);
    } catch (error) {
      console.warn('Using procedural tree for ' + t.id, error);
    }
  }
  mesh ??= new T.Mesh(treeGeometry(t, stump), new T.MeshStandardMaterial({
    vertexColors: true, side: T.DoubleSide, roughness: 0.97,
  }));
  group.add(mesh);
  updates.push(treeMaterial(mesh, t, stump));
  return mesh.material;
}
