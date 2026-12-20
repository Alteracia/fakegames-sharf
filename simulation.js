import { Vector3, MathUtils } from 'three';
import { airflow, gustSpeed, checkBalance } from './forces.js';
import { surfaceAt, onLog } from './terrain.js';
import { survey, followGround } from './traversal.js';

export const STEP = 1 / 60;
export const HEIGHT = 1.62;
export const { clamp, lerp, smoothstep } = MathUtils;
export const vector = (x = 0, z = 0) => new Vector3(x, 0, z);
export const dir = (yaw) => vector(Math.sin(yaw), Math.cos(yaw));
export const approach = (a, b, rate, dt) => lerp(a, b, 1 - Math.exp(-rate * dt));
export const wrap = (x) => Math.atan2(Math.sin(x), Math.cos(x));
const PI = Math.PI;
const envelope = (t) => smoothstep(t, 0, 0.13) * (1 - smoothstep(t, 0.49, 1.65));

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

export class Simulation {
  constructor(name = 'traverse', course = name) {
    this.mode = name;
    this.course = course;
    const spawn = scenarios[course]?.spawn;
    this.terrain = !!spawn;
    this.verticalSpeed = this.narrow = this.rough = this.braking = this.compression = this.steepness = 0;
    this.floor = 0;
    this.time = 0;
    this.position = vector();
    if (spawn) {
      this.position.set(spawn[0], 0, spawn[1]);
      this.floor = this.position.y = surfaceAt(...spawn).y;
      this.narrow = onLog(...spawn) ? 1 : 0;
    }
    this.yaw = 0;
    this.gusts = [];
    this.fall = null;
    this.control = 1;
    this.capture = this.reach = 0;
    this.windForce = this.pressureHeight = 0;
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
      this.load.copy(airflow(this, this.wind).acceleration);
      this.lean.copy(this.load).multiplyScalar(-0.146 / (1 + 0.09 * this.load.length()));
    }
  }

  gust(angle = this.baseAngle) {
    this.gusts = [{ angle, start: this.time }];
  }

  knockDown(direction, omega) {
    this.savedStep = null;
    this.fall = {
      direction: direction.clone(),
      attempt: this.attempt,
      contacts: [],
      time: 0,
      angle: 0,
      omega,
      impact: null,
      rise: 0,
      quiet: 0,
    };
    this.recovering = false;
    this.catchDirection = null;
    this.recoveryTime = 0;
    this.running = false;
  }

  saveStep(side, direction) {
    // The gust that caused the catch can still overcome boot traction, but
    // don't count the same tipping impulse twice when locomotion resumes.
    if (this.fall.attempt)
      this.attempt = { ...this.fall.attempt, axis: direction.clone(), caught: true, slip: 0 };
    this.savedStep = { side, time: this.time, margin: this.fall.saveMargin };
    this.fall = null;
    this.phase = side === 'Left' ? 0 : 0.5;
    this.recovery = 0.85;
    this.recovering = true;
    this.steps = 0;
    this.active = 0.68;
    this.control = 0.31;
    this.recoveryTime = 0;
    this.catchDirection = direction.clone();
    this.gait = 'Stumbling';
  }

  setWind(speed, angle) {
    this.override = { speed, angle };
    this.baseAngle = angle;
    this.baseSpeed = speed;
  }

  advance(manual, dt = STEP) {
    this.dt = dt;
    this.time += dt;
    if (this.savedStep && this.time - this.savedStep.time > 0.82) this.savedStep = null;
    this.idleTime += dt;
    const cmd =
      this.mode === 'manual'
        ? { ...manual, pace: manual?.pace ?? 0, yaw: manual?.yaw ?? this.yaw }
        : script(this.mode, this.time);
    const base =
      this.override || (cmd.speed === undefined ? { speed: this.baseSpeed, angle: this.baseAngle } : cmd);
    this.baseAngle = base.angle;
    this.baseSpeed = base.speed;
    this.wind.copy(dir((-base.angle * PI) / 180)).multiplyScalar(-base.speed);
    const steady = airflow(this, this.wind);
    this.gusts = this.gusts.filter((g) => this.time - g.start < 1.65);
    const g = this.gusts[0];
    const pulse = g ?? (!this.override && cmd.burst ? cmd.pulse : null);
    this.burst = 0;
    if (pulse) {
      this.burst = gustSpeed(base.speed) * (g ? envelope(this.time - g.start) : cmd.burst);
      this.wind.addScaledVector(dir((-(g?.angle ?? cmd.burstAngle) * PI) / 180), -this.burst);
    }
    this.windSpeed = this.wind.length();
    this.windTravel.addScaledVector(this.wind, dt);
    const flow = airflow(this, this.wind);
    this.windForce = flow.force.length();
    this.pressureHeight = flow.height;
    if (this.terrain && !this.fall) survey(this, cmd);
    checkBalance(this, pulse, flow, steady, dt);
    if (this.fall) {
      this.desired.copy(dir(cmd.yaw)).multiplyScalar(cmd.pace ? 1 : 0);
      this.load.lerp(steady.acceleration, 1 - Math.exp(-5 * dt));
      this.lean.copy(this.load).multiplyScalar(-0.146 / (1 + 0.09 * this.load.length()));
      this.brace = clamp(this.load.length() * 0.19, 0, 1);
      // The articulated solver advances after this step, in Rig.evaluate.
      // Locomotion must not integrate a second copy of the root velocity.
      this.fall.time += dt;
      this.steering = 0;
      this.support = [false, false];
      this.active = this.run = this.recovery = this.imbalance = this.accel = this.turn = 0;
      this.phase = this.hz = 0;
      this.stance = 0.59;
      this.transition = null;
      this.prevPace = 0;
      this.balance.setScalar(0);
      this.sway.setScalar(0);
      return;
    }
    // Still-air gait already includes the work of moving through stationary air.
    const delta = flow.acceleration.clone().sub(airflow(this, vector()).acceleration);
    const windLoad = flow.acceleration.multiplyScalar(smoothstep(this.windSpeed, 0, 3));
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
    this.control = Math.min(1, this.control + dt / 0.6);
    this.steering =
      smoothstep(this.control, 0, 1) * (1 - 0.75 * this.recovery * (0.55 + 0.45 * this.imbalance));
    // Rotate toward intention. Wind can change velocity without hijacking yaw.
    const requested = cmd.pace > 0;
    this.desired.copy(dir(cmd.yaw)).multiplyScalar(requested ? 1 : 0);
    const error = requested ? wrap(cmd.yaw - this.yaw) : 0;
    const rate = clamp(error * 7, -4.7, 4.7) * this.steering;
    this.turn = approach(this.turn, rate, 12, dt);
    this.yaw = wrap(this.yaw + rate * dt);
    this.forward.copy(dir(this.yaw));
    this.left.copy(dir(this.yaw + PI / 2));
    const basePace = Math.min([0, 1.08, 3.48][cmd.pace], this.paceLimit ?? Infinity);
    const aligned = clamp(0.24 + 0.76 * Math.cos(error), 0.12, 1);
    const opposing = Math.max(0, -delta.dot(this.forward));
    const targetSpeed =
      ((basePace * aligned) / (1 + 0.17 * opposing)) *
      (1 - 0.59 * this.recovery) *
      smoothstep(this.control, 0, 1);
    const wish = this.forward.clone().multiplyScalar(targetSpeed);
    if (this.terrain) {
      // Remove only the component towards a drop. A player can turn away.
      if (this.hazard) wish.addScaledVector(this.hazard, -this.braking * Math.max(0, wish.dot(this.hazard)));
      wish.x += this.correction;
    }
    if (this.catchDirection) wish.addScaledVector(this.catchDirection, 0.4 * this.recovery);
    const previous = this.velocity.clone();
    const drive = wish.sub(this.velocity).multiplyScalar(requested ? 5.4 : 7.8);
    // Sustained foot pressure can oppose steady drag at rest. Response lags gusts.
    drive.addScaledVector(this.load, requested ? -1 + 0.33 * this.control : -1);
    // Passive bracing is available before voluntary steering fully returns.
    drive.clampLength(0, (requested ? 7 : 9) * Math.max(this.steering, 1 - this.control));
    if (this.terrain) {
      const n = this.contactNormal;
      const gravity = vector(n.x, n.z).multiplyScalar(9.81 * n.y);
      drive
        .sub(gravity)
        .clampLength(0, 9.81 * this.grip * n.y)
        .add(gravity);
    }
    // Running has a shorter contact window. Deliver the stride's ground
    // impulse during that window, leaving flight free of steering forces.
    const duty = clamp(2 * (this.stance ?? 0.59), 0.47, 1);
    if (contacts) this.velocity.addScaledVector(drive, dt / duty);
    this.velocity.addScaledVector(delta, dt).clampLength(0, 4.5);
    if (!requested && !this.recovering && this.velocity.length() < 0.025 && disturbance.length() < 0.18)
      this.velocity.set(0, 0, 0);
    this.position.addScaledVector(this.velocity, dt);
    if (this.terrain) followGround(this);
    this.accel = approach(this.accel, this.velocity.clone().sub(previous).dot(this.forward) / dt, 7, dt);
    this.speed = this.velocity.length();
    const effort = this.load.length();
    const leanTarget = this.load.clone().multiplyScalar(-0.146 / (1 + 0.09 * effort));
    this.lean.lerp(leanTarget, 1 - Math.exp(-5 * dt));
    this.brace = clamp(effort * 0.19, 0, 1);
    if (this.terrain && this.braking > 0.97 && this.speed < 0.09) cmd.pace = 0;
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
    if (this.terrain) this.hz *= 1 - 0.18 * this.narrow - 0.06 * this.rough + 0.46 * this.steepness;
    if (this.terrain && this.recovering) this.hz = Math.max(this.hz, 1.9);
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
