import { MathUtils, Vector3 } from 'three';
import { grassCover } from './environment-field.js';
import { groundHeight } from './environment-coast.js';
import { firstContact } from './environment-wind.js';

const { clamp, smoothstep } = MathUtils;

// Keep material identity separate from the fraction left to burn. Duration
// is in seconds in still air. The two maintained fires have an infinite bed.
export function thermal(fuel = false, burning = false, duration = 36) {
  return {
    fuel, burning, duration, remaining: fuel ? 1 : 0, intensity: burning ? 1 : 0,
    wetness: 0, heat: burning ? 1 : 0, water: 0, fire: 0,
  };
}

// Resolve accumulated contacts once per fixed step, independently of draw rate.
export function exchange(s, dt, wind = 0) {
  const was = s.burning;
  s.wetness = Math.min(1, s.wetness + s.water);
  s.heat = clamp(s.heat + s.fire - s.water * 1.7 + (was ? 0.45 * s.intensity : -0.085) * dt, 0, 1.35);
  const evaporated = Math.min(s.wetness, (0.018 + s.heat * 0.43 + s.fire * 3) * dt);
  s.wetness -= evaporated;
  s.heat = Math.max(0, s.heat - evaporated * 0.55);
  s.fire = s.water = 0;
  s.burning = s.fuel && s.remaining > 0 &&
    (was ? s.wetness <= 0.4 && s.heat >= 0.38 : s.heat >= 0.8 && s.wetness < 0.08);
  s.intensity = 0;
  if (s.burning) {
    // A fresh dry flame receives oxygen immediately. Cooling wins over
    // ventilation on nearly spent, damp or very sparse fuel.
    const support = smoothstep(s.remaining, 0, 0.32) * (s.density ?? 1) *
      (1 - smoothstep(s.wetness, 0.03, 0.4)) * smoothstep(s.heat, 0.38, 0.8);
    if (wind > 6 + 82 * support) {
      s.burning = false;
      s.heat = 0;
      // When the last dry embers scatter, only char remains. A damp
      // or interrupted burn preserves its unburned material.
      if (s.remaining < 0.1 && s.wetness < 0.08) s.remaining = 0;
    } else {
      s.intensity = (0.12 + 0.88 * support) * (1 + 1.35 * wind / (wind + 18));
      s.remaining = Math.max(0, s.remaining - dt * (0.5 + 0.5 * s.intensity) / s.duration);
    }
    if (!s.remaining) {
      s.burning = false;
      s.intensity = 0;
      return 'burned out';
    }
  }
  return was === s.burning ? null : s.burning ? 'ignited' : 'extinguished';
}

// Half-metre samples line up with the landscape texture. Only touched
// patches need state. The red channel is permanent damage, green is glow.
export const FIRE_SIZE = 80;
const spacing = 40 / FIRE_SIZE;
const contactOffsets = [[0, 0], [spacing, 0], [-spacing, 0], [0, spacing], [0, -spacing]];
const neighbours = [];
for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
  if (!dx && !dz) continue;
  const distance = Math.hypot(dx, dz);
  neighbours.push({ dx: dx / distance, dz: dz / distance, offset: dx + dz * FIRE_SIZE, distance });
}

export class GrassFire {
  constructor() {
    this.cells = new Array(FIRE_SIZE ** 2);
    this.active = new Set();
    this.burning = new Set();
    this.map = new Uint8Array(FIRE_SIZE ** 2 * 2);
    this.autumn = false;
    this.version = 0;
  }
  setAutumn(enabled) {
    this.autumn = enabled;
    if (enabled) return;
    for (const cell of this.active) {
      cell.burning = false;
      cell.heat = cell.fire = cell.intensity = 0;
      this.map[2 * cell.index + 1] = 0;
    }
    this.burning.clear();
    this.version++;
  }
  cell(index) {
    if (this.cells[index] !== undefined) return this.cells[index];
    const x = (index % FIRE_SIZE + 0.5) * spacing - 20;
    const z = (Math.floor(index / FIRE_SIZE) + 0.5) * spacing - 20;
    const y = groundHeight(x, z), cover = grassCover(x, z);
    if (y < -0.56 || x*x + z*z > 18*18 || cover < 0.22) return this.cells[index] = null;
    return this.cells[index] = {
      ...thermal(true, false, 2.4 + 2.1 * cover), index, density: cover,
      center: new Vector3(x, y + 0.13, z), flow: new Vector3(),
    };
  }
  at(x, z) {
    if (Math.abs(x) >= 18 || Math.abs(z) >= 18) return null;
    return this.cell(Math.floor((x + 20) / spacing) + FIRE_SIZE * Math.floor((z + 20) / spacing));
  }
  contact(x, z, fire, water = 0) {
    if (!this.autumn && !water) return;
    const cell = this.at(x, z);
    if (!cell?.remaining) return;
    if (this.autumn) cell.fire += fire;
    cell.water += water;
    this.active.add(cell);
  }
  // Sample the lower end of standing timber and the length of fallen logs.
  // Fire transfers in either direction, including when a log has moved.
  touchWood(box, dt) {
    if (!box.fuel || !box.remaining || box.soft || box.center.y - box.height / 2 > 0.32) return;
    const axis = box.axes[1];
    const n = Math.floor(2 * Math.hypot(axis.x, axis.z) / spacing);
    let hottest = 0;
    for (let j = 0; j <= n; j++) {
      const t = n ? 2 * j / n - 1 : -Math.sign(axis.y);
      const x = box.center.x + axis.x * t, z = box.center.z + axis.z * t;
      if (box.center.y + axis.y * t > groundHeight(x,z) + 0.35 + box.half.x) continue;
      for (const [dx, dz] of contactOffsets) {
        const cell = this.at(x + dx, z + dz);
        if (!cell?.remaining) continue;
        hottest = Math.max(hottest, cell.intensity);
        if (box.burning && !cell.burning) {
          cell.fire += box.intensity * dt * 1.1;
          this.active.add(cell);
        }
      }
    }
    if (!box.burning) box.fire += hottest * dt * 0.68;
  }
  step(sim, dt) {
    // The stone hearth and elevated metal bowl contain their fuel. They
    // can still ignite dry grass via hot fragments that clear the rim.
    if (this.autumn) for (const box of sim.solids) {
      if (box !== sim.camp && box !== sim.brazier) this.touchWood(box, dt);
    }
    // Spread only from last step's front. One patch cannot ignite an
    // entire row during the same step, regardless of iteration order.
    for (const cell of this.burning) {
      const flow = sim.local(cell.center, null, cell.flow);
      const speed = flow.length();
      const obstacles = sim.grid.at(cell.center)?.contact ?? [];
      for (const edge of neighbours) {
        const next = this.cell(cell.index + edge.offset);
        if (!next?.remaining || next.burning) continue;
        const along = (flow.x * edge.dx + flow.z * edge.dz) / (speed + 5);
        if (firstContact(cell.center, next.center, obstacles, null)) continue;
        const rate = Math.max(0, 0.49 + (along > 0 ? 1.65 : 0.54) * along);
        next.fire += dt * cell.intensity * rate / (edge.distance ** 3);
        this.active.add(next);
      }
    }
    for (const cell of this.active) {
      if (!cell.burning && cell.heat + cell.fire >= 0.8) sim.local(cell.center, null, cell.flow);
      if (sim.surf.waves.at(cell.center.x, cell.center.z) > cell.center.y - 0.13) cell.water += dt * 5;
      const event = exchange(cell, dt, cell.flow.length());
      if (cell.burning || event) {
        if (cell.burning) this.burning.add(cell);
        else this.burning.delete(cell);
        this.map[2 * cell.index] = Math.round(255 * (1 - cell.remaining));
        this.map[2 * cell.index + 1] = Math.min(255, cell.intensity * 129);
        this.version++;
      }
      if (!cell.remaining || (!cell.burning && !cell.heat && !cell.wetness)) this.active.delete(cell);
    }
  }
}
