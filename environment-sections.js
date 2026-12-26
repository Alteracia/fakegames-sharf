import { Vector3, Ray, MathUtils } from 'three';
import { thermal, exchange } from './environment-fire.js';
import { bed, sample } from './environment-coast.js';

const v = (x, y, z) => new Vector3(x, y, z);
const axis = v(),
  delta = v(),
  hit = v(),
  ray = new Ray();
const { clamp } = MathUtils;

export const streamerSites = [
  [-2, -0.55],
  [-2, -2.95],
  [-5.3, -3.18],
  [-5.3, -1.8],
  [-1.95, 1.37],
];

// Shared by the visible cloth and its moving contact surface.
function bannerPoint(cloth, time, x, y, out) {
  const flow = cloth.bend,
    f = (0.71 - y) / 1.42;
  const speed = Math.min(1, flow.length() * 1.7);
  const ripple = Math.sin(time * 6 - x * 4 - f * 5) * 0.11 + Math.sin(f * 10 + time * 3 + x * 6) * 0.06;
  return out.set(
    x + flow.x * f * 0.51,
    y + f * (0.36 * flow.lengthSq() + ripple * speed * 0.38),
    (flow.z + speed * ripple) * f + 0.036 * Math.sin(x * 14)
  );
}

// The cloth mesh has four squares along each side of a thermal section.
// Share the surviving triangles with the renderer, including ragged edges.
function bannerMesh(cloth) {
  const vertices = Array.from({ length: 33 * 25 }, () => v());
  const triangles = [];
  for (let y = 0; y < 24; y++)
    for (let x = 0; x < 32; x++) {
      const a = y * 33 + x,
        s = cloth.sections[(5 - (y >> 2)) * 8 + (x >> 2)];
      for (const [i, j, k] of [
        [a, a + 33, a + 1],
        [a + 33, a + 34, a + 1],
      ]) {
        // Correlated erosion keeps adjacent triangles together. A little
        // variation along the warp and weft breaks up the square grid.
        const threshold = 0.28 + 0.12 * Math.sin(x * 1.21 + y * 0.83)
          + 0.08 * Math.cos(y * 1.73 - x * 0.57) + 0.035 * Math.sin(i * 17.3);
        triangles.push({ i, j, k, s, threshold });
      }
    }
  return { vertices, triangles };
}

function link(a, b) {
  a.neighbors.push(b);
  b.neighbors.push(a);
}

function section(box, offset, kind, duration, radius) {
  const s = {
    ...thermal(true, false, duration),
    box,
    offset,
    kind,
    radius,
    index: box.sections.length,
    pos: v(),
    flow: v(),
    neighbors: [],
    thin: kind !== 'wood',
  };
  box.sections.push(s);
  return s;
}

function blocks(box, nx, ny, nz) {
  box.layout = v(nx, ny, nz);
  const sheet = box.id === 'Banner';
  const unit = box.half.clone().divide(box.layout);
  for (let z = 0; z < nz; z++)
    for (let y = 0; y < ny; y++)
      for (let x = 0; x < nx; x++) {
        const p = v(2 * x + 1 - nx, 2 * y + 1 - ny, 2 * z + 1 - nz).multiply(unit);
        const s = section(box, p, sheet ? 'canvas' : 'wood', sheet ? 0.48 : box.duration, unit.length());
        if (x) link(s, box.sections[s.index - 1]);
        if (y) link(s, box.sections[s.index - nx]);
        if (z) link(s, box.sections[s.index - nx * ny]);
      }
}

export function trunkIndex(box, y) {
  return clamp(Math.floor((y / box.half.y + 1) * 0.5 * box.stemCount), 0, box.stemCount - 1);
}

// A dry crown flashes across the gaps between sprays. Delay the pulse by
// distance and wind so the first flames still start at the contact point.
function flashCrown(source) {
  const origin = source.ignition?.point ?? source.pos;
  const speed = source.flow.length();
  for (const s of source.box.sections) {
    if (s.burning || !s.remaining || s.wetness >= 0.08) continue;
    delta.subVectors(s.pos, origin);
    const downwind = delta.dot(source.flow) / (speed + 5);
    s.flashDelay = Math.min(0.2, 0.025 + (delta.length() - 0.54 * downwind) * 0.034);
  }
}

function treeSections(tree) {
  const { trunk, crown, stump, leader } = tree;
  trunk.stemCount = 8;
  for (let i = 0; i < 8; i++) {
    const s = section(trunk, leader[6 * i + 3].p, 'wood', trunk.duration, tree.radius);
    if (i) link(s, trunk.sections[i - 1]);
  }
  if (stump) {
    stump.stemCount = Math.ceil(stump.height / 0.5);
    blocks(stump, 1, stump.stemCount, 1);
    link(stump.sections.at(-1), trunk.sections[0]);
  }
  for (const limb of tree.limbs) {
    const mid = limb.spine[Math.floor(limb.spine.length * 0.52)];
    const wood = section(trunk, mid.p, 'wood', 13, 0.16);
    const leaves = section(crown, limb.end, 'foliage', crown.duration, 0.44);
    wood.joint = mid.joint;
    leaves.joint = limb.tipJoint;
    limb.wood = wood;
    limb.leaves = leaves;
    link(trunk.sections[trunkIndex(trunk, limb.root.p.y)], wood);
    link(wood, leaves);
    for (const near of crown.sections) {
      if (near !== leaves && leaves.offset.distanceToSquared(near.offset) < 1.05) link(leaves, near);
    }
  }
  const top = section(crown, leader.at(-1).p, 'foliage', crown.duration, 0.42);
  link(top, trunk.sections[7]);
  for (const limb of tree.limbs) if (limb.end.distanceToSquared(top.offset) < 1.6) link(top, limb.leaves);
  // Individual branch clusters replace the old impermeable crown box.
  crown.solid = false;
}

export function sectionAt(box, point) {
  axis.subVectors(point, box.center).applyQuaternion(box.inverse);
  if (box.layout) {
    const { x, y, z } = box.layout;
    axis.divide(box.half).addScalar(1).multiplyScalar(0.5).multiply(box.layout).floor();
    return box.sections[
      clamp(axis.x, 0, x - 1) + x * (clamp(axis.y, 0, y - 1) + y * clamp(axis.z, 0, z - 1))
    ];
  }
  return box.sections[trunkIndex(box, axis.y)];
}

export function deposit(target, fire, water = 0) {
  if (fire && target.thin && target.wetness < 0.08) fire = Math.max(1, fire);
  target.fire += fire;
  target.water += water;
}

function transmit(a, b, dt) {
  if (b.burning || !b.remaining) return;
  delta.subVectors(b.pos, a.pos);
  const speed = a.flow.length();
  const along = delta.dot(a.flow) / ((speed + 5) * Math.max(0.01, delta.length()));
  const bias = Math.max(0.22, 1 + along * (along > 0 ? 2 : 0.85));
  let rate = a.kind === 'canvas' ? 4.1 : a.thin ? 3.5 : b.thin ? 2.1 : 0.58;
  // Deliver the short crown pulse to its supporting limb while it is hot.
  if (a.box.soft && !b.thin) rate = 6.3;
  b.fire += dt * a.intensity * rate * bias * (delta.y > 0.18 ? 1.35 : 1);
}

// Two-metre buckets for the small permeable targets. Keep these out of the
// rigid body world and the wind shelter grid.
const key = (x, z) => Math.floor(x / 2) + 128 * Math.floor(z / 2);
export class FireSections {
  constructor(sim) {
    this.sim = sim;
    this.boxes = sim.solids.filter((b) => b.fuel && Number.isFinite(b.duration));
    this.active = [];
    this.cells = new Map();
    for (const b of this.boxes) {
      b.sections = [];
      if (b.owner || b.stumpFor) continue;
      if (b === sim.cloth) {
        blocks(b, 8, 6, 1);
        b.solid = false;
        this.banner = bannerMesh(b);
      } else if (b === sim.gate) blocks(b, 7, 4, 1);
      else if (sim.crates.includes(b)) blocks(b, 2, 2, 2);
      else blocks(b, 1, Math.ceil(b.height / 0.55), 1);
    }
    for (const t of sim.trees) treeSections(t);
    this.ribbons = [];
    for (const [x, z] of streamerSites)
      for (const y of [0.5, 1.6]) {
        const s = this.small('Ribbon', v(x, y, z), 'fabric', 0.19);
        s.anchor = s.pos.clone();
        this.ribbons.push(s);
      }
    this.sail = this.small('Chime sail', sim.chime.center, 'fabric', 0.21);
    this.updatePositions();
  }
  small(id, center, kind, radius) {
    const box = { id, sections: [], center: center.clone(), ...thermal(true) };
    this.boxes.push(box);
    const s = section(box, v(), kind, 0.36, radius);
    s.pos.copy(center);
    return s;
  }
  updatePositions() {
    const { sim, banner, sail } = this;
    const cloth = sim.cloth;
    if (cloth.remaining)
      for (let i = 0; i < banner.vertices.length; i++)
        bannerPoint(
          cloth,
          sim.time,
          2.2 * ((i % 33) / 32 - 0.5),
          1.42 * (0.5 - Math.floor(i / 33) / 24),
          banner.vertices[i]
        );
    const { x, z, center } = sim.chime;
    sail.pos
      .set(x, -Math.sqrt(Math.max(0.01, 1 - x * x - z * z)), z)
      .multiplyScalar(1.69)
      .add(center);
    for (const s of this.ribbons) {
      const dir = sim.local(s.anchor, null, axis),
        n = dir.length();
      dir.divideScalar(n || 1).multiplyScalar(Math.min(1, n / 3));
      dir.y -= n > 1 ? 0.055 : 1;
      if (n < 0.1) dir.z -= 0.14;
      s.pos.copy(s.anchor).add(dir.setLength(s.anchor.y > 1 ? 0.31 : 0.22));
    }
    for (const rig of sim.shrubs)
      if (!rig.fuel || rig.fuel.world !== this) {
        const { scale, center } = rig.plant;
        rig.fuel = this.small('Shrub', center, 'foliage', 0.45 * scale);
        rig.fuel.pos.y += 0.35 * scale;
        rig.fuel.world = this;
      }
    for (const list of this.cells.values()) list.length = 0;
    for (const b of this.boxes) {
      const tree = b.owner;
      for (const s of b.sections) {
        if (b === cloth) bannerPoint(b, sim.time, s.offset.x, s.offset.y, s.pos).add(b.center);
        else if (tree) {
          if (s.joint) tree.rig.transform(s.joint, s.offset, s.pos);
          else s.pos.copy(s.offset);
          s.pos.applyQuaternion(tree.trunk.rotation).add(tree.trunk.center);
        } else if (b.rotation) s.pos.copy(s.offset).applyQuaternion(b.rotation).add(b.center);
        else b.center.copy(s.pos);
        if (s.ignition) {
          const { point, origin, joint } = s.ignition;
          if (tree && joint) tree.rig.transform(joint, origin, point);
          else point.copy(origin);
          const frame = tree?.trunk ?? b;
          point.applyQuaternion(frame.rotation).add(frame.center);
        }
        if (!s.remaining) continue;
        const k = key(s.pos.x, s.pos.z);
        let list = this.cells.get(k);
        if (!list) this.cells.set(k, (list = []));
        list.push(s);
      }
    }
  }
  // Test the surviving triangles of the moving cloth. A hole has no
  // surface for water, embers or the selection ray to hit.
  bannerContact(a, b, limit) {
    const { cloth } = this.sim;
    if (
      !cloth.remaining ||
      Math.abs(a.x - cloth.center.x) > 2 + Math.abs(a.x - b.x) ||
      Math.abs(a.z - cloth.center.z) > 1.5 + Math.abs(a.z - b.z) ||
      Math.abs(a.y - cloth.center.y) > 1 + Math.abs(a.y - b.y)
    )
      return;
    const len = delta.subVectors(b, a).length();
    if (!len) return;
    ray.set(axis.subVectors(a, cloth.center), delta.normalize());
    const { vertices: c, triangles } = this.banner;
    let result;
    for (const { i, j, k, s, threshold } of triangles) {
      if (s.remaining <= threshold || s.pos.distanceToSquared(a) > (len + 0.48) ** 2) continue;
      if (ray.intersectTriangle(c[i], c[j], c[k], false, hit)) {
        const time = axis.distanceTo(hit) / len;
        if (time <= limit) {
          limit = time;
          result = { hit: cloth, section: s, time };
        }
      }
    }
    return result;
  }
  contact(a, b, owner, solid) {
    let result = (owner !== this.sim.cloth && this.bannerContact(a, b, solid?.time ?? 1)) || solid;
    const len2 = delta.subVectors(b, a).lengthSq();
    for (
      let x = Math.floor((Math.min(a.x, b.x) - 0.6) / 2);
      x <= Math.floor((Math.max(a.x, b.x) + 0.6) / 2);
      x++
    )
      for (
        let z = Math.floor((Math.min(a.z, b.z) - 0.6) / 2);
        z <= Math.floor((Math.max(a.z, b.z) + 0.6) / 2);
        z++
      ) {
        const list = this.cells.get(x + 128 * z);
        if (!list) continue;
        for (const s of list) {
          if ((!s.thin && !s.joint) || s.kind === 'canvas' || s.box === owner || !s.remaining) continue;
          axis.subVectors(s.pos, a);
          const along = axis.dot(delta),
            gap = axis.lengthSq() - s.radius * s.radius;
          const disc = along * along - len2 * gap;
          if (gap > 0 && (along <= 0 || disc < 0)) continue;
          const time = gap <= 0 ? 0 : (along - Math.sqrt(disc)) / len2;
          if (time < (result?.time ?? 1)) result = { hit: s.box, section: s, time };
        }
      }
    return result;
  }
  // Find a flame touching a moving leaf, or fuel touched by a flaming leaf.
  leafContact(p, dt) {
    const { sim } = this;
    const cell = sim.grassFire.autumn && sim.grassFire.at(p.pos.x, p.pos.z);
    const low = cell && p.pos.y < cell.center.y + 0.55;
    let hot = low && cell.burning;
    for (const pit of [sim.camp, sim.brazier])
      if (pit.burning && p.pos.distanceToSquared(pit.center) < 0.85) hot = true;
    const k = key(p.pos.x, p.pos.z);
    for (let i = -1; i <= 1; i++)
      for (let j = -1; j <= 1; j++) {
        const list = this.cells.get(k + i + 128 * j);
        if (!list) continue;
        for (const s of list) {
          if (s.kind === 'canvas' || p.pos.distanceToSquared(s.pos) > (s.radius + 0.16) ** 2) continue;
          if (s.burning) hot = true;
          else if (p.flare && s.remaining && s.wetness < 0.08) deposit(s, 0.86);
        }
      }
    if (p.flare && low) sim.grassFire.contact(p.pos.x, p.pos.z, 1);
    if (hot && !p.flare) p.flare = 0.36;
    if (p.flare && (p.flare -= dt) <= 0) p.life = 0;
  }
  step(dt) {
    const { sim, active } = this;
    // Feed the next front before resolving any new ignitions.
    for (const s of active) {
      sim.local(s.pos, s.box.owner || s.box, s.flow);
      for (const other of s.neighbors) {
        if (
          (s.box.stumpFor || other.box.stumpFor) &&
          s.box !== other.box &&
          (s.box.stumpFor || other.box.stumpFor).state !== 'standing'
        )
          continue;
        transmit(s, other, dt);
      }
    }
    active.length = 0;
    for (const b of this.boxes) {
      let firstFlame;
      const was = b.burning,
        before = b.wetness;
      let remaining = 0,
        wet = 0,
        intensity = 0,
        heat = 0;
      // Legacy object-level ignition (e.g. the fire experiments) starts at
      // the lowest section. Scene hits already carry their own section.
      const first = b.sections[0];
      if (b.fire || b.water) deposit(first, b.fire, b.water);
      b.fire = b.water = 0;
      for (const s of b.sections) {
        if (b.owner && b.owner.state !== 'standing' && (b.soft || s.joint)) {
          const { x, y, z } = s.pos;
          if (sim.surf.waves.at(x, z) > Math.max(y, sample(bed, x, z))) s.water += dt * 5;
        }
        if (b.soft) {
          if (s.flash && (s.flash.age += dt) > 1.25) s.flash = null;
          if (s.flashDelay > 0) {
            if (!was || s.burning || s.wetness + s.water >= 0.08) s.flashDelay = 0;
            else if ((s.flashDelay -= dt) <= 0) deposit(s, 1);
          }
        }
        if (s.burning || s.fire || s.water || s.wetness || s.heat) {
          if (!s.burning && s.heat + s.fire >= 0.8) sim.local(s.pos, b.owner || b, s.flow);
          const change = exchange(s, dt, s.flow.length());
          if (b.soft && change === 'ignited') {
            firstFlame ??= s;
            // Keep the visual burst alive past burnout. Capture the launch
            // position so flying embers do not follow a falling tree.
            s.flash = {
              age: 0,
              origin: s.pos.clone(),
              wind: s.flow.clone(),
              contact: s.ignition?.point.clone(),
            };
          } else if (b.soft && change === 'extinguished') s.flash = null;
          if (!s.burning) s.ignition = null;
          if (s.burning) {
            if (s.thin) s.intensity *= 1.65;
            active.push(s);
          }
        }
        remaining += s.remaining;
        wet = Math.max(wet, s.wetness);
        intensity = Math.max(intensity, s.intensity);
        heat = Math.max(heat, s.heat);
      }
      if (!was && firstFlame) flashCrown(firstFlame);
      b.remaining = remaining / b.sections.length;
      b.intensity = intensity;
      b.heat = heat;
      b.wetness = wet;
      b.burning = intensity > 0;
      if (b.soft) b.enabled = b.remaining > 0;
      if (b.burning !== was) sim.emit(b.burning ? 'ignited' : b.remaining ? 'extinguished' : 'burned out', b);
      if (before < 0.24 && wet >= 0.24) sim.emit('wet', b);
    }
  }
}
