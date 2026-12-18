// Horizontal forces are expressed as accelerations for a unit-mass walker.
export function createWalker(THREE) {
  const position = new THREE.Vector3();
  const velocity = new THREE.Vector3();
  const wind = new THREE.Vector3();
  const target = new THREE.Vector3();
  const goal = new THREE.Vector3();
  const forward = new THREE.Vector3();
  const air = new THREE.Vector3(), right = new THREE.Vector3();
  const com = new THREE.Vector3(), comVelocity = new THREE.Vector3();
  const counterweight = new THREE.Vector3(), pressurePoint = new THREE.Vector3();
  const acceleration = new THREE.Vector3(), capture = new THREE.Vector3();
  const fallDirection = new THREE.Vector3();
  const pace = {walk:.82, turn:.12, catch:.70, balanced:.86, scramble:2.55};
  let yielding = false, speed = 0, catchSteps = 0, run = 0;
  let gait = 'walk', balancedDistance = 0;
  let phase = 'upright', phaseTime = 0;
  let stamina = 1, windStrength = 0, brace = 0, time = 0, wait = 0;
  let yaw = -1.65;
  function chooseTarget(angle) {
    const distance = 2.5 + Math.random() * 3;
    target.set(position.x + distance * Math.sin(angle), 0, position.z + distance * Math.cos(angle));
  }
  chooseTarget(yaw + (Math.random() - 0.5) * 0.8);
  const state = { position, target, velocity, wind, windStrength, brace, fatigue: 0, time, yaw,
    gait, run, com, counterweight, pressurePoint, fallDirection, phase, phaseTime };
  function footLanded() {
    if (gait === 'catch') catchSteps++;
  }
  function step(dt, held, azimuth) {
    time += dt;
    windStrength = THREE.MathUtils.clamp(windStrength + dt * (held ? 0.075 : -0.25), 0, 1);
    // The camera is on the positive orbit radius, looking back toward its focus.
    wind.set(-Math.sin(azimuth), 0, -Math.cos(azimuth));
    const pressure = windStrength;
    goal.subVectors(target, position);
    const distance = goal.length();
    if (distance < 0.18 || wait > 0) {
      if (wait <= 0) wait = 0.55 + Math.random() * 0.9;
      wait -= dt;
      goal.set(0, 0, 0);
      if (wait <= 0) chooseTarget(Math.random() * Math.PI * 2);
    } else {
      goal.multiplyScalar(Math.min(1, distance / 0.6) / distance);
    }

    forward.set(Math.sin(yaw),0,Math.cos(yaw));
    air.copy(wind).multiplyScalar(16*pressure).sub(velocity);
    const airSpeed = air.length();
    if (airSpeed > 0) air.divideScalar(airSpeed);
    // Effective drag area peaks broadside. Drag uses air speed relative to the body.
    const broadside = 1 - forward.dot(air)**2;
    const windForce = 0.030 * (1 + 0.55*broadside) * airSpeed**2;
    const opposition = (1 - goal.dot(wind)) * 0.5;
    const load = Math.min(1, windForce / 3.8) * (0.65 + 0.35 * opposition);
    stamina = THREE.MathUtils.clamp(stamina + dt * (0.22 * (1-load) - 0.48 * load), 0, 1);
    if (pressure < 0.27 || phase !== 'upright') {
      yielding = false;
      gait = 'walk';
    } else if (!yielding && windForce > 1.55 + 3.1*stamina) {
      yielding = true;
      gait = 'turn';
      catchSteps = balancedDistance = 0;
    }
    const heading = yielding ? wind : goal;
    if (phase === 'upright' && heading.lengthSq() > 0.01) {
      const desiredYaw = Math.atan2(heading.x, heading.z);
      const error = Math.atan2(Math.sin(desiredYaw - yaw), Math.cos(desiredYaw - yaw));
      const turnRate = yielding ? 3.9 : 2.6;
      yaw += THREE.MathUtils.clamp(error, -turnRate * dt, turnRate * dt);
    }
    forward.set(Math.sin(yaw),0,Math.cos(yaw));
    right.set(forward.z,0,-forward.x);
    const alignment = Math.max(0, forward.dot(heading));
    const desiredBrace = phase === 'upright' ? load * (yielding ? 1-alignment : 1) : 0;
    brace += (desiredBrace-brace) * (1-Math.exp(-dt*5));

    // Plant and pivot before accepting a downwind impulse. Forward speed carries
    // over between steps, but a planted character cannot take a backwards stride.
    if (phase === 'upright') {
      if (gait === 'turn' && alignment > 0.95) gait = 'catch';
      if (gait === 'catch' && catchSteps >= 4) gait = 'balanced';
      if (gait === 'balanced') balancedDistance += speed*dt;
      if (gait === 'balanced' && balancedDistance > 0.85 && pressure > .86 && windForce > 4.1)
        gait = 'scramble';
      if (gait === 'scramble' && pressure < .78) gait = 'balanced';
      const desiredSpeed = pace[gait] * alignment**2 * (1 - .72*opposition*brace);
      const alongForce = windForce * air.dot(forward);
      // Planting and braking cancel drag only within the available traction.
      const traction = THREE.MathUtils.clamp(5*(desiredSpeed-speed)-alongForce,-(5+stamina),6.2);
      speed = Math.max(0, speed + (alongForce+traction)*dt);
      acceleration.copy(forward).multiplyScalar(speed).sub(velocity).divideScalar(dt);

      // Linear inverted pendulum in the translating gait frame. Wind acts on
      // the torso at 1.1 m. Foot pressure and an upwind COM shift oppose its moment.
      const height = .88, gravity = 9.81, omega2 = gravity/height;
      const momentArm = windForce*1.10/gravity;
      counterweight.copy(air).multiplyScalar(-Math.min(.18,momentArm*.60));
      pressurePoint.copy(com).addScaledVector(air,momentArm)
        .addScaledVector(acceleration,-1/omega2)
        .addScaledVector(comVelocity,5.4/omega2);
      capture.subVectors(com,counterweight);
      pressurePoint.addScaledVector(capture,9/omega2);
      // Step-averaged support ellipse. Brief single-foot contacts in the
      // scramble give less braking leverage than a deliberate heel plant.
      const reach = .36 - .025*run, width = .26 + .105*brace;
      const demand = Math.hypot(pressurePoint.dot(forward)/reach,pressurePoint.dot(right)/width);
      if (demand > 1) pressurePoint.divideScalar(demand);
      comVelocity.addScaledVector(com,omega2*dt).addScaledVector(pressurePoint,-omega2*dt)
        .addScaledVector(air,momentArm*omega2*dt).addScaledVector(acceleration,-dt);
      com.addScaledVector(comVelocity,dt);
      // Beyond the next reachable foothold even a rapid catch step cannot
      // arrest the COM's position and outward velocity.
      capture.copy(com).addScaledVector(comVelocity,1/Math.sqrt(omega2));
      if (Math.hypot(capture.dot(forward)/.40,capture.dot(right)/.34) > 1 && capture.dot(comVelocity)>0) {
        fallDirection.copy(capture).normalize();
        phase = 'falling';
        phaseTime = 0;
      }
    } else {
      speed *= Math.exp(-dt * (phase === 'falling' ? 3.6 : 12));
      com.multiplyScalar(Math.exp(-dt*5));
      counterweight.multiplyScalar(Math.exp(-dt*5));
      pressurePoint.multiplyScalar(Math.exp(-dt*5));
      comVelocity.set(0,0,0);
      phaseTime += dt;
      if (phase === 'falling' && phaseTime >= 0.8) {
        phase = 'down';
        phaseTime = 0;
      } else if (phase === 'down' && phaseTime >= 0.65 && pressure < 0.52) {
        phase = 'rising';
        phaseTime = 0;
      } else if (phase === 'rising' && phaseTime >= 1.35) {
        phase = 'upright';
        phaseTime = 0;
      }
    }
    velocity.copy(forward).multiplyScalar(speed);
    position.addScaledVector(velocity,dt);
    run += ((gait === 'scramble' ? THREE.MathUtils.smoothstep(speed,.95,2.2) : 0)-run)*(1-Math.exp(-dt*7));
    Object.assign(state, { windStrength: pressure, windForce, brace, fatigue: 1-stamina, time, yaw, gait, run, phase, phaseTime });
    return state;
  }
  return { state, step, footLanded };
}
