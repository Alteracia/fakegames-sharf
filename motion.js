import { Quaternion, Vector3 } from 'three';
import { clamp, smoothstep } from './simulation.js';

export function withTerrain(bank, extra) {
  if (bank.joints.join() !== extra.joints.join()) throw Error('Incompatible terrain skeleton');
  return { joints: bank.joints, clips: { ...bank.clips, ...extra.clips } };
}

// The bank contains local joint rotations and hip motion without planar travel.
// Sampling into a separate pose prevents procedural offsets feeding the next tick.
export class Motion {
  constructor(bank, bones) {
    this.clips = bank.clips;
    this.joints = bank.joints.map((n) => bones[n]);
    this.rotations = this.joints.map(() => new Quaternion());
    this.translation = new Vector3();
    this.temp = new Quaternion();
    this.q = new Quaternion();
    this.travel = new Vector3();
    this.nextTravel = new Vector3();
  }

  layer(name, t, w) {
    if (w < 0.00001) return;
    const frames = this.clips[name].frames;
    const k = clamp(t, 0, 1) * (frames.length - 1);
    const i = Math.min(frames.length - 2, Math.floor(k)),
      a = frames[i],
      b = frames[i + 1];
    this.translation.lerp(this.travel.fromArray(a).lerp(this.nextTravel.fromArray(b), k - i), w);
    for (let j = 0; j < this.joints.length; j++) {
      const index = 3 + 4 * j;
      this.q.fromArray(a, index).slerp(this.temp.fromArray(b, index), k - i);
      this.rotations[j].slerp(this.q, w);
    }
  }

  sample(s) {
    this.layer('idle', (s.idleTime / this.clips.idle.duration) % 1, 1);
    this.layer('walk', s.phase, s.active);
    this.layer('run', s.phase, s.active * s.run);
    // Transition recordings contribute weight shifts without swapping the support leg.
    // One-shot transfers must fade away at a phase wrap. They have no
    // matching endpoint like the cyclic walk and run recordings do.
    const taper = smoothstep(Math.min(s.phase, 1 - s.phase), 0, 0.19);
    if (s.transition) {
      const { key, age } = s.transition;
      const t = age / 0.85;
      const stepChange = key === 'speedUp' || key === 'slowDown';
      const phase = stepChange ? s.phase : t;
      this.layer(key, phase, (stepChange ? 0.48 * taper : 0.23) * Math.sin(t * Math.PI) * (1 - s.recovery));
    }
    s.terrainClip = null;
    if (s.terrain) {
      const gait = s.active * (1 - s.run) * (1 - 0.65 * s.recovery);
      this.layer('rough', s.phase, gait * s.rough);
      if (s.rough > 0.35 && gait > 0.15) s.terrainClip = 'rough';
      if (s.transfer) {
        const { key, t, weight } = s.transfer;
        this.layer(key, t, weight * gait);
        s.terrainClip = key;
      }
      const beam = s.narrow * (0.63 + 0.29 * gait) * (1 - 0.5 * s.recovery);
      this.layer('beam', s.phase, beam);
      if (beam > 0.2) s.terrainClip = 'beam';
    }
    const turn = smoothstep(Math.abs(s.turn), 0.35, 3) * 0.52 * (1 - s.run);
    this.layer(s.turn > 0 ? 'turnL' : 'turnR', s.phase, turn * taper);
    if (s.catchDirection) {
      const side = s.catchDirection.dot(s.left);
      const u = clamp(s.recoveryTime / 0.78, 0, 1);
      this.layer(
        side > 0 ? 'catchL' : 'catchR',
        u,
        Math.abs(side) * s.recovery * 0.46 * Math.sin(u * Math.PI)
      );
    }
    return this.apply();
  }

  rise(t) {
    const up = clamp(t / 0.62, 0, 1);
    const stand = clamp((t - 0.59) / 0.41, 0, 1);
    this.layer('pushUp', up, 1);
    const push = this.translation.clone();
    this.layer('standUp', stand, smoothstep(t, 0.59, 0.68));
    if (stand) this.translation.addScaledVector(push, smoothstep(t, 0.59, 0.68));
    return this.apply();
  }

  apply() {
    this.joints.forEach((j, i) => j.quaternion.copy(this.rotations[i]));
    return this.translation;
  }
}
