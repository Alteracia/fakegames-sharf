import { Vector3, MathUtils } from 'three';
import { Wind, sampleWind, obstacle, pose, firstContact, stepChime, ObstacleGrid } from './environment-wind.js';
import { plantTrees, woodSurface, seasons } from './environment-trees.js';
import { DebrisWorld } from './environment-physics.js';
import { Sailboat } from './environment-boat.js';
import { Surf } from './environment-surf.js';
import { groundHeight, bed, sample } from './environment-coast.js';
import { randomStream } from './environment-field.js';
import { thermal, exchange, GrassFire } from './environment-fire.js';
import { FireSections, sectionAt, deposit } from './environment-sections.js';
import { Smoke } from './environment-smoke.js';
export { randomStream, thermal, exchange };

const v = (x = 0, y = 0, z = 0) => new Vector3(x, y, z);
const up = v(0, 1, 0);
const { clamp } = MathUtils;
export const STEP = 1 / 60;

function remember(box) {
  box.previous.copy(box.center);
  box.prevInverse.copy(box.inverse);
}

export class Environment {
  constructor(Ammo, speed = 12, bearing = 0) {
    this.wind = new Wind(speed, bearing);
    this.surf = new Surf(this.wind.velocity, randomStream(1271));
    this.time = 0;
    this.tick = 0;
    this.random = randomStream(339);
    this.sparkRandom = randomStream(7821);
    this.sparks = [];
    this.particles = [];
    this.events = [];
    this.solids = [];
    this.byId = new Map();
    const make = (id, x, y, z, w, h, d, fuel = false) => {
      const box = Object.assign(obstacle(v(x, y, z), v(w, h, d)), { id, ...thermal(fuel) });
      this.solids.push(box);
      this.byId.set(id, box);
      return box;
    };
    make('High wall', -1.6, 1, 0.4, 5.5, 2, 0.28);
    make('Low wall', -5, 0.5, -2.5, 3.1, 1, 0.28);
    make('Rock', -4.9, 0.2, 1.6, 0.65, 0.4, 0.55);
    this.gate = Object.assign(make('Gate', 3.875, 1, 2.4, 2.45, 1.65, 0.14, true), {
      theta: 0,
      velocity: 0,
      stress: 0,
      detached: false,
    });
    for (const x of [2.52, 5.23]) make('Post ' + x, x, 1.05, 2.4, 0.2, 2.1, 0.2, true);
    this.trees = plantTrees(make, randomStream);
    for (const tree of this.trees) {
      tree.trunk.duration = 46 + tree.height * 3;
      tree.crown.duration = 0.24;
    }
    this.grassFire = new GrassFire(this.trees);
    this.shrubs = [];
    this.season = seasons[0];
    this.leafRandom = randomStream(863);
    this.leaves = [];
    this.cloth = make('Banner', -6.2, 2.01, 3.7, 2.2, 1.42, 0.09, true);
    this.cloth.enabled = false; // Permeable fabric catches the wind.
    this.cloth.bend = v();
    this.cloth.velocity = v();
    make('Chime post', 5.75, 1.92, -2, 0.16, 3.84, 0.16, true);
    this.chime = {
      center: v(7.1, 2.55, -2),
      x: 0,
      z: 0,
      vx: 0,
      vz: 0,
      tubes: Array.from({ length: 5 }, () => ({ x: 0, z: 0, vx: 0, vz: 0, lastStrike: -5 })),
    };
    this.camp = make('Hearth', -1.95, 0.16, 5.5, 1.1, 0.32, 1.1, true);
    Object.assign(this.camp, thermal(true, true, Infinity));
    this.crates = [
      make('East crate', -0.25, 0.53, 5.5, 0.9, 1.06, 0.9, true),
      make('West crate', 1, 0.53, 5.5, 0.9, 1.06, 0.9, true),
    ];
    this.fountain = make('Fountain', 0.4, 0.19, 7.85, 1.8, 0.38, 1.8);
    this.jet = v(0.4, 1.02, 7.85);
    const shoreProp = (name, x, z, w, h) => make(name, x, groundHeight(x, z) + h / 2, z, w, h, w, true);
    this.brazier = shoreProp('Brazier', -5.86, 16.9, 0.86, 0.81);
    Object.assign(this.brazier, thermal(true, true, Infinity));
    this.posts = [
      shoreProp('Pier post', -7.57, 17.1, 0.29, 1.21),
      shoreProp('Mooring', -4.55, 19.22, 0.31, 0.94),
    ];
    this.grid = new ObstacleGrid(this.solids);
    this.fireSections = new FireSections(this);
    this.smoke = new Smoke();
    this.physics = new DebrisWorld(Ammo, this.solids);
    this.forces = (box) => this.local(box.center, box.owner || box);
  }
  setSeason(season) {
    if (!seasons.includes(season)) throw new RangeError('Unknown season: ' + season);
    this.season = season;
    this.grassFire.setAutumn(season === 'Autumn');
    if (season !== 'Autumn') {
      this.particles = this.particles.filter((p) => !p.fromGrass);
      this.leaves.length = 0;
      for (const tree of this.trees) tree.leaves = 0;
    }
  }
  fallenObstacles() {
    return this.trees.filter((t) => t.state !== 'standing').flatMap((t) => t.wood);
  }
  woodSurfaceAt(x, z, ceiling, low) {
    return woodSurface(this.trees, x, z, ceiling, low);
  }
  local(point, ignore = null, out) {
    const candidates = this.moving ? this.solids : (this.grid.at(point)?.wind ?? []);
    return sampleWind(point, this.wind.velocity, candidates, ignore, out);
  }
  launchBoat() {
    return this.boat ??= new Sailboat(this);
  }
  emit(type, box, details = {}) {
    this.events.push({ tick: this.tick, type, id: box.id, ...details });
  }
  particle(type, pos, vel, life, owner = null, fromGrass = false) {
    const leaf = type === 'leaf';
    const pool = leaf ? this.leaves : this.particles;
    // Leave room for the fountain even during a large autumn fire.
    if (pool.length >= (leaf ? 420 : type === 'fire' ? 500 : 650)) return;
    const spin = (leaf ? this.leafRandom : this.random)(0, 6.28);
    pool.push({
      type,
      pos,
      prev: pos.clone(),
      vel,
      life,
      maxLife: life,
      owner,
      power: type === 'fire' ? (owner?.intensity ?? 1) : 0,
      fromGrass,
      ember: type === 'fire' && (fromGrass || spin < 1.1),
      spin,
    });
  }
  updateGate() {
    const gate = this.gate;
    if (gate.detached) return;
    const normal = v(0, 0, 1).applyQuaternion(gate.rotation);
    let load = 0,
      torque = 0;
    const average = v();
    for (const sx of [-0.7, 0, 0.7])
      for (const sy of [-0.65, 0.65]) {
        const point = gate.center.clone().addScaledVector(gate.axes[0], sx).addScaledVector(gate.axes[1], sy);
        const wind = this.local(point, gate);
        const speed = wind.dot(normal);
        const force = (0.61 * speed * Math.abs(speed) * 2.45 * 1.65) / 6;
        torque -= force * (1 + sx) * 1.225;
        load += Math.abs(force);
        average.addScaledVector(wind, 1 / 6);
      }
    gate.velocity += (torque / 560 - gate.theta * 1.4 - gate.velocity * 2.35) * STEP;
    // The latch post stops the panel at closed. Reversing the wind can
    // press it against this stop or overload the hinges from the other side.
    gate.theta = clamp(gate.theta + gate.velocity * STEP, 0, 1.47);
    if (gate.theta <= 0 || gate.theta >= 1.47) gate.velocity = 0;
    gate.rotation.setFromAxisAngle(up, gate.theta);
    pose(gate);
    gate.center.set(2.65, 1, 2.4).add(gate.axes[0]);
    this.physics.follow(gate);
    gate.stress = Math.max(0, gate.stress + (load - 2090) * STEP);
    if (gate.stress > 260) {
      gate.detached = true;
      this.physics.release(gate, average, null, gate.velocity);
      this.emit('torn free', gate);
    }
  }
  updateTree(tree) {
    if (tree.state !== 'standing') return;
    const { trunk, crown, base } = tree;
    const flow = v();
    for (const sx of [-0.65, 0.65])
      for (const sy of [-0.55, 0.55])
        flow.addScaledVector(
          this.local(
            crown.center.clone().addScaledVector(crown.axes[0], sx).addScaledVector(crown.axes[1], sy),
            tree
          ),
          0.25
        );
    const speed = flow.length();
    const bend = flow
      .clone()
      .multiplyScalar(speed * 0.00019)
      .clampLength(0, 0.28);
    tree.velocity.addScaledVector(bend.sub(tree.sway), 19 * STEP).multiplyScalar(0.925);
    tree.sway.addScaledVector(tree.velocity, STEP);
    trunk.rotation.setFromUnitVectors(up, up.clone().add(tree.sway).normalize());
    pose(trunk);
    trunk.center.copy(base).add(trunk.axes[1]);
    crown.center.copy(tree.crownOffset).applyQuaternion(trunk.rotation).add(trunk.center);
    crown.rotation.copy(trunk.rotation);
    pose(crown);
    this.physics.follow(trunk);
    if (!tree.conifer && this.season === 'Autumn') tree.leaves += Math.max(0, speed - 8) * STEP * 1.4;
    while (tree.leaves >= 1) {
      tree.leaves--;
      const r = this.leafRandom;
      const limb = tree.limbs[Math.floor(r() * tree.limbs.length)];
      if (!limb.leaves.remaining) continue;
      const pos = tree.rig
        .transform(limb.tipJoint, limb.end, v())
        .applyQuaternion(trunk.rotation)
        .add(trunk.center);
      this.particle(
        'leaf',
        pos,
        flow
          .clone()
          .multiplyScalar(0.22)
          .add(v(r(-1, 1), r(-1, 1), r(-1, 1))),
        r(3.2, 6),
        crown
      );
    }
    // Meadow specimens retain their thresholds. Sturdier trees survive
    // moderate gusts so the island does not lose its whole forest at once.
    const limit = tree.old ? 28 : tree.id === 'Oak' || tree.id === 'Shore pine' ? 35 : 40 + (tree.seed % 19);
    tree.load = Math.max(0, tree.load + (speed ** 2 - limit ** 2) * STEP);
    if (tree.load > (tree.old ? 160 : 325)) {
      tree.state = tree.cut ? 'snapped' : 'uprooted';
      this.physics.release(trunk, flow, crown);
      this.emit(tree.state, trunk);
    }
  }
  updateHanging() {
    const cloth = this.cloth;
    const target = this.local(cloth.center).multiplyScalar(0.045).clampLength(0, 1.25);
    cloth.velocity.addScaledVector(target.sub(cloth.bend), 36 * STEP).multiplyScalar(0.9);
    cloth.bend.addScaledVector(cloth.velocity, STEP);
    this.chime.sail = this.fireSections.sail.remaining;
    const flow = this.local(this.chime.center);
    // A broad sail wanders across the flow, transferring motion to several tubes.
    const sway = 0.72 * Math.sin(this.time * 3.1) + 0.21 * Math.sin(this.time * 5.7);
    flow.applyAxisAngle(up, sway);
    for (const strike of stepChime(this.chime, flow, STEP, this.time)) {
      this.chime.last = strike.index;
      this.emit('strike', { id: 'Chime' }, strike);
    }
  }
  contact(a, b, owner) {
    const result = this.fireSections.contact(a, b, owner, firstContact(a, b, this.grid.along(a, b), owner));
    if (result?.hit.sections && !result.section)
      result.section = sectionAt(result.hit, a.clone().lerp(b, result.time));
    return result;
  }
  flamePoint(box) {
    if (box.sections) {
      const burning = box.sections.filter((s) => s.burning);
      if (burning.length) return burning[(this.tick >> 1) % burning.length].pos.clone();
    }
    const exposed = box === this.camp || box === this.brazier ? 0.5 : 0;
    return box.center.clone().addScaledVector(up, box.height * exposed);
  }
  updateParticles() {
    const r = this.random;
    for (let i = 0; i < 2; i++) {
      const vel = v(r(-1.45, 1.45), r(1.7, 3.8), r(-1.1, 1.1));
      this.particle('water', this.jet.clone(), vel, 1.8, this.fountain);
    }
    if (this.tick % 2 === 0)
      for (const box of this.solids)
        if (box.burning && !box.sections) {
          const pos = this.flamePoint(box).add(v(r(-0.18, 0.18), r(0, 0.15), r(-0.18, 0.18)));
          this.particle('fire', pos, v(r(-0.4, 0.4), r(0.35, 1.25), r(-0.4, 0.4)), r(0.52, 1.04), box);
        }
    for (const s of this.fireSections.active) {
      if ((this.tick + s.index) % 6 || this.particles.length >= 440) continue;
      this.particle(
        'fire',
        (s.ignition?.point ?? s.pos).clone(),
        v(r(-0.35, 0.35), r(0.38, 1.3), r(-0.35, 0.35)),
        r(0.52, 1.04),
        s.box
      );
    }
    // Occasional lofted grass embers can cross a gap. Stagger launches
    // across the front and preserve capacity for larger fires and water.
    for (const cell of this.grassFire.burning) {
      if (this.particles.length >= 360) break;
      if (cell.intensity < 1.2 || (this.tick + cell.index * 137) % 211) continue;
      this.particle('fire', cell.center.clone(), v(0, r(0.6, 1.2), 0), 0.7, cell, true);
    }
    this.moveParticles(this.particles);
    this.moveParticles(this.leaves);
    this.grassFire.step(this, STEP);
    this.fireSections.step(STEP);
    for (const box of this.solids) {
      if (box.sections) continue;
      const before = box.wetness;
      const speed =
        box.fuel && (box.burning || box.heat + box.fire >= 0.8)
          ? this.local(this.flamePoint(box), box.owner || box).length()
          : 0;
      const change = exchange(box, STEP, speed);
      if (change) this.emit(change, box);
      if (before < 0.24 && box.wetness >= 0.24) this.emit('wet', box);
    }
  }
  moveParticles(pool) {
    const flow = v();
    for (let i = pool.length - 1; i >= 0; i--) {
      const p = pool[i],
        { pos, vel, type, owner } = p;
      if (type === 'leaf') {
        this.fireSections.leafContact(p, STEP);
        if (p.life <= 0) {
          pool.splice(i, 1);
          continue;
        }
      }
      if (p.falling) {
        vel.y = Math.max(-1.6, vel.y - 2.7 * STEP);
        pos.y += vel.y * STEP;
        p.spin += 2 * STEP;
        p.life -= STEP;
        if (p.life <= 0 || pos.y <= Math.max(sample(bed, pos.x, pos.z), this.surf.waves.at(pos.x, pos.z)))
          pool.splice(i, 1);
        continue;
      }
      p.prev.copy(pos);
      this.local(pos, owner, flow);
      const leaf = type === 'leaf',
        water = type === 'water';
      const follow = water ? 3.5 : leaf ? 2 : 5.5;
      const drag = leaf ? 0.62 : water ? 0.39 : 0.49;
      vel.x += (flow.x * drag - vel.x) * STEP * follow;
      vel.z += (flow.z * drag - vel.z) * STEP * follow;
      // Some hot fragments fall out of the plume and can land downwind.
      vel.y +=
        (flow.y * drag * follow +
          (water ? -9.81 : leaf ? -1.5 - vel.y * 1.35 : p.ember ? -5.8 : 1.35 - vel.y * 0.9)) *
        STEP;
      pos.addScaledVector(vel, STEP);
      p.life -= STEP;
      if (leaf) p.spin += STEP * 6;
      // A detached leaf can emerge from a permeable canopy, but must
      // still collide with surfaces on the far side.
      const contact = this.contact(p.prev, pos, owner);
      if (contact) {
        const { hit, time } = contact;
        pos.lerpVectors(p.prev, pos, time);
        const target = contact.section ?? hit;
        if (water) deposit(target, 0, 0.075);
        if (type === 'fire') deposit(target, 0.076 * p.power);
        if (leaf && p.flare) deposit(target, 1);
        if (leaf && target.burning && !p.flare) p.flare = 0.36;
        if (leaf && contact.section?.thin) {
          pos.copy(p.prev).addScaledVector(vel, STEP);
        } else if (leaf && pos.y < hit.center.y + hit.height / 2 - 0.02) {
          // A leaf that hits a wall loses its forward speed and slides down.
          pos.addScaledVector(vel.normalize(), -0.025);
          vel.set(0, -0.25, 0);
          p.falling = true;
        } else p.life = 0;
      }
      const floor =
        pos.x * pos.x + pos.z * pos.z < 196
          ? 0.012
          : Math.max(sample(bed, pos.x, pos.z), this.surf.waves.at(pos.x, pos.z));
      if (
        !contact &&
        pos.y < floor &&
        !leaf &&
        !(owner === this.camp && pos.distanceToSquared(owner.center) < 0.6)
      ) {
        this.grassFire.contact(pos.x, pos.z, p.power * 0.62, water ? 0.15 : 0);
      }
      if (p.life <= 0 || pos.y < floor || pos.length() > 34) pool.splice(i, 1);
    }
  }
  // Fine sparks cool in flight. These tracers have their own budget and
  // random stream so they never consume water or ignition contacts.
  updateSparks() {
    const rng = this.sparkRandom,
      flow = v();
    for (const box of this.solids) {
      if (!box.burning || this.sparks.length >= 720 || rng() > STEP * 24 * box.intensity) continue;
      const pos = this.flamePoint(box);
      pos.add(v(rng(-0.26, 0.26), rng(0.08, 0.38), rng(-0.26, 0.26)));
      const vel = v(rng(-1.3, 1.3), rng(1.7, 4.6), rng(-1.3, 1.3));
      const life = rng(0.42, 1.26);
      this.sparks.push({ pos, vel, life, maxLife: life, owner: box, size: rng(0.016, 0.047) });
    }
    const next = v();
    for (let i = this.sparks.length - 1; i >= 0; i--) {
      const p = this.sparks[i],
        { pos, vel, owner } = p;
      this.local(pos, owner.owner || owner, flow);
      vel.x += (flow.x * 0.39 - vel.x) * STEP * 2.7;
      vel.z += (flow.z * 0.39 - vel.z) * STEP * 2.7;
      vel.y += (flow.y * 0.26 - 2.8) * STEP;
      next.copy(pos).addScaledVector(vel, STEP);
      p.life -= STEP;
      if (
        p.life <= 0 ||
        next.y < groundHeight(next.x, next.z) ||
        firstContact(pos, next, this.grid.along(pos, next), owner)
      )
        this.sparks.splice(i, 1);
      else pos.copy(next);
    }
  }
  step() {
    this.events.length = 0;
    this.time = ++this.tick * STEP;
    this.wind.advance(STEP);
    for (const b of this.solids) remember(b);
    this.moving = true;
    this.updateGate();
    for (const t of this.trees) this.updateTree(t);
    this.physics.step(STEP, this.forces, this.surf.waves, this.boat);
    this.grid.refresh();
    this.moving = false;
    for (const tree of this.trees) tree.rig.step(this, STEP);
    for (const shrub of this.shrubs) shrub.step(this, STEP);
    this.updateHanging();
    this.fireSections.updatePositions();
    this.surf.advance(this, STEP);
    this.updateParticles();
    this.updateSparks();
    this.smoke.step(this, STEP);
    return this.events;
  }
  dispose() {
    this.physics.dispose();
  }
}
