import { Quaternion, Vector3 } from 'three';
import { pose } from './environment-wind.js';
import { bed, CELL, N, sample } from './environment-coast.js';
import { updateWood } from './environment-trees.js';

// Static scenery and the attached pieces share the same box transforms used
// by wind and particle contacts. Only released parts need dynamic bodies.
export class DebrisWorld {
  constructor(A, solids) {
    this.A = A;
    this.owned = [];
    this.bodies = new Map();
    this.free = [];
    const config = this.keep(new A.btDefaultCollisionConfiguration());
    const dispatcher = this.keep(new A.btCollisionDispatcher(config));
    const broad = this.keep(new A.btDbvtBroadphase());
    const solver = this.keep(new A.btSequentialImpulseConstraintSolver());
    this.world = this.keep(new A.btDiscreteDynamicsWorld(dispatcher, broad, solver, config));
    this.v = this.keep(new A.btVector3(0, 0, 0));
    this.q = this.keep(new A.btQuaternion(0, 0, 0, 1));
    this.tr = this.keep(new A.btTransform());
    this.world.setGravity(this.vector(0, -9.81, 0));
    // Bullet borrows the grid until the terrain shape is destroyed. Its
    // origin is halfway between the supplied min/max, so use symmetric bounds.
    this.grid = A._malloc(bed.byteLength);
    const grid = A.HEAPF32.subarray(this.grid / 4, this.grid / 4 + bed.length);
    grid.set(bed);
    // The central meadow is exactly level. Use a single coplanar surface
    // there so thin forks cannot catch on the edges of the 20 cm triangles.
    // Its corners lie inside the level 14 m radius, well above the tide.
    const middle = (N - 1) / 2, extent = 48;
    const level = sample(bed, 0, 0);
    for (let j = middle - extent + 1; j < middle + extent; j++)
      grid.fill(level - 0.24, j * N + middle - extent + 1, j * N + middle + extent);
    this.add({
      center: new Vector3(0, level - 0.25, 0), rotation: new Quaternion(),
      half: new Vector3(extent * CELL, 0.25, extent * CELL),
    });
    const terrain = this.keep(new A.btHeightfieldTerrainShape(N, N, this.grid, 1, -8, 8, 1, A.PHY_FLOAT, false));
    terrain.setLocalScaling(this.vector(CELL, 1, CELL));
    terrain.setMargin(0.005);
    this.add({ center: new Vector3(), rotation: new Quaternion() }, 0, terrain);
    this.arm = this.keep(new A.btVector3(0, 0, 0));
    for (const box of solids) if (box.solid !== false && !box.soft) this.add(box);
  }
  keep(item) {
    this.owned.push(item);
    return item;
  }
  vector(x, y, z) {
    this.v.setValue(x, y, z);
    return this.v;
  }
  transform(center, rotation) {
    this.tr.setIdentity();
    this.tr.setOrigin(this.vector(center.x, center.y, center.z));
    this.q.setValue(rotation.x, rotation.y, rotation.z, rotation.w);
    this.tr.setRotation(this.q);
    return this.tr;
  }
  shape(half) {
    return this.keep(new this.A.btBoxShape(this.vector(half.x, half.y, half.z)));
  }
  woodShape(tree) {
    const compound = this.keep(new this.A.btCompoundShape());
    for (const piece of tree.wood) {
      const shape = this.shape(piece.half);
      shape.setMargin(0.005);
      compound.addChildShape(this.transform(piece.offset, piece.orientation), shape);
    }
    return compound;
  }
  add(box, mass = 0, shape = null) {
    const A = this.A;
    shape ??= box.owner ? this.woodShape(box.owner) : this.shape(box.half);
    const motion = this.keep(new A.btDefaultMotionState(this.transform(box.center, box.rotation)));
    const inertia = this.vector(0, 0, 0);
    if (mass) shape.calculateLocalInertia(mass, inertia);
    const info = this.keep(new A.btRigidBodyConstructionInfo(mass, motion, shape, inertia));
    const body = this.keep(new A.btRigidBody(info));
    body.setFriction(0.92);
    body.setDamping(0.25, 0.42);
    this.world.addRigidBody(body);
    this.bodies.set(box, body);
    return body;
  }
  follow(box) {
    const body = this.bodies.get(box);
    body.setWorldTransform(this.transform(box.center, box.rotation));
    this.world.updateSingleAabb(body);
  }
  release(box, flow, crown = null, hingeSpeed = 0) {
    for (const part of [box, crown])
      if (this.bodies.has(part)) {
        this.world.removeRigidBody(this.bodies.get(part));
        this.bodies.delete(part);
      }
    const mass = crown ? 72 * (box.half.x / 0.245) ** 2 * box.half.y / 2.175 : 24;
    const body = this.add(box, mass);
    if (crown) {
      body.setDamping(0.32, 0.52);
      body.setRollingFriction(0.16);
      body.setSleepingThresholds(0.12, 0.17);
    }
    const dir = flow.clone().normalize();
    const speed = Math.min(6, flow.length() * (crown ? 0.055 : 0.1));
    body.setLinearVelocity(this.vector(dir.x * speed, 0.45, dir.z * speed));
    body.setAngularVelocity(this.vector(dir.z * 2.7, hingeSpeed, -dir.x * 2.7));
    this.free.push({ body, box, crown, mass, quiet: 0 });
  }
  buoyancy({ body, box, crown, mass }, waves, dt) {
    const tree = box.owner;
    const radius = tree.radius * 0.78;
    let wet = 0;
    // Distributed displacement lets the butt rest on shore while the tip
    // pitches in the surf. Dampen point velocity, not just centre velocity.
    const count = 9;
    for (let i = 0; i < count; i++) {
      const r = box.axes[1].clone().multiplyScalar((2 * i + 1) / count - 1);
      const p = box.center.clone().add(r);
      const level = waves.at(p.x, p.z);
      if (level <= sample(bed, p.x, p.z)) continue;
      const fraction = Math.min(1, (level - p.y + radius) / (2 * radius));
      if (fraction <= 0) continue;
      wet += fraction / count;
      const speed = tree.angular.clone().cross(r).add(tree.motion);
      const weight = mass * fraction / count;
      const lift = Math.max(-8, Math.min(44, 16.9 - 6.6 * speed.y));
      this.arm.setValue(r.x, r.y, r.z);
      body.activate();
      body.applyForce(this.vector(-3 * weight * speed.x, weight * lift, -3 * weight * speed.z), this.arm);
    }
    tree.immersed = wet;
    box.water += wet * dt * 5;
    const tip = crown.center;
    if (waves.at(tip.x, tip.z) > tip.y && waves.at(tip.x, tip.z) > sample(bed, tip.x, tip.z))
      crown.water += dt * 2;
  }
  step(dt, field, waves) {
    if (!this.free.length) return;
    for (const part of this.free) {
      const { body, box, crown } = part;
      if (crown) {
        // Gusts give timber its release impulse. Only water or collisions
        // may wake a settled log. Gate panels retain their aerodynamic load.
        this.buoyancy(part, waves, dt);
        continue;
      }
      const flow = field(box);
      const normal = new Vector3(0, 0, 1).applyQuaternion(box.rotation);
      const component = normal.dot(flow);
      if (Math.abs(component) > 1 && box.height > 0.25) {
        const force = normal.multiplyScalar(
          Math.max(-700, Math.min(700, component * Math.abs(component) * 0.84))
        );
        body.activate();
        body.applyCentralForce(this.vector(force.x, force.y, force.z));
      }
    }
    // Thin forks sweep faster than their diameter during a fall. Resolve
    // landings at 180 Hz so they cannot skip the heightfield triangles.
    this.world.stepSimulation(dt, 3, dt / 3);
    for (const part of this.free) {
      const { body, box, crown } = part;
      const transform = body.getWorldTransform(),
        p = transform.getOrigin(),
        q = transform.getRotation();
      box.center.set(p.x(), p.y(), p.z());
      box.rotation.set(q.x(), q.y(), q.z(), q.w()).normalize();
      pose(box);
      if (crown) {
        const linear = body.getLinearVelocity(), spin = body.getAngularVelocity();
        box.owner.motion.set(linear.x(), linear.y(), linear.z());
        box.owner.angular.set(spin.x(), spin.y(), spin.z());
        // Small contacts across neighbouring triangles can keep a fork
        // vibrating indefinitely. Sleep after a quiet interval. Bullet can
        // still wake it on impact, as can the next rising wave.
        const tree = box.owner;
        const quiet = tree.immersed === 0 && tree.motion.lengthSq() < 0.008 && tree.angular.lengthSq() < 0.008;
        part.quiet = quiet ? part.quiet + dt : 0;
        if (body.isActive() && part.quiet > 0.55) {
          body.setLinearVelocity(this.vector(0, 0, 0));
          body.setAngularVelocity(this.vector(0, 0, 0));
          body.setActivationState(2); // ISLAND_SLEEPING
          tree.motion.setScalar(0);
          tree.angular.setScalar(0);
          part.quiet = 0;
        }
        updateWood(box.owner);
        crown.rotation.copy(box.rotation);
        crown.center.copy(tree.crownOffset).applyQuaternion(box.rotation).add(box.center);
        pose(crown);
      }
    }
  }
  dispose() {
    for (const body of this.bodies.values()) this.world.removeRigidBody(body);
    for (const item of this.owned.reverse()) this.A.destroy(item);
    this.A._free(this.grid);
    this.owned.length = 0;
    this.bodies.clear();
  }
}
