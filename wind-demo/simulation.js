import { Vector3, MathUtils } from 'three';

export const STEP = 1 / 60;
export const HEIGHT = 1.62;
export const { clamp, lerp, smoothstep } = MathUtils;
export const vector = (x = 0, z = 0) => new Vector3(x, 0, z);
export const dir = (yaw) => vector(Math.sin(yaw), Math.cos(yaw));
export const approach = (a, b, rate, dt) => lerp(a, b, 1 - Math.exp(-rate * dt));
export const wrap = (x) => Math.atan2(Math.sin(x), Math.cos(x));
const drag = (u) => u.multiplyScalar(0.0085 * u.length());
const PI = Math.PI;

export const scenarios = {
  traverse: { name: 'Ridge walk', length: 30 },
  headwind: { name: 'Into the wind', length: 18 },
  crosswind: { name: 'Side gusts', length: 16 },
  tailwind: { name: 'Tailwind stop', length: 14 },
  circle: { name: 'Changing course', length: 18 },
  calm: { name: 'Calm reference', length: 14 },
  manual: { name: 'Manual control', length: 0 },
};

// All paths describe commands rather than scripted world positions.
export function script(name, t) {
  const cmd = { pace: 1, yaw: 0, speed: 0, angle: 0, burst: 0, burstAngle: 0 };
  const pulse = (time, angle, strength = 24) => {
    const u = t - time;
    if (u >= 0 && u < 1.6) {
      cmd.burst = strength * smoothstep(u, 0, 0.135) * (1 - smoothstep(u, 0.45, 1.6));
      cmd.burstAngle = angle;
    }
  };
  switch (name) {
    case 'traverse':
      cmd.speed = 12 + 4 * Math.sin(t * 0.66);
      cmd.angle = 18 + 54 * Math.sin(t * 0.42);
      cmd.pace = t < 6 ? 1 : t < 12 ? 2 : t < 17 ? 1 : t < 20 ? 0 : t < 24 ? 1 : t < 28 ? 2 : 1;
      cmd.yaw = 0.7 * Math.sin(t * 0.43);
      pulse(7, 84, 21);
      pulse(18, -91, 25);
      pulse(25, 145, 22);
      break;
    case 'headwind':
      cmd.pace = t < 1 ? 0 : t < 3 ? 1 : t < 14 ? 2 : t < 16 ? 1 : 0;
      cmd.speed = 21 * smoothstep(t, 3, 8) * (1 - smoothstep(t, 10, 14));
      pulse(8.5, 0, 9);
      break;
    case 'crosswind':
      cmd.speed = 5;
      cmd.angle = 90;
      cmd.pace = t < 1 ? 0 : t < 8 ? 1 : t < 13 ? 2 : 0;
      pulse(3, 90);
      pulse(4.05, -90, 28);
      pulse(10, -90, 28);
      pulse(13.9, 90);
      break;
    case 'tailwind':
      cmd.angle = 180;
      cmd.speed = 16 * smoothstep(t, 1, 4) * (1 - smoothstep(t, 9, 13));
      cmd.pace = t < 2 ? 1 : t < 7 ? 2 : t < 9 ? 1 : 0;
      pulse(8.5, 180, 11);
      break;
    case 'circle':
      cmd.speed = 14;
      cmd.yaw = (t * 2 * PI) / 18;
      break;
    case 'calm':
      cmd.pace = t < 1 ? 0 : t < 4 ? 1 : t < 9 ? 2 : t < 12 ? 1 : 0;
      break;
    default:
      cmd.pace = 0;
  }
  return cmd;
}

export class Simulation {
  constructor(name = 'traverse') {
    this.mode = name;
    this.time = 0;
    this.position = vector();
    this.yaw = 0;
    this.gusts = [];
    this.override = null;
    this.phase = 0;
    this.support = [true, true];
    this.forward = dir(0);
    this.left = dir(PI / 2);
    this.wind = vector();
    this.windTravel = vector();
    this.lean = vector();
    this.sway = vector();
    this.balance = vector();
    this.load = vector();
    this.imbalance = 0;
    this.steering = 1;
    this.recovery = 0;
    this.recovering = false;
    this.recoveryTime = 0;
    this.steps = 0;
    this.turn = 0;
    this.accel = 0;
    this.desired = vector();
    const cmd = script(name, 0);
    this.speed = cmd.pace ? 1.09 : 0;
    this.velocity = vector(0, this.speed);
    this.active = cmd.pace ? 1 : 0;
    this.run = 0;
    this.running = false;
    this.idleTime = 0;
    this.baseAngle = cmd.angle;
    this.baseSpeed = cmd.speed;
    this.gait = 'idle';
    this.transition = null;
    this.prevPace = cmd.pace;
    if (cmd.speed) {
      this.wind.copy(dir((-cmd.angle * PI) / 180)).multiplyScalar(-cmd.speed);
      this.load.copy(drag(this.wind.clone().sub(this.velocity)));
      this.lean.copy(this.load).multiplyScalar(-0.146 / (1 + 0.09 * this.load.length()));
    }
  }

  gust(angle = this.baseAngle) {
    this.gusts.push({ angle, start: this.time });
  }

  setWind(speed, angle) {
    this.override = { speed, angle };
    this.baseAngle = angle;
    this.baseSpeed = speed;
  }

  advance(manual, dt = STEP) {
    this.time += dt;
    this.idleTime += dt;
    const cmd = this.mode === 'manual' ? manual : script(this.mode, this.time);
    const base = this.override || cmd;
    this.baseAngle = base.angle;
    this.baseSpeed = base.speed;
    this.wind.copy(dir((-base.angle * PI) / 180)).multiplyScalar(-base.speed);
    if (!this.override && cmd.burst)
      this.wind.addScaledVector(dir((-cmd.burstAngle * PI) / 180), -cmd.burst);
    this.gusts = this.gusts.filter((g) => this.time - g.start < 1.65);
    for (const g of this.gusts) {
      const t = this.time - g.start;
      const amp = clamp(26 - base.speed * 0.76, 9, 26);
      this.wind.addScaledVector(
        dir((-g.angle * PI) / 180),
        -amp * smoothstep(t, 0, 0.13) * (1 - smoothstep(t, 0.49, 1.65))
      );
    }
    this.wind.clampLength(0, 30);
    this.windSpeed = this.wind.length();
    this.windTravel.addScaledVector(this.wind, dt);
    const air = this.wind.clone().sub(this.velocity);
    const pressure = drag(air.clone());
    // Still-air gait already includes the work of moving through stationary air.
    const delta = pressure.clone().sub(drag(this.velocity.clone().negate()));
    const windLoad = pressure.multiplyScalar(smoothstep(this.windSpeed, 0, 3));
    const disturbance = windLoad.clone().sub(this.load);
    this.load.lerp(windLoad, 1 - Math.exp(-3.9 * dt));
    // Damped displacement relative to unperturbed movement, in world metres.
    this.sway
      .addScaledVector(disturbance, dt)
      .addScaledVector(this.balance, -17 * dt)
      .multiplyScalar(Math.exp(-4.2 * dt));
    this.balance.addScaledVector(this.sway, dt);
    const reach = this.balance.clone().addScaledVector(this.sway, Math.sqrt((0.53 * HEIGHT) / 9.81));
    const excess = reach.length();
    const contacts = Number(this.support[0]) + Number(this.support[1]);
    const lateral = Math.abs(reach.dot(this.left)) / (excess || 1);
    const limit = (0.181 - 0.032 * lateral) * (contacts === 2 ? 1.08 : 1);
    if (!this.recovering && excess > limit && contacts && disturbance.length() > 0.95) {
      this.recovering = true;
      this.recoveryTime = 0;
      this.steps = 0;
      this.catchDirection = reach.clone().normalize();
      if (this.active < 0.15) this.phase = reach.dot(this.left) > 0 ? 0.64 : 0.14;
    }
    if (this.recovering) {
      this.recoveryTime += dt;
      if (excess > 0.065) this.catchDirection.lerp(reach.clone().normalize(), 1 - Math.exp(-7 * dt));
      if (this.steps >= 3 && excess < 0.072 && this.recoveryTime > 0.78) this.recovering = false;
    }
    this.recovery = approach(this.recovery, this.recovering ? 1 : 0, this.recovering ? 13 : 4.7, dt);
    this.imbalance = clamp(excess / limit, 0, 1);
    this.steering = 1 - 0.75 * this.recovery * (0.55 + 0.45 * this.imbalance);
    // Rotate toward intention. Wind can change velocity without hijacking yaw.
    const requested = cmd.pace > 0;
    this.desired.copy(dir(cmd.yaw)).multiplyScalar(requested ? 1 : 0);
    const error = requested ? wrap(cmd.yaw - this.yaw) : 0;
    const rate = clamp(error * 7, -4.7, 4.7) * this.steering;
    this.turn = approach(this.turn, rate, 12, dt);
    this.yaw = wrap(this.yaw + rate * dt);
    this.forward.copy(dir(this.yaw));
    this.left.copy(dir(this.yaw + PI / 2));
    const basePace = [0, 1.08, 3.48][cmd.pace];
    const aligned = clamp(0.24 + 0.76 * Math.cos(error), 0.12, 1);
    const opposing = Math.max(0, -delta.dot(this.forward));
    const targetSpeed = ((basePace * aligned) / (1 + 0.17 * opposing)) * (1 - 0.59 * this.recovery);
    const wish = this.forward.clone().multiplyScalar(targetSpeed);
    if (this.catchDirection) wish.addScaledVector(this.catchDirection, 0.4 * this.recovery);
    const previous = this.velocity.clone();
    const drive = wish.sub(this.velocity).multiplyScalar(requested ? 5.4 : 7.8);
    // Sustained foot pressure can oppose steady drag at rest. Response lags gusts.
    drive.addScaledVector(this.load, requested ? -0.67 : -1);
    drive.clampLength(0, (requested ? 7 : 9) * this.steering);
    // Running has a shorter contact window. Deliver the stride's ground
    // impulse during that window, leaving flight free of steering forces.
    const duty = clamp(2 * (this.stance ?? 0.59), 0.47, 1);
    if (contacts) this.velocity.addScaledVector(drive, dt / duty);
    this.velocity.addScaledVector(delta, dt).clampLength(0, 4.5);
    if (!requested && !this.recovering && this.velocity.length() < 0.025 && disturbance.length() < 0.18)
      this.velocity.set(0, 0, 0);
    this.position.addScaledVector(this.velocity, dt);
    this.accel = approach(this.accel, this.velocity.clone().sub(previous).dot(this.forward) / dt, 7, dt);
    this.speed = this.velocity.length();
    const effort = this.load.length();
    const leanTarget = this.load.clone().multiplyScalar(-0.146 / (1 + 0.09 * effort));
    this.lean.lerp(leanTarget, 1 - Math.exp(-5 * dt));
    this.brace = clamp(effort * 0.19, 0, 1);
    this.motion(cmd, rate, dt);
  }

  motion(cmd, rate, dt) {
    const forwardSpeed = Math.max(0, this.velocity.dot(this.forward));
    const wantedRun = smoothstep(forwardSpeed, 1.34, 2.52) * (1 - this.recovery);
    this.run = approach(this.run, wantedRun, 8, dt);
    this.running = this.run > (this.running ? 0.39 : 0.61);
    const activity = clamp(
      Math.max(
        smoothstep(this.speed, 0.025, 0.59),
        Math.abs(rate) * 0.15,
        this.recovery,
        cmd.pace ? 0.35 : 0
      ),
      0,
      1
    );
    const was = this.active;
    this.active = approach(was, activity, activity > was ? 13 : 9, dt);
    if (cmd.pace !== this.prevPace) {
      const key =
        this.prevPace === 0
          ? cmd.pace === 2
            ? 'launch'
            : 'start'
          : cmd.pace === 0
          ? this.prevPace === 2
            ? 'brake'
            : 'stop'
          : cmd.pace === 2
          ? 'speedUp'
          : 'slowDown';
      this.transition = { key, age: 0 };
      if (!this.prevPace && this.active < 0.2) this.phase = 0.58;
      this.prevPace = cmd.pace;
    }
    if (this.transition) {
      this.transition.age += dt;
      if (this.transition.age > 0.85) this.transition = null;
    }
    const cadence = lerp(0.93 + 0.15 * (this.speed - 1), 1.43 + 0.19 * (this.speed - 3.48), this.run);
    this.hz = lerp(clamp(cadence + 0.085 * this.brace, 0.74, 1.78), 1.85, this.recovery);
    // Let the last swinging boot land before the gait clock comes to rest.
    const stopping = this.speed < 0.025 && activity < 0.04 && this.active < 0.34;
    if (stopping && this.phase % 0.5 < 0.06 && this.support.every(Boolean)) this.hz = 0;
    else if (stopping) this.hz = 1.18;
    const old = this.phase;
    this.phase = (this.phase + dt * this.hz) % 1;
    if (this.recovering && old < 0.5 !== this.phase < 0.5) this.steps++;
    // At a fast turn, momentum may be much larger than forward speed.
    // Limit ground travel per plant even while blending down to a walk.
    this.stance = Math.min(
      lerp(lerp(0.59, 0.245, this.run), 0.53, this.recovery),
      this.hz ? (0.62 * this.hz) / Math.max(0.01, this.speed) : 1
    );
    this.gait = this.recovering
      ? 'Stumbling'
      : this.recovery > 0.11
      ? 'Recovering'
      : this.active < 0.1
      ? this.brace > 0.3
        ? 'Bracing'
        : 'Standing'
      : Math.abs(this.turn) > 2.6
      ? 'Turning'
      : this.running
      ? 'Running'
      : 'Walking';
  }
}
