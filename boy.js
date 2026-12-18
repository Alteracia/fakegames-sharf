// Mixamo supplies the relaxed gaits. Wind balance and corrective footfalls are
// applied to the same skeleton after sampling the clips.
export function createBoy(T, scene, asset) {
  const root = new T.Group();
  scene.add(root);
  const model = asset.scene;
  const balancePivot = new T.Group();
  const travelOffset = new T.Group();
  root.add(balancePivot);
  balancePivot.add(travelOffset);
  travelOffset.add(model);
  let mesh;
  model.traverse(part => {
    if (part.isSkinnedMesh) mesh = part;
  });
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  mesh.frustumCulled = false;
  const bone = name => mesh.skeleton.getBoneByName('mixamorig' + name);
  const pelvis = bone('Hips'), chest = bone('Spine'), neck = bone('Neck');
  const mixer = new T.AnimationMixer(model);
  const clip = name => T.AnimationClip.findByName(asset.animations,name);
  const reference = mixer.clipAction(clip('Reference')).play();
  mixer.update(0);
  root.updateMatrixWorld(true);
  const vec = () => new T.Vector3();
  const quat = () => new T.Quaternion();
  const axis = vec(), q = quat();

  // These attachment frames use meters and model-forward +Z, independently
  // of the armature's centimeter scale and each imported joint's bind axes.
  function frame(joint, x, y, z) {
    const node = new T.Group();
    node.position.copy(joint.getWorldPosition(vec())).add(new T.Vector3(x,y,z));
    root.add(node);
    joint.attach(node);
    return node;
  }
  const hips = frame(pelvis,0,0,0);
  const spine = frame(chest,0,0,.012);
  const head = frame(bone('Head'),0,-.015,.037);
  const collar = frame(neck,0,.018,-.008);
  const scarfMaterial = new T.MeshStandardMaterial({color:0xb63a31,roughness:1});
  const wrap = new T.Mesh(new T.TorusGeometry(.098,.030,9,38),scarfMaterial);
  wrap.rotation.set(Math.PI/2+.07,-.04,0);
  wrap.scale.set(1.13,.91,1);
  collar.add(wrap);
  const scarfAnchor = new T.Group();
  scarfAnchor.position.set(-.015,.002,-.107);
  collar.add(scarfAnchor);

  // Keep the source clips intact. Subtract their planar travel from a parent
  // group, so only the wind controller advances the character across the grid.
  function locomotion(name) {
    const source = clip(name);
    const track = source.tracks.find(track => track.name === pelvis.name+'.position');
    const start = vec().fromArray(track.values);
    const end = vec().fromArray(track.values,track.values.length-3);
    const travel = pelvis.parent.localToWorld(end).sub(pelvis.parent.localToWorld(start));
    travel.y = 0;
    return {action:mixer.clipAction(source),travel};
  }
  const walk = locomotion('Walking'), run = locomotion('Running');
  const idle = mixer.clipAction(clip('Breathing Idle'));
  const arms = ['LeftArm','RightArm','LeftForeArm','RightForeArm'].map(bone);
  const armSamples = arms.map(joint => joint.quaternion.clone());
  const contactIndices = new Set();
  for (let i=0;i<mesh.geometry.attributes.position.count;i+=42) contactIndices.add(i);
  // Include extremities of the actual skinned surface for floor contact.
  const extremes = new Map(), vertex = vec();
  for (let i=0;i<mesh.geometry.attributes.position.count;i++) {
    mesh.getVertexPosition(i,vertex);
    const group = mesh.geometry.attributes.skinIndex.getX(i);
    for(let d=0;d<6;d++) {
      const value = vertex.getComponent(d>>1)*(d%2 ? 1 : -1), key = group*6+d;
      if (!extremes.has(key) || extremes.get(key).value < value) extremes.set(key,{value,i});
    }
  }
  for(const entry of extremes.values()) contactIndices.add(entry.i);
  const floorSamples = [...contactIndices];
  reference.stop();
  for (const action of [idle,walk.action,run.action]) action.play();
  const forwardAxis = new T.Vector3(1,0,0);
  const worldAxis = vec(), parentRotation = quat();
  const fallRotation = quat();
  const smooth = T.MathUtils.smoothstep;
  const strideWalk = walk.travel.length(), strideRun = run.travel.length();
  let cycle = 0, catchBlend = 0, armsOverlaid = false;
  function update(dt,state) {
    // Undo only the previous frame's fall overlay before sampling the source.
    if (armsOverlaid) arms.forEach((joint,i) => joint.quaternion.copy(armSamples[i]));
    armsOverlaid = false;
    const speed = state.velocity.length();
    const catching = state.gait === 'catch';
    catchBlend += ((catching ? 1 : 0)-catchBlend)*(1-Math.exp(-dt*12));
    const strideWeight = 1-.72*catchBlend;
    const moving = smooth(speed,.03,.35)*strideWeight;
    const stride = T.MathUtils.lerp(strideWalk,strideRun,state.run);
    const previousHalf = Math.floor(cycle*2);
    cycle = (cycle+dt*speed/(stride*strideWeight))%1;
    const landed = catching && Math.floor(cycle*2)!==previousHalf;
    walk.action.time = cycle*walk.action.getClip().duration;
    run.action.time = cycle*run.action.getClip().duration;
    walk.action.paused = run.action.paused = true;
    idle.weight = 1-moving;
    walk.action.weight = moving*(1-state.run);
    run.action.weight = moving*state.run;
    mixer.update(dt);
    travelOffset.position.copy(walk.travel).multiplyScalar(-cycle*walk.action.weight)
      .addScaledVector(run.travel,-cycle*run.action.weight);

    const sin = Math.sin(state.yaw), cos = Math.cos(state.yaw);
    const fore = state.com.x*sin + state.com.z*cos;
    const side = state.com.x*cos - state.com.z*sin;
    const foreLean = T.MathUtils.clamp(1.25*fore,-.26,.32);
    balancePivot.position.set(0,.015,0);
    balancePivot.rotation.set(foreLean,0,-T.MathUtils.clamp(side,-.20,.20));

    let groundedWeight = 0;
    if (state.phase !== 'upright') {
      const rising = state.phase === 'rising';
      const kneel = rising ? smooth(state.phaseTime,0,.76) : 0;
      const fall = state.phase === 'falling' ? smooth(state.phaseTime,0,.72) : 1;
      groundedWeight = fall*(rising ? 1-smooth(state.phaseTime,.69,1.35) : 1);
      const handWeight = state.phase === 'falling' ? smooth(state.phaseTime,0,.28) : groundedWeight;
      const direction = state.fallDirection;
      axis.set(direction.x*sin+direction.z*cos,0,-(direction.x*cos-direction.z*sin)).normalize();
      fallRotation.setFromAxisAngle(axis,1.48*(1-kneel));
      fallRotation.multiply(q.setFromAxisAngle(forwardAxis,.44*kneel));
      balancePivot.quaternion.slerp(fallRotation,groundedWeight);

      // Rotate the shoulders and elbows to catch the fall. Preserve every
      // joint translation and scale from the sampled animation.
      balancePivot.getWorldQuaternion(q);
      worldAxis.copy(forwardAxis).applyQuaternion(q);
      arms.forEach((joint,i) => {
        armSamples[i].copy(joint.quaternion);
        joint.parent.getWorldQuaternion(parentRotation);
        axis.copy(worldAxis).applyQuaternion(parentRotation.invert());
        joint.quaternion.premultiply(q.setFromAxisAngle(axis,handWeight*(i<2 ? -1.56 : -.47)));
      });
      armsOverlaid = true;
    }
    root.updateMatrixWorld(true);
    let bottom=Infinity;
    for(const i of floorSamples) {
      mesh.getVertexPosition(i,vertex).applyMatrix4(mesh.matrixWorld);
      bottom=Math.min(bottom,vertex.y);
    }
    // Keep genuine flight in the run, but keep the skin above the contact plane.
    balancePivot.position.y-=bottom<0 ? bottom : bottom*groundedWeight;
    root.updateMatrixWorld(true);
    return landed;
  }
  return {root,hips,spine,head,scarfAnchor,update};
}
