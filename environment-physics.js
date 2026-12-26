import { Quaternion, Vector3 } from 'three';
import { pose } from './environment-wind.js';
import { bed, CELL, HALF, N, SEA, sample } from './environment-coast.js';
import { poseWood } from './environment-trees.js';

// Static scenery and the attached pieces share the same box transforms used
// by wind and particle contacts. Only released parts need dynamic bodies.
export class DebrisWorld {
  constructor(A, solids, waves) {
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
    this.waves = waves;
    this.arm = this.keep(new A.btVector3(0, 0, 0));
    this.bedPointer = A._malloc(bed.byteLength);
    A.HEAPF32.set(bed, this.bedPointer / 4);
    const terrain = this.keep(new A.btHeightfieldTerrainShape(N, N, this.bedPointer, 1, -6, 6, 1, 0, false));
    terrain.setLocalScaling(this.vector(CELL, 1, CELL));
    this.add({ center: new Vector3(), rotation: new Quaternion() }, 0, terrain);
    for (const box of solids) {
      if (box.solid === false || box === box.owner?.crown) continue;
      this.add(box, 0, box.owner ? this.woodShape(box.owner) : null);
    }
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
    const shape = this.keep(new this.A.btCompoundShape());
    for (const { a, b, radius } of tree.wood) {
      const axis = b.clone().sub(a);
      const capsule = this.keep(new this.A.btCapsuleShape(radius, axis.length()));
      const rotation = new Quaternion().setFromUnitVectors(new Vector3(0, 1, 0), axis.normalize());
      shape.addChildShape(this.transform(a.clone().lerp(b, 0.5), rotation), capsule);
    }
    return shape;
  }
  add(box, mass = 0, shape = null) {
    const A = this.A;
    shape ??= this.shape(box.half);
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
    const body = this.add(box, crown ? 72 : 24, crown ? this.woodShape(box.owner) : null);
    const dir = flow.clone().normalize();
    const speed = Math.min(6, flow.length() * (crown ? 0.055 : 0.1));
    body.setLinearVelocity(this.vector(dir.x * speed, 0.45, dir.z * speed));
    body.setAngularVelocity(this.vector(dir.z * 2.7, hingeSpeed, -dir.x * 2.7));
    this.free.push({ body, box, crown });
  }
  supportTree(body, box) {
    // Distribute displaced volume along the trunk. The offset forces restore
    // pitch at a shoreline where one end can already be resting on the bed.
    let grounded = false, afloat = false;
    const velocity = body.getLinearVelocity(), spin = body.getAngularVelocity();
    const radius = box.half.x;
    for (const t of [-0.92, -0.46, 0, 0.46, 0.92]) {
      const arm = box.axes[1].clone().multiplyScalar(t);
      const point = arm.clone().add(box.center);
      const floor = sample(bed, point.x, point.z);
      const offshore = Math.abs(point.x) >= HALF || Math.abs(point.z) >= HALF;
      const water = offshore ? SEA : this.waves.at(point.x, point.z);
      grounded ||= point.y - radius < floor + 0.12;
      if (water < floor + 0.015) continue;
      const fraction = Math.min(1, (water - point.y + radius) / (2 * radius));
      if (fraction <= 0) continue;
      afloat = true;
      const vy = velocity.y() + spin.z() * arm.x - spin.x() * arm.z;
      const lift = Math.max(0, fraction * (300 - 85 * vy));
      this.arm.setValue(arm.x, arm.y, arm.z);
      body.activate();
      body.applyForce(this.vector(-velocity.x() * fraction * 10, lift, -velocity.z() * fraction * 10), this.arm);
      box.water += 0.018 * fraction;
    }
    box.owner.afloat = afloat;
    return grounded || box.owner.wood.some(({start, end, radius}) =>
      [start,end].some(p => p.y - radius <= sample(bed,p.x,p.z) + 0.06)
    );
  }
  step(dt, field) {
    if (!this.free.length) return;
    for (const { body, box, crown } of this.free) {
      const grounded = crown && this.supportTree(body, box);
      if (grounded) continue;
      const flow = field(crown || box);
      const normal = crown ? flow.clone().normalize() : new Vector3(0, 0, 1).applyQuaternion(box.rotation);
      const component = normal.dot(flow);
      if (Math.abs(component) > 1 && (crown || box.height > 0.25)) {
        const exposure = crown ? 0.014 + 0.25 * Math.abs(box.axes[1].y / box.half.y) ** 2 : 1;
        const force = normal.multiplyScalar(exposure * Math.max(-700, Math.min(700, component * Math.abs(component) * 0.84)));
        body.activate();
        body.applyCentralForce(this.vector(force.x, force.y, force.z));
      }
    }
    this.world.stepSimulation(dt, 0);
    for (const { body, box, crown } of this.free) {
      const transform = body.getWorldTransform(),
        p = transform.getOrigin(),
        q = transform.getRotation();
      box.center.set(p.x(), p.y(), p.z());
      box.rotation.set(q.x(), q.y(), q.z(), q.w()).normalize();
      pose(box);
      if (crown) {
        crown.rotation.copy(box.rotation);
        crown.center.copy(box.center).add(box.axes[1]);
        pose(crown);
        poseWood(box.owner);
      }
    }
  }
  dispose() {
    for (const body of this.bodies.values()) this.world.removeRigidBody(body);
    for (const item of this.owned.reverse()) this.A.destroy(item);
    this.A._free(this.bedPointer);
    this.owned.length = 0;
    this.bodies.clear();
  }
}
