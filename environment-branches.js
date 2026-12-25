import { Quaternion, Vector3, MathUtils } from 'three';

const { sin, cos, sqrt } = Math;
const { clamp } = MathUtils;
const v = () => new Vector3();
const point = v(), arm = v(), load = v(), inverse = new Quaternion(), local = new Quaternion();

// Joint coordinates are local to the root. Trees follow a rigid body
// even after release. Each shrub has a stationary, scaled instance frame.
export class BranchRig {
  static shrub([x, y, z, scale, angle], shoots) {
    const rotation = new Quaternion().setFromAxisAngle(v().set(0, 1, 0), angle);
    const rig = new BranchRig({
      species: 'shrub', seed: 91 * x + 47 * z, scale,
      center: v().set(x, y, z), rotation, inverse: rotation.clone().invert(),
    });
    rig.bind(shoots);
    return rig;
  }

  constructor(plant) {
    this.plant = plant;
    this.shrub = plant.species === 'shrub';
    this.scale = this.shrub ? plant.scale : 1;
    this.travel = v();
    this.joints = [{ rotation: new Quaternion(), offset: v(), delta: v(), velocity: v() }];
    for (const limb of plant.limbs ?? []) {
      // Split at an actual ring so the inner and outer arcs meet at the
      // same point. Thick structural forks have a longer stiff section.
      const { spine } = limb;
      const split = Math.round((spine.length - 1) * (spine[0].r >= 0.06 ? 0.67 : 0.42));
      const hinge = spine[split];
      limb.baseJoint = this.add(0, limb.root.p, limb.end, spine[0].r, 1);
      limb.tipJoint = this.add(limb.baseJoint, hinge.p, limb.end, hinge.r, 2);
      spine.forEach((s, i) => { s.joint = i <= split ? limb.baseJoint : limb.tipJoint; });
    }
    this.structuralCount = this.joints.length;
    this.shoots = [];
  }

  add(parentIndex, pivot, end, radius, order) {
    const parent = this.joints[parentIndex];
    const axis = end.clone().sub(pivot);
    const length = axis.length();
    axis.normalize();
    // Calibrated angular responses for bough, outer bough, fork and spray.
    // Longer, thinner shoots have more leverage and lower natural frequency.
    const stiffness = clamp(radius / Math.max(length, 0.1) / 0.039, 0.36, 3.2);
    const id = this.joints.length;
    const { species, seed } = this.plant;
    const phase = seed * 0.17 + id * 2.39996;
    // Shrub canes flex near the ground and recover more quickly than
    // tree limbs. Smaller specimens spring back first.
    const frequency = (this.shrub ? [0, 8.4, 12.5, 16, 21][order] / sqrt(this.scale)
      : [0, 5.6, 8.6, 12.5, 19.5][order])
      * clamp(sqrt(stiffness), 0.8, 1.25) * (1 + 0.13 * sin(phase));
    const compliance = (this.shrub ? [0, 0.20, 0.23, 0.25, 0.31] : [0, 0.079, 0.107, 0.152, 0.26])[order]
      * (species === 'oak' ? 0.77 : species === 'birch' ? 1.12 : 1)
      / sqrt(stiffness);
    this.joints.push({
      parent, pivot, end, axis, order, phase, frequency, compliance,
      wind: parentIndex === 0 ? v() : parent.wind,
      rotation: new Quaternion(), offset: v(), angle: v(), velocity: v(), delta: v(),
    });
    return id;
  }

  // Optional render detail never feeds forces back into the rigid body.
  // Keep the list in construction order so parents are always solved first.
  bind(shoots) {
    this.joints.length = this.structuralCount;
    this.shoots = shoots;
    for (const [parent, a, b, radius, order] of shoots)
      this.add(parent, v().fromArray(a), v().fromArray(b), radius, order);
  }

  reset() {
    this.travel.setScalar(0);
    for (const j of this.joints) {
      j.angle?.setScalar(0);
      j.rotation.identity();
      j.offset.setScalar(0);
      j.velocity.setScalar(0);
      j.delta.setScalar(0);
    }
  }

  transform(index, p, out) {
    const joint = this.joints[index];
    return out.copy(p).applyQuaternion(joint.rotation).add(joint.offset);
  }

  step(sim, dt) {
    const { plant, joints, travel, shrub } = this;
    const frame = shrub ? plant : plant.trunk;
    const standing = shrub || plant.state === 'standing';
    // Advect pressure variations with the air. The same eddy reaches
    // adjacent limbs in sequence, even under a constant wind setting.
    travel.addScaledVector(sim.wind.velocity, dt * 0.39);
    const root = joints[0];
    root.delta.copy(root.velocity).negate();
    if (standing && !shrub) root.velocity.set(plant.velocity.z, 0, -plant.velocity.x);
    else root.velocity.setScalar(0);
    root.delta.add(root.velocity);

    for (let i = 1; i < joints.length; i++) {
      const j = joints[i];
      const { parent, pivot, axis, order, wind, phase, velocity, delta, angle, frequency } = j;
      if (parent === root) {
        if (standing) {
          this.transform(i, j.end, point).multiplyScalar(this.scale).applyQuaternion(frame.rotation).add(frame.center);
          sim.local(point, shrub ? null : plant, wind);
          const x = point.x - travel.x, z = point.z - travel.z;
          const a = sin(0.94*x + 0.72*z + 1.6*point.y);
          const b = sin(1.37*z - 0.68*x - point.y);
          const speed = wind.length();
          const side = 0.15*a - 0.13*b;
          const gust = 1 + 0.27*a + 0.18*b;
          wind.set(wind.x*gust - wind.z*side, wind.y + speed*(0.17*a + 0.11*b),
            wind.z*gust + wind.x*side).applyQuaternion(frame.inverse);
        } else wind.setScalar(0);
      }

      // Local drag acts across the limb. The moment arm gives a 3D
      // torque, including lift on horizontal boughs and sideways bending
      // on pendulous twigs. Limit loading as foliage streamlines.
      inverse.copy(parent.rotation).invert();
      arm.copy(axis).applyQuaternion(j.rotation).applyQuaternion(inverse);
      load.copy(wind).applyQuaternion(inverse);
      const speed = load.length();
      const pressure = speed * speed / (164 + speed * speed);
      load.crossVectors(arm, load).multiplyScalar(j.compliance * pressure / (speed || 1));
      if (order >= 3 && speed > 0) {
        // Buffeting also twists small sprays around their own stem.
        // This is a torque on the whole shoot, including the leaf normals.
        const pulse = sin(phase + 13.7*sim.time + 1.8*sin(phase + 4.2*sim.time));
        const roll = 0.7*pulse + 0.44*cos(phase*1.7 + 21.3*sim.time);
        load.addScaledVector(axis, roll * pressure * (order === 4 ? 0.46 : 0.12));
      }

      // Damped torsion spring, integrated at the simulation's fixed step.
      // Acceleration of the parent gives the child an inertial lag.
      delta.copy(velocity).negate();
      const damping = standing ? 0.46 : 0.79;
      velocity.addScaledVector(load.sub(angle), frequency * frequency * dt)
        .addScaledVector(parent.delta, -0.46)
        .multiplyScalar(1 / (1 + 2 * damping * frequency * dt));
      angle.addScaledVector(velocity, dt).clampLength(0, order === 4 ? 0.79 : 0.38);
      delta.add(velocity);
      const radians = angle.length();
      if (radians < 1e-8) local.identity();
      else local.setFromAxisAngle(arm.copy(angle).divideScalar(radians), radians);
      j.rotation.multiplyQuaternions(parent.rotation, local);
      // The child's pivot must coincide exactly with the corresponding
      // point on its moving parent: T(p) = P(pivot) + R * (p - pivot).
      j.offset.copy(pivot).applyQuaternion(parent.rotation).add(parent.offset)
        .sub(point.copy(pivot).applyQuaternion(j.rotation));
    }
  }

  // Two RGBA texels per bone. All vertices on a given leaf use a single
  // rigid transform in both the lit and shadow passes.
  writePalette(data, firstJoint = 0) {
    for (let i = 0; i < this.joints.length; i++) {
      const j = this.joints[i];
      j.rotation.toArray(data, (firstJoint + i) * 8);
      j.offset.toArray(data, (firstJoint + i) * 8 + 4);
    }
  }
}
