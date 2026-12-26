import { Vector3 } from 'three';
import { randomStream } from './environment-field.js';

export const MAX_SMOKE = 640;

// Visual particles have their own budget and RNG. Changing smoke density
// cannot change the path of a spark, a leaf or a drop from the fountain.
export class Smoke {
  constructor() {
    this.rng = randomStream(4711);
    this.puffs = Array.from({ length: MAX_SMOKE }, () => ({ pos: new Vector3(), velocity: new Vector3() }));
    this.length = 0;
    this.flow = new Vector3();
    this.sources = new Set();
  }
  emit(pos, size, power) {
    if (this.length === this.puffs.length) return;
    const k = Math.floor(pos.x * 1.6) + 128 * Math.floor(pos.z * 1.6) + 16384 * Math.floor(pos.y * 1.6);
    if (this.sources.has(k)) return;
    this.sources.add(k);
    const r = this.rng,
      p = this.puffs[this.length++];
    p.pos.copy(pos);
    p.pos.y += size * 0.36;
    p.velocity.set(r(-0.23, 0.23), r(1, 1.65), r(-0.23, 0.23));
    p.life = p.duration = r(1.7, 3.35);
    p.size = size * r(0.79, 1.24);
    p.seed = r(0, 100);
    p.opacity = Math.min(0.54, 0.27 + 0.1 * power);
  }
  step(sim, dt) {
    const { puffs, flow } = this;
    for (let i = this.length - 1; i >= 0; i--) {
      const p = puffs[i];
      if ((p.life -= dt) <= 0) {
        puffs[i] = puffs[--this.length];
        puffs[this.length] = p;
        continue;
      }
      sim.local(p.pos, null, flow).multiplyScalar(0.43);
      flow.y += 0.68 + (0.75 * p.life) / p.duration;
      p.velocity.lerp(flow, dt * 2.15);
      p.pos.addScaledVector(p.velocity, dt);
    }
    this.sources.clear();
    if (sim.tick % 5 === 0)
      for (const pit of [sim.camp, sim.brazier])
        if (pit.burning) this.emit(sim.flamePoint(pit), 1.35, pit.intensity);
    for (const s of sim.fireSections.active)
      if ((sim.tick + s.index) % 10 === 0)
        this.emit(s.ignition?.point ?? s.pos, s.thin ? 0.62 : 0.87, s.intensity);
    for (const cell of sim.grassFire.burning)
      if ((sim.tick + cell.index) % 22 === 0) this.emit(cell.center, 0.63, cell.intensity);
  }
}
