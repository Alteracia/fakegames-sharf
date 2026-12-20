import { Simulation, STEP } from './simulation.js';
import { Rig } from './rig.js';
import { withTerrain } from './motion.js';

export { STEP, Simulation, Rig, withTerrain };
export { surfaces, surfaceAt, below } from './terrain.js';
export { gustSpeed } from './forces.js';

// One instance owns one skeleton. Wind and intent have independent sources.
export class WindCharacter {
  constructor({ model, motion, terrainMotion, physics, spawn }) {
    this.state = new Simulation({ spawn });
    this.rig = new Rig(model, withTerrain(motion, terrainMotion), physics);
    this.group = this.rig.group;
    this.state.advance();
    this.rig.evaluate(this.state);
  }

  step({ intent = {}, wind, gust = false } = {}) {
    const { pace = 0, yaw = this.state.yaw } = intent;
    if (![0, 1, 2].includes(pace) || !Number.isFinite(yaw))
      throw new RangeError('Expected pace 0, 1 or 2 and a finite yaw');
    if (wind) {
      if (!Number.isFinite(wind.speed) || wind.speed < 0 || !Number.isFinite(wind.angle))
        throw new RangeError('Expected nonnegative wind speed and a finite source angle');
      this.state.setWind(wind.speed, wind.angle);
    }
    if (gust) this.state.gust();
    this.state.advance({ pace, yaw });
    this.rig.evaluate(this.state);
    return this.state;
  }

  interpolate(alpha) {
    this.rig.interpolate(alpha);
  }

  dispose() {
    this.rig.reset();
    this.group.removeFromParent();
  }
}
