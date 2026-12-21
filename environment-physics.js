import { Quaternion, Vector3 } from 'three';
import { pose } from './environment-wind.js';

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
    this.add({ center: new Vector3(0, -0.5, 0), rotation: new Quaternion(), half: new Vector3(80, 0.5, 80) });
    for (const box of solids) if (box.solid !== false) this.add(box);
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
  add(box, mass = 0, crown = null) {
    const A = this.A;
    let shape = this.shape(box.half);
    if (crown) {
      const combined = this.keep(new A.btCompoundShape());
      combined.addChildShape(this.transform(new Vector3(), new Quaternion()), shape);
      combined.addChildShape(
        this.transform(new Vector3(0, box.half.y, 0), new Quaternion()),
        this.shape(crown.half)
      );
      shape = combined;
    }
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
    const body = this.add(box, crown ? 72 : 24, crown);
    const dir = flow.clone().normalize();
    const speed = Math.min(6, flow.length() * (crown ? 0.055 : 0.1));
    body.setLinearVelocity(this.vector(dir.x * speed, 0.45, dir.z * speed));
    body.setAngularVelocity(this.vector(dir.z * 2.7, hingeSpeed, -dir.x * 2.7));
    this.free.push({ body, box, crown });
  }
  step(dt, field) {
    if (!this.free.length) return;
    for (const { body, box, crown } of this.free) {
      const flow = field(crown || box);
      const normal = crown ? flow.clone().normalize() : new Vector3(0, 0, 1).applyQuaternion(box.rotation);
      const component = normal.dot(flow);
      if (Math.abs(component) > 1 && (crown || box.height > 0.25)) {
        const force = normal.multiplyScalar(
          Math.max(-700, Math.min(700, component * Math.abs(component) * 0.84))
        );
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
      }
    }
  }
  dispose() {
    for (const body of this.bodies.values()) this.world.removeRigidBody(body);
    for (const item of this.owned.reverse()) this.A.destroy(item);
    this.owned.length = 0;
    this.bodies.clear();
  }
}
