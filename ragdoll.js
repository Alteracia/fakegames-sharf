import { Vector3, Quaternion, MathUtils } from 'three';
import { MASS, AIR_DENSITY } from './forces.js';
import { Reflexes } from './reflexes.js';
import { surfaces, below } from './terrain.js';

const X = new Vector3(1, 0, 0),
  Y = new Vector3(0, 1, 0),
  Z = new Vector3(0, 0, 1);
const inv = (q) => q.clone().invert();
const position = (bone) => bone.getWorldPosition(new Vector3());
const orientation = (bone) => bone.getWorldQuaternion(new Quaternion());
const read = (v) => new Vector3(v.x(), v.y(), v.z());
const rad = MathUtils.degToRad;

// Each part stores its joint-to-centre offset in the character's bind axes.
// The collider's local Y follows the segment, independently of Mixamo bone axes.
export function anatomy(bones) {
  const parts = [];
  function part(key, parent, mass, area, radius, length, offset, axis, limits) {
    const align = new Quaternion().setFromUnitVectors(Y, axis.clone().normalize());
    const bone = bones[key];
    parts.push({
      key,
      parent,
      mass,
      area,
      radius,
      length,
      bone,
      offset,
      align,
      limits,
      bind: orientation(bone),
      axis: axis.clone().normalize(),
    });
  }
  function limb(key, end, parent, mass, area, radius, limits) {
    const span = position(bones[end]).sub(position(bones[key]));
    part(key, parent, mass, area, radius, span.length(), span.clone().multiplyScalar(0.5), span, limits);
  }
  // Mass in kg, broadside Cd*A in square metres. Cone spans and twist in degrees.
  part('Hips', null, 6.8, 0.063, 0.083, 0.204, new Vector3(0, -0.01, 0), X);
  part('Spine', 'Hips', 4, 0.064, 0.082, 0.19, new Vector3(0, 0.082, 0), Y, [17, 20, 16]);
  part('Spine2', 'Spine', 8.4, 0.123, 0.099, 0.236, new Vector3(0, 0.045, 0), Y, [18, 22, 22]);
  part('Neck', 'Spine2', 4.8, 0.08, 0.144, 0, new Vector3(0, 0.205, 0.01), Y, [38, 46, 54]);
  for (const side of ['Left', 'Right']) {
    limb(side + 'UpLeg', side + 'Leg', 'Hips', 3.75, 0.042, 0.054, [66, 43, 33]);
    limb(side + 'Leg', side + 'Foot', side + 'UpLeg', 2.05, 0.031, 0.047, 'knee');
    part(
      side + 'Foot',
      side + 'Leg',
      0.75,
      0.012,
      0.044,
      0.212,
      new Vector3(0, -0.062, 0.047),
      Z,
      [24, 42, 18]
    );
    limb(side + 'Arm', side + 'ForeArm', 'Spine2', 1.2, 0.019, 0.042, [82, 91, 58]);
    limb(side + 'ForeArm', side + 'Hand', side + 'Arm', 0.85, 0.014, 0.036, 'elbow');
    limb(side + 'Hand', side + 'HandMiddle4', side + 'ForeArm', 0.4, 0.002, 0.033, [38, 40, 30]);
  }
  return parts;
}

function frame(part) {
  const joint = position(part.bone);
  const basis = orientation(part.bone).multiply(inv(part.bind));
  const center = part.offset.clone().applyQuaternion(basis).add(joint);
  return { joint, center, basis, q: basis.clone().multiply(part.align) };
}

function angularVelocity(previous, current, dt) {
  const delta = current.clone().multiply(inv(previous)).normalize();
  const axis = new Vector3(delta.x, delta.y, delta.z);
  const angle = 2 * Math.atan2(axis.length(), Math.abs(delta.w));
  return axis.normalize().multiplyScalar((delta.w < 0 ? -1 : 1) * Math.min(13, angle / dt));
}

// A separate Bullet island for each actual loss of balance. Rebuild on replay
// so contact caches and sleeping bodies cannot leak across timeline seeks.
export class Ragdoll {
  constructor(A, rig, parts, s) {
    this.A = A;
    this.owned = [];
    this.parts = [];
    this.links = [];
    this.byName = new Map();
    this.tmp = this.keep(new A.btVector3(0, 0, 0));
    this.tmp2 = this.keep(new A.btVector3(0, 0, 0));
    this.quat = this.keep(new A.btQuaternion(0, 0, 0, 1));
    const config = this.keep(new A.btDefaultCollisionConfiguration());
    this.dispatcher = this.keep(new A.btCollisionDispatcher(config));
    const broadphase = this.keep(new A.btDbvtBroadphase());
    const solver = this.keep(new A.btSequentialImpulseConstraintSolver());
    this.world = this.keep(new A.btDiscreteDynamicsWorld(this.dispatcher, broadphase, solver, config));
    this.world.setGravity(this.vec(0, -9.81, 0));
    this.world.getSolverInfo().set_m_numIterations(24);
    this.world.getSolverInfo().set_m_splitImpulse(true);
    // Work in a local coordinate system even after a long run.
    this.origin = s.position.clone();
    this.terrain = s.terrain;
    this.floor = this.body(
      this.terrain ? this.courseShape() : this.keep(new A.btBoxShape(this.vec(100, 0.5, 100))),
      0,
      this.terrain ? this.origin.clone().negate() : new Vector3(0, -0.5, 0),
      new Quaternion(),
      0
    );
    this.floor.setFriction(1.05);

    // Restore both fixed-tick poses. An interpolated draw must never alter
    // either joint alignment or the inherited momentum at the handoff.
    rig.interpolate(0);
    const previous = parts.map(frame);
    rig.interpolate(1);
    this.start = rig.capture();
    const angular = Y.clone().cross(s.fall.direction).multiplyScalar(Math.min(s.fall.omega, 3.6));
    const pelvis = position(rig.bones.Hips);
    const correction = s.velocity
      .clone()
      .setY(s.verticalSpeed)
      .sub(rig.current[0].p.clone().sub(rig.previous[0].p).divideScalar(s.dt));
    for (const [i, def] of parts.entries()) {
      const state = frame(def);
      const { key, radius, length, mass } = def;
      const shape = this.keep(
        !length
          ? new A.btSphereShape(radius)
          : key.endsWith('Foot')
            ? new A.btBoxShape(this.vec(0.047, 0.104, 0.046))
            : new A.btCapsuleShape(radius, Math.max(0.008, length - 2 * radius))
      );
      const body = this.body(shape, mass, state.center.clone().sub(this.origin), state.q, i + 1);
      body.setFriction(key.endsWith('Foot') ? 1.08 : 0.77);
      body.setRollingFriction(0.028);
      body.setDamping(0.13, 0.64);
      body.setActivationState(4);
      body.setCcdMotionThreshold(radius * 0.75);
      body.setCcdSweptSphereRadius(radius * 0.68);
      const v = state.center
        .clone()
        .sub(previous[i].center)
        .divideScalar(s.dt)
        .add(correction)
        .clampLength(0, 9);
      // Apply the excess rotation from the support calculation as a velocity
      // field, leaving the planted region slower than the upper body.
      v.add(angular.clone().cross(state.center.clone().sub(pelvis)));
      const w = angularVelocity(previous[i].q, state.q, s.dt).add(angular);
      body.setLinearVelocity(this.vector(v));
      body.setAngularVelocity(this.vector(w));
      const p = { ...def, ...state, body, velocity: v, spin: w, ray: new Vector3() };
      this.parts.push(p);
      this.byName.set(key, p);
      if (def.parent) this.connect(this.byName.get(def.parent), p);
    }
    this.reflexes = new Reflexes(this, s);
  }

  courseShape() {
    const A = this.A;
    const mesh = this.keep(new A.btTriangleMesh(true, false));
    const vs = Array.from({ length: 3 }, () => this.keep(new A.btVector3(0, 0, 0)));
    for (const faces of surfaces.values())
      for (const { a, b, c, normal } of faces) {
        if (!normal.lengthSq()) continue;
        vs[0].setValue(a.x, a.y, a.z);
        vs[1].setValue(b.x, b.y, b.z);
        vs[2].setValue(c.x, c.y, c.z);
        mesh.addTriangle(...vs, false);
      }
    const shape = this.keep(new A.btBvhTriangleMeshShape(mesh, true, true));
    shape.setMargin(0.001);
    return shape;
  }

  keep(item) {
    this.owned.push(item);
    return item;
  }
  vec(x, y, z) {
    this.tmp.setValue(x, y, z);
    return this.tmp;
  }
  vector(v) {
    return this.vec(v.x, v.y, v.z);
  }
  transform(p, q) {
    const t = this.keep(new this.A.btTransform());
    t.setIdentity();
    t.setOrigin(this.vector(p));
    this.quat.setValue(q.x, q.y, q.z, q.w);
    t.setRotation(this.quat);
    return t;
  }
  body(shape, mass, p, q, id) {
    const A = this.A;
    const motion = this.keep(new A.btDefaultMotionState(this.transform(p, q)));
    const inertia = this.vec(0, 0, 0);
    if (mass) shape.calculateLocalInertia(mass, inertia);
    const info = this.keep(new A.btRigidBodyConstructionInfo(mass, motion, shape, inertia));
    const body = this.keep(new A.btRigidBody(info));
    body.setUserIndex(id);
    this.world.addRigidBody(body);
    return body;
  }
  connect(a, b) {
    b.parentPart = a;
    const A = this.A;
    const local = (p, rotation) =>
      this.transform(b.joint.clone().sub(p.center).applyQuaternion(inv(p.q)), inv(p.q).multiply(rotation));
    let joint;
    if (typeof b.limits === 'string') {
      const knee = b.limits === 'knee';
      const proximal = b.joint.clone().sub(a.joint).normalize();
      const distal = b.center.clone().sub(b.joint).normalize();
      const normal = proximal.clone().cross(distal);
      const bend = proximal.angleTo(distal);
      if (normal.lengthSq() < 0.018)
        normal
          .copy(X)
          .applyQuaternion(a.basis)
          .multiplyScalar(knee ? 1 : -1);
      const reference = new Quaternion().setFromUnitVectors(Z, normal.normalize());
      b.hinge = normal.clone().applyQuaternion(inv(a.q));
      joint = this.keep(
        new A.btHingeConstraint(a.body, b.body, local(a, reference), local(b, reference), true)
      );
      joint.setLimit(0.025 - bend, rad(knee ? 139 : 144) - bend, 0.91, 0.36, 0.96);
    } else {
      // Cone twist uses X for twist. Centre the joint on the anatomical
      // bind axes, with a small bias toward the captured posture.
      const axis = new Quaternion().setFromUnitVectors(X, b.key.endsWith('Foot') ? Y : b.axis);
      const parent = a.basis.clone().slerp(b.basis, 0.32).multiply(axis);
      const child = b.basis.clone().multiply(axis);
      joint = this.keep(new A.btConeTwistConstraint(a.body, b.body, local(a, parent), local(b, child)));
      b.limits.forEach((angle, i) => joint.setLimit(5 - i, rad(angle)));
      joint.setDamping(0.24);
    }
    this.links.push({ joint, a, b });
    this.world.addConstraint(joint, true);
  }

  // Compute air speed at each moving centre. A broadside limb catches more
  // wind than one pointing downwind. Use pose-relative exposure.
  pressure(s) {
    const base = this.terrain
      ? Math.min(
          ...this.parts.map(
            (p) => p.center.y - p.radius - 0.5 * Math.max(0, p.length - 2 * p.radius) * Math.abs(p.ray.y)
          )
        )
      : 0;
    const total = new Vector3();
    let weighted = 0,
      sum = 0;
    for (const p of this.parts) {
      const v = s.wind.clone().sub(p.velocity);
      const speed = v.length();
      const projected = Math.abs(p.ray.dot(v)) / (speed || 1);
      const area = p.area * (p.length ? 0.34 + 0.66 * Math.sqrt(Math.max(0, 1 - projected ** 2)) : 1);
      const y = p.center.y - base;
      const exposure = 0.09 + 0.91 * MathUtils.smoothstep(y, 0.09, 0.97);
      const force = v.multiplyScalar(0.5 * AIR_DENSITY * area * speed * exposure);
      // The centre of pressure is a little above the centre of mass in
      // the ground boundary layer, inducing an actual torque on each link.
      this.tmp2.setValue(0, p.radius * 0.25, 0);
      p.body.applyForce(this.vector(force), this.tmp2);
      total.add(force);
      weighted += y * force.length();
      sum += force.length();
    }
    s.windForce = total.length();
    s.pressureHeight = weighted / (sum || 1);
  }
  contacts() {
    const touching = new Set();
    this.supports = new Map();
    for (let i = 0; i < this.dispatcher.getNumManifolds(); i++) {
      const manifold = this.dispatcher.getManifoldByIndexInternal(i);
      const a = manifold.getBody0().getUserIndex(),
        b = manifold.getBody1().getUserIndex();
      if (a && b) continue;
      for (let j = 0; j < manifold.getNumContacts(); j++) {
        const c = manifold.getContactPoint(j);
        if (c.getDistance() >= 0.003 || !(a || b)) continue;
        const key = this.parts[(a || b) - 1].key;
        touching.add(key);
        const normal = read(c.get_m_normalWorldOnB()).multiplyScalar(a ? 1 : -1);
        if (normal.y > 0.64 && c.getAppliedImpulse() > 0) {
          const point = read(a ? c.getPositionWorldOnB() : c.getPositionWorldOnA()).add(this.origin);
          this.supports.set(key, { point, normal });
        }
      }
    }
    return [...touching];
  }
  sample() {
    for (const p of this.parts) {
      const t = p.body.getWorldTransform();
      const r = t.getRotation();
      p.center.copy(read(t.getOrigin())).add(this.origin);
      p.q.set(r.x(), r.y(), r.z(), r.w()).normalize();
      p.basis.copy(p.q).multiply(inv(p.align));
      p.joint.copy(p.center).sub(p.offset.clone().applyQuaternion(p.basis));
      p.ray.copy(Y).applyQuaternion(p.q);
      p.velocity.copy(read(p.body.getLinearVelocity()));
      p.spin.copy(read(p.body.getAngularVelocity()));
    }
  }
  step(s) {
    const n = Math.ceil(s.dt * 240);
    const dt = s.dt / n;
    const f = s.fall;
    this.sample();
    for (let i = 0; i < n; i++) {
      this.pressure(s);
      this.reflexes.drive(s, dt);
      this.world.stepSimulation(dt, 0);
      this.sample();
      f.contacts = this.contacts();
      this.reflexes.observe(s, dt);
    }
    let energy = 0;
    s.velocity.setScalar(0);
    for (const p of this.parts) {
      s.velocity.addScaledVector(p.velocity, p.mass / MASS);
      energy += p.mass * (p.velocity.lengthSq() + 0.012 * p.spin.lengthSq());
    }
    s.verticalSpeed = this.terrain ? s.velocity.y : 0;
    s.velocity.y = 0;
    s.speed = s.velocity.length();
    f.rmsSpeed = Math.sqrt(energy / MASS);
    const pelvis = this.parts[0].joint;
    s.floor = this.terrain ? below(pelvis, 0.04).y : 0;
    s.position.set(pelvis.x, s.floor, pelvis.z);
    const chest = this.byName.get('Spine2').basis;
    f.angle = Y.clone().applyQuaternion(chest).angleTo(Y);
    f.chest = chest.clone();
    // A curled landing can balance on hands and shins without the chest
    // ever touching the floor. Let those stable contacts support a get-up.
    const supported = this.supports.size && f.time > 0.6 && f.rmsSpeed < 0.39;
    if (f.impact === null && (supported || f.contacts.some((key) => /Hips|Spine|Neck|UpLeg/.test(key))))
      f.impact = f.time;
  }
  pose(rig) {
    // Reconstruct from the root outward. Use the fixed skeleton lengths
    // even if the iterative constraints have a small separation error.
    rig.animated.forEach((j, i) => {
      j.position.copy(this.start[i].p);
      j.quaternion.copy(this.start[i].q);
    });
    const pelvis = this.parts[0].joint;
    rig.group.position.set(pelvis.x, this.terrain ? below(pelvis, 0.04).y : 0, pelvis.z);
    rig.group.updateMatrixWorld(true);
    rig.bones.Hips.position.copy(rig.bones.Hips.parent.worldToLocal(pelvis.clone()));
    for (const p of this.parts) {
      p.bone.quaternion.copy(orientation(p.bone.parent).invert()).multiply(p.basis).multiply(p.bind);
      p.bone.updateWorldMatrix(true, false);
    }
    rig.group.updateMatrixWorld(true);
  }
  dispose() {
    for (const { joint } of this.links) this.world.removeConstraint(joint);
    for (const p of this.parts) this.world.removeRigidBody(p.body);
    this.world.removeRigidBody(this.floor);
    for (const object of this.owned.reverse()) this.A.destroy(object);
    this.owned.length = 0;
  }
}
