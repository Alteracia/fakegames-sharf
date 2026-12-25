import { Vector3, Quaternion, CatmullRomCurve3 } from 'three';
import { bed, sample } from './environment-coast.js';
import { obstacle, pose } from './environment-wind.js';
import { BranchRig } from './environment-branches.js';

// Heights measure the woody leader, not the last leaf. Keep IDs stable across
// reset, camera selection, asset swaps, fire, and the transition to debris.
const sites = [
  // id, species, x, z, height, stem radius above root flare, height of fracture (0 = uproot)
  ['Old tree', 'birch', -6.7, -5.7, 4.65, 0.168, 1.65],
  ['Oak', 'oak', 2.45, -5.6, 4.35, 0.288, 0],
  ['Shore pine', 'pine', 6.65, -17.1, 6.54, 0.169, 0],
  ['Spruce', 'spruce', -11.9, -4.7, 6.7, 0.145, 0.72],
  ['Birch', 'birch', -10, -8, 5.65, 0.108, 0],
  ['Aspen', 'aspen', 9.5, 8.6, 5.05, 0.096, 0.65],
  ['Scots pine', 'pine', 12.3, -2.6, 7.25, 0.157, 0],
  ['East spruce', 'spruce', 14.3, -5.6, 5.36, 0.115, 0],
  ['Hill birch', 'birch', 9.7, -10.1, 5.4, 0.095, 0],
  ['Hill aspen', 'aspen', 11.6, -8.7, 4.45, 0.089, 0],
  ['West pine', 'pine', -13.1, 2.9, 6.4, 0.148, 0],
  ['West birch', 'birch', -11, 6.9, 5.3, 0.118, 0],
  ['West aspen', 'aspen', -14.1, 5.3, 4.35, 0.082, 0],
  ['North oak', 'oak', 4.5, 12.6, 3.65, 0.24, 0.55],
  ['North birch', 'birch', 7.1, 13.1, 4.64, 0.093, 0],
  ['South spruce', 'spruce', -5.2, -11.8, 6.1, 0.132, 0],
  ['South pine', 'pine', -7.9, -13.2, 7.46, 0.16, 0],
  ['East oak', 'oak', 13.1, 4.9, 4.1, 0.29, 0],
  ['Hill spruce', 'spruce', 3.65, -13.4, 4.6, 0.105, 0],
];
const up = new Vector3(0, 1, 0);
const { sin, cos, PI } = Math;
export const seasons = ['Late summer', 'Autumn', 'First snowfall'];

function segment(tree, a, b, radius, label) {
  const size = new Vector3(2 * radius, a.distanceTo(b), 2 * radius);
  const piece = obstacle(new Vector3(), size);
  piece.id = tree.id + '/' + label;
  piece.offset = a.clone().lerp(b, 0.5);
  piece.orientation = new Quaternion().setFromUnitVectors(up, b.clone().sub(a).normalize());
  tree.wood.push(piece);
}

// Paths are arrays of cross-sections, in the moving wood's coordinates.
// All attachments, including the solid forks, sample the same centreline.
export function section(path, u) {
  const x = u * (path.length - 1), i = Math.min(Math.floor(x), path.length - 2);
  const a = path[i], b = path[i + 1], f = x - i;
  return {
    p: a.p.clone().lerp(b.p, f), r: a.r + f * (b.r - a.r),
    flex: a.flex + f * (b.flex - a.flex),
    axis: b.p.clone().sub(a.p).normalize(),
    joint: f === 0 ? a.joint : b.joint,
  };
}

const polar = (a, r, h) => new Vector3(cos(a) * r, h, sin(a) * r);

// Successive eighths of the stem. The first two rows trace its sweep in
// hundredths of the height, the third gives the wood left after each fork.
const profiles = {
  oak: [
    [0, -0.8, 1.6, 0.7, -4.5, -4.9, -1.6, -2.9, -0.7],
    [0, 0.5, 0, -1.4, 0.1, 3.2, 4.7, 3.6, 7.3],
    [1.32, 0.99, 0.93, 0.83, 0.64, 0.47, 0.31, 0.17, 0.018],
  ],
  birch: [
    [0, -0.9, -0.9, 0.6, 3.7, 4.4, 3.6, 5.2, 8.6],
    [0, 0.2, -0.5, -1.1, -0.6, -2.3, -2.5, -1.4, -2.9],
    [1.33, 1, 0.91, 0.82, 0.65, 0.47, 0.33, 0.17, 0.018],
  ],
  aspen: [
    [0, 0.6, 0.9, 0.5, 0.8, 1.8, 2.4, 2.1, 3.5],
    [0, -0.3, -0.5, -0.9, -1, -0.6, 0.2, 0.3, -0.4],
    [1.22, 1, 0.94, 0.88, 0.81, 0.69, 0.5, 0.27, 0.024],
  ],
  pine: [
    [0, 0.9, 2.7, 3.8, 3.2, 4.3, 7.9, 9.3, 8.3],
    [0, -0.1, -0.7, -0.7, -0.1, 1.1, 0.9, 2.8, 3.1],
    [1.32, 1, 0.9, 0.82, 0.76, 0.68, 0.49, 0.28, 0.027],
  ],
  spruce: [
    [0, -0.4, -0.6, -0.5, -0.4, -0.6, -1.1, -1.4, -1.3],
    [0, 0.1, 0.5, 0.6, 0.2, 0.2, 0.3, 0.2, -0.5],
    [1.38, 1, 0.89, 0.77, 0.65, 0.51, 0.36, 0.2, 0.025],
  ],
};

function growStem(t, rng, bearing) {
  const { species, height, radius, cut } = t;
  const [x, z, width] = profiles[species];
  const sweep = t.id === 'Shore pine' ? 1.34 : rng(0.62, 1.16);
  const drift = rng(-2.2, 2.2), twist = rng(-0.9, 0.9);
  const curve = new CatmullRomCurve3(x.map((a, i) => {
    const f = i / 8;
    const point = polar(bearing + twist * f, a * sweep, 0)
      .add(polar(bearing + PI / 2, z[i] + drift * f, 0)).multiplyScalar(height / 100);
    point.y = width[i] * radius;
    return point;
  }), false, 'catmullrom');
  // Keep the pivot of a snapped tree at its actual fracture. Sample the
  // same profile and bark phase on either side of the join.
  const hinge = curve.getPoint(cut / height);
  const stem = (low, high, n) => Array.from({ length: n + 1 }, (_, i) => {
    const y = low + (high - low) * i / n, f = y / height;
    const p = curve.getPoint(f), r = p.y;
    p.y = y - (low + high) / 2;
    const s = cut ? Math.min(1, y / cut) : 0;
    p.x -= hinge.x * s * (2 - s);
    p.z -= hinge.z * s * (2 - s);
    return { p, r, flex: 0, y };
  });
  t.leader = stem(cut, height, 48);
  if (cut) t.stumpPath = stem(0, cut, Math.ceil(48 * cut / height));
  for (let i = 0; i < 48; i += 6) {
    const a = t.leader[i], b = t.leader[i + 6];
    segment(t, a.p, b.p, t.leader[i + 3].r, 'trunk-' + i);
  }
}

// A heavy limb first grows out of the parent, sags under its load and
// turns back to the light. The two lateral bends break up radial symmetry.
function limb(t, rng, y, angle, reach, rise, girth, sag) {
  const root = section(t.leader, (y - t.cut) / (t.height - t.cut));
  const r = root.r * girth, solid = r >= 0.06;
  const oak = t.species === 'oak', birch = t.species === 'birch';
  const crook = oak ? 0.22 : t.conifer ? 0.083 : 0.14;
  const turn = rng(-crook, crook), drift = rng(-crook, crook);
  const lift = t.species === 'spruce' ? 0.035 : oak ? rng(0.05, 0.18) : 0.08;
  const guide = (s, offset, h) => root.p.clone().add(polar(angle, s * reach, h))
    .add(polar(angle + PI / 2, offset * reach, 0));
  const path = new CatmullRomCurve3([
    root.p,
    guide(0.19, turn * 0.47, rise * 0.18 + lift * reach),
    guide(0.44, turn, rise * 0.43 + (lift - sag * 0.67) * reach),
    guide(0.68, turn * 0.45 + drift, rise * 0.67 - sag * reach),
    guide(0.86, drift, rise * 0.81 - sag * reach * 0.52),
    guide(1, 0, rise),
  ]);
  const bend = solid ? 0.36 : birch ? 0.69 : 0.54;
  const spine = path.getPoints(solid ? 18 : 12).map((p, i, all) => {
    const f = i / (all.length - 1);
    const flex = bend * Math.max(0, (f - (solid ? 0.56 : 0.08)) / (solid ? 0.44 : 0.92)) ** 1.5;
    return { p, r: r * (0.055 + 0.945 * (1 - f) ** 0.83), flex };
  });
  if (solid) {
    const index = t.limbs.length;
    const fork = section(spine, 0.32), mid = section(spine, 0.62);
    segment(t, root.p, fork.p, r * 0.85, 'fork-' + index);
    segment(t, fork.p, mid.p, r * 0.58, 'limb-' + index);
    if (r > 0.105) segment(t, mid.p, section(spine, 0.81).p, r * 0.35, 'arm-' + index);
  }
  t.limbs.push({ root, spine, angle, end: spine.at(-1).p });
}

function skeleton(t, rng) {
  const { species, height, cut } = t;
  const bearing = t.old ? 1.45 : t.id === 'Oak' ? 1.15 : t.id === 'Shore pine' ? 1.94 : rng(0, PI * 2);
  growStem(t, rng, bearing);
  t.limbs = [];
  if (species === 'spruce') {
    // Whorls of uneven length, swept down below and turned up at the spire.
    for (let tier = 0; tier < 11; tier++) {
      const u = tier / 10, phase = rng(0, PI * 2), n = tier >= 8 ? 4 : 5;
      for (let i = 0; i < n; i++) {
        const a = phase + 2 * PI * i / n + rng(-0.34, 0.34);
        const y = Math.max(cut + 0.055, height * (0.141 + 0.809 * u + rng(-0.022, 0.022)));
        const reach = height * (0.224 - 0.193 * u) * rng(0.69, 1.18);
        limb(t, rng, y, a, reach, reach * (u * 0.64 + rng(-0.33, -0.11)), rng(0.2, 0.31), rng(0.09, 0.23));
      }
    }
    return;
  }
  const oak = species === 'oak', pine = species === 'pine', birch = species === 'birch';
  const n = oak ? 8 : pine ? 12 : birch ? 13 : 17;
  const low = oak ? 0.305 : pine ? rng(0.47, 0.56) : birch ? 0.394 : 0.385;
  for (let i = 0; i < n; i++) {
    const u = (i + rng(0, 0.55)) / n;
    const y = height * (low + (0.97 - low) * u);
    const a = bearing + PI + i * 2.4 + rng(-0.42, 0.42);
    const span = (1 - 0.76 * u ** 1.9) * rng(0.71, 1.17);
    const room = height - y;
    if (oak) {
      limb(t, rng, y, a, height * span * 0.51, room * rng(0.45, 0.82),
        rng(0.53, 0.74), rng(0.055, 0.23));
    } else if (pine) {
      const windward = cos(a - bearing);
      const reach = height * (0.232 + 0.061 * windward) * span;
      limb(t, rng, y, a, reach, room * rng(0.28, 0.78), rng(0.38, 0.57), rng(0.09, 0.27));
    } else if (birch) {
      // A second upright leader leaves the low fork. Fine shoots hang
      // well below the ends of the shorter lateral boughs.
      const fork = i === 0 && (t.old || t.id === 'West birch');
      limb(t, rng, y, a, height * span * (fork ? 0.17 : 0.24), room * (fork ? 0.89 : rng(0.31, 0.73)),
        fork ? 0.72 : rng(0.34, 0.53), rng(-0.12, 0.08));
    } else {
      limb(t, rng, y, a, height * 0.134 * span, room * rng(0.39, 0.82), rng(0.29, 0.48), rng(-0.03, 0.09));
    }
  }
}

export function plantTrees(make, randomStream) {
  return sites.map(([id, species, x, z, height, radius, cut], i) => {
    const ground = sample(bed, x, z), half = (height - cut) / 2;
    const base = new Vector3(x, ground + cut, z);
    const trunk = make(id, x, base.y + half, z, 2 * radius, half * 2, 2 * radius, true);
    const crownSize = species === 'oak' ? 3.25 : 2.04;
    const crown = make(id + ' canopy', x, base.y + 2 * half, z, crownSize, 1.92, crownSize, true);
    // A permeable, flammable wind and particle proxy, never a support.
    crown.soft = true;
    const stump = cut ? make(i ? id + ' stump' : 'Stump', x, ground + cut / 2, z, radius * 2, cut, radius * 2, true) : null;
    const seed = i * 271 + 447;
    const t = {
      id, species, height, radius, cut, base, trunk, crown, stump, seed, wood: [],
      conifer: species === 'spruce' || species === 'pine', old: id === 'Old tree',
      state: 'standing', sway: new Vector3(), velocity: new Vector3(),
      leaves: 0, load: 0, immersed: 0, motion: new Vector3(), angular: new Vector3(),
    };
    trunk.owner = crown.owner = t;
    if (stump) stump.stumpFor = t;
    skeleton(t, randomStream(seed));
    t.rig = new BranchRig(t);
    t.crownOffset = section(t.leader, 0.88).p;
    crown.center.copy(t.crownOffset).add(trunk.center);
    crown.previous.copy(crown.center);
    return t;
  });
}

export function updateWood(tree) {
  const { trunk } = tree;
  for (const piece of tree.wood) {
    piece.center.copy(piece.offset).applyQuaternion(trunk.rotation).add(trunk.center);
    piece.rotation.multiplyQuaternions(trunk.rotation, piece.orientation);
    pose(piece);
  }
}

// Vertical ray against the same oriented boxes Bullet uses. Leave real gaps
// between forks and return the velocity at the contact, including rotation.
export function woodSurface(trees, x, z, ceiling = Infinity, low = -Infinity) {
  let best = null;
  for (const tree of trees) {
    if (tree.state === 'standing') continue;
    for (const piece of tree.wood) {
      const o = new Vector3(x, 0, z).sub(piece.center).applyQuaternion(piece.inverse);
      const d = up.clone().applyQuaternion(piece.inverse);
      let bottom = -Infinity, top = Infinity, face;
      for (let i = 0; i < 3; i++) {
        const a = o.getComponent(i), b = d.getComponent(i), h = piece.half.getComponent(i);
        if (Math.abs(b) < 1e-8) {
          if (Math.abs(a) > h) { top = -Infinity; break; }
          continue;
        }
        const mid = -a / b, span = h / Math.abs(b);
        bottom = Math.max(bottom, mid - span);
        if (mid + span < top) {
          top = mid + span;
          face = i;
        }
      }
      if (bottom > top || !Number.isFinite(top) || top > ceiling || top < low || (best && best.y >= top)) continue;
      const normal = piece.axes[face].clone().normalize().multiplyScalar(Math.sign(d.getComponent(face)));
      const arm = new Vector3(x, top, z).sub(tree.trunk.center);
      const velocity = tree.angular.clone().cross(arm).add(tree.motion);
      best = { id: piece.id, treeId: tree.id, y: top, normal, velocity };
    }
  }
  return best;
}
