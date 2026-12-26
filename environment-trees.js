import { Vector3 } from 'three';

const v = (x, y, z) => new Vector3(x, y, z);
export const plantings = [
  // Name, species, position, height. The old tree leaves a standing stump.
  ['Old tree', 'birch', -6.7, -5.7, 5.2],
  ['Oak', 'oak', 2.45, -5.6, 5.8],
  ['Shore pine', 'shore-pine', 4.1, 17.4, 5.7],
];
const species = ['mountain-pine', 'fir', 'birch', 'oak', 'shore-pine'];
for (let i = 0; i < 29; i++) {
  const angle = 0.81 + i * 0.166;
  const radius = 13.8 + 1.8 * Math.sin(i * 2.71);
  const kind = species[(i * 3 + Math.floor(i / 5)) % species.length];
  plantings.push([kind + ' ' + (i + 1), kind, Math.sin(angle) * radius, Math.cos(angle) * radius,
    3.9 + 1.7 * (0.5 + 0.5 * Math.sin(i * 1.79))]);
}

// Endpoints are relative to the centre of the released trunk. The collision
// query and Bullet use these same pieces of wood, including their end caps.
export function treeWood(tree) {
  const { trunk, height } = tree;
  const half = trunk.half.y;
  const segment = (a, b, radius) => ({ a, b, radius, start: v(), end: v() });
  const wood = [segment(v(0, -half + trunk.half.x, 0), v(0, half - trunk.half.x, 0), trunk.half.x)];
  for (let i = 0; i < 4; i++) {
    const angle = i * 2.4 + tree.yaw;
    const y = Math.max(-half + 0.13, half - height * (0.37 - i * 0.051));
    const span = height * (tree.deciduous ? 0.19 : 0.155) * (1 - 0.09 * i);
    wood.push(segment(v(0, y, 0), v(span * Math.cos(angle), y + span * 0.49, span * Math.sin(angle)), height * 0.017));
  }
  return wood;
}

export function poseWood(tree) {
  for (const piece of tree.wood) {
    piece.start.copy(piece.a).applyQuaternion(tree.trunk.rotation).add(tree.trunk.center);
    piece.end.copy(piece.b).applyQuaternion(tree.trunk.rotation).add(tree.trunk.center);
  }
}

// Both queries use world-space capsules. A controller can sample this along
// its sweep, or consume the wood endpoints directly in its collision engine.
export function capsuleTouchesWood(a, b, radius, wood) {
  const u = new Vector3().subVectors(b, a), v = new Vector3(), w = new Vector3();
  const uu = u.lengthSq();
  const clip = n => Math.max(0, Math.min(1, n));
  for (const piece of wood) {
    v.subVectors(piece.end, piece.start);
    w.subVectors(a, piece.start);
    const uv = u.dot(v), vv = v.lengthSq(), uw = u.dot(w), vw = v.dot(w);
    const det = uu * vv - uv * uv;
    let s = det > 1e-10 ? clip((uv * vw - vv * uw) / det) : 0;
    const t = vv ? clip((uv * s + vw) / vv) : 0;
    s = uu ? clip((uv * t - uw) / uu) : 0;
    if (w.addScaledVector(u, s).addScaledVector(v, -t).lengthSq() <= (radius + piece.radius) ** 2) return true;
  }
  return false;
}
