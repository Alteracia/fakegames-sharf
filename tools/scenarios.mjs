import { Simulation as Core, STEP, smoothstep, envelope } from '../simulation.js';
const PI = Math.PI;

export const scenarios = {
  traverse: { name: 'Ridge walk', length: 30 },
  headwind: { name: 'Into the wind', length: 18 },
  crosswind: { name: 'Side gusts', length: 16 },
  tailwind: { name: 'Tailwind stop', length: 14 },
  circle: { name: 'Changing course', length: 18 },
  calm: { name: 'Calm reference', length: 14 },
  reflexes: { name: 'Fall reflexes', length: 14 },
  meadow: { name: 'Rolling meadow', length: 17, spawn: [-5, -7] },
  steps: { name: 'Rock steps', length: 13, spawn: [-5, 5.25] },
  log: { name: 'Log crossing', length: 15, spawn: [0, -1.15] },
  logwind: { name: 'Log crosswind', length: 14, spawn: [0, -1.15] },
  edge: { name: 'Cliff edge', length: 13, spawn: [7.4, -1.6] },
  manual: { name: 'Manual control', length: 0 },
};

// All paths describe commands rather than scripted world positions.
export function script(name, t) {
  const cmd = { pace: 1, yaw: 0, speed: 0, angle: 0, burst: 0, burstAngle: 0 };
  const pulse = (time, angle) => {
    const u = t - time;
    if (u >= 0 && u < 1.65) {
      cmd.burst = envelope(u);
      cmd.burstAngle = angle;
      cmd.pulse = time;
    }
  };
  switch (name) {
    case 'meadow':
      cmd.pace = t < 0.45 || t > 15.4 ? 0 : 1;
      cmd.speed = 3;
      break;
    case 'steps':
      cmd.pace = t < 0.45 || t > 11.6 ? 0 : 1;
      break;
    case 'log':
    case 'logwind':
      cmd.pace = t < 0.4 || t > (name === 'log' ? 13.2 : 6) ? 0 : 1;
      if (name === 'logwind') {
        cmd.angle = 90;
        cmd.speed = 3 * smoothstep(t, 3, 5) * (1 - smoothstep(t, 6, 8));
        pulse(5.5, 90);
      }
      break;
    case 'edge':
      cmd.pace = t < 0.45 || t > 5.3 ? 0 : 2;
      cmd.angle = 180;
      cmd.speed = 7 * smoothstep(t, 3, 4) * (1 - smoothstep(t, 5.5, 7));
      pulse(4.6, 180);
      break;
    case 'traverse':
      cmd.speed = 12 + 4 * Math.sin(t * 0.66);
      cmd.angle = 18 + 54 * Math.sin(t * 0.42);
      cmd.pace = t < 6 ? 1 : t < 12 ? 2 : t < 17 ? 1 : t < 20 ? 0 : t < 24 ? 1 : t < 28 ? 2 : 1;
      cmd.yaw = 0.7 * Math.sin(t * 0.43);
      pulse(7, 84);
      pulse(18, -91);
      pulse(25, 145);
      break;
    case 'headwind':
      cmd.pace = t < 1 ? 0 : t < 3 ? 1 : t < 14 ? 2 : t < 16 ? 1 : 0;
      cmd.speed = 21 * smoothstep(t, 3, 8) * (1 - smoothstep(t, 10, 14));
      pulse(8.5, 0);
      break;
    case 'crosswind':
      cmd.speed = 5;
      cmd.angle = 90;
      cmd.pace = t < 1 ? 0 : t < 8 ? 1 : t < 13 ? 2 : 0;
      pulse(3, 90);
      pulse(4.05, -90);
      pulse(10, -90);
      pulse(13.9, 90);
      break;
    case 'tailwind':
      cmd.angle = 180;
      cmd.speed = 16 * smoothstep(t, 1, 4) * (1 - smoothstep(t, 9, 13));
      cmd.pace = t < 2 ? 1 : t < 7 ? 2 : t < 9 ? 1 : 0;
      pulse(8.5, 180);
      break;
    case 'circle':
      cmd.speed = 14;
      cmd.yaw = (t * 2 * PI) / 18;
      break;
    case 'calm':
      cmd.pace = t < 1 ? 0 : t < 4 ? 1 : t < 9 ? 2 : t < 12 ? 1 : 0;
      break;
    case 'reflexes':
      cmd.pace = t < 0.6 || t >= 6 ? 0 : 1;
      cmd.speed =
        t < 5 ? 4 * (1 - smoothstep(t, 4.55, 5)) : 14 * smoothstep(t, 5, 6.5) * (1 - smoothstep(t, 8, 11));
      cmd.angle = t < 5 ? 0 : 180;
      pulse(2.9, 0);
      pulse(7.5, 180);
      break;
    default:
      cmd.pace = 0;
  }
  return cmd;
}

export class Simulation extends Core {
  constructor(name, course = name) {
    super({ spawn: scenarios[course]?.spawn, initial: script(name, 0) });
    this.mode = name;
  }

  advance(input, dt = STEP) {
    super.advance(this.mode === 'manual' ? input : script(this.mode, this.time + dt), dt);
  }
}
