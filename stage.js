export function createStage(T, scene) {
  const groundColor = new T.Color(0xc9cbc9);
  scene.background = groundColor;
  const floor = new T.Mesh(new T.PlaneGeometry(200, 200), new T.ShaderMaterial({
    uniforms: { base: { value: groundColor } },
    vertexShader: `
      varying vec3 world;
      void main() {
        world = (modelMatrix * vec4(position,1.)).xyz;
        gl_Position = projectionMatrix * viewMatrix * vec4(world,1.);
      }`,
    fragmentShader: `
      uniform vec3 base;
      varying vec3 world;
      float grid(vec2 coord) {
        vec2 width = max(fwidth(coord),vec2(.0001));
        vec2 line = abs(fract(coord+.5)-.5) / width;
        return 1.-smoothstep(.0,1.05,min(line.x,line.y));
      }
      void main() {
        float distanceFromEye = length(world-cameraPosition);
        float fade = 1.-smoothstep(5.,29.,distanceFromEye);
        float ink = (.095*grid(world.xz*2.)+.105*grid(world.xz*.4))*fade;
        gl_FragColor = vec4(base*(1.-ink),1.);
        #include <colorspace_fragment>
      }`
  }));
  floor.rotation.x = -Math.PI * 0.5;
  scene.add(floor);
  const shadow = new T.Mesh(new T.PlaneGeometry(30, 30), new T.ShadowMaterial({opacity: 0.19}));
  shadow.rotation.x = floor.rotation.x;
  shadow.position.y = 0.001;
  shadow.receiveShadow = true;
  scene.add(shadow);
  scene.add(new T.HemisphereLight(0xfff6e8, 0x929dae, 1.85));
  const sun = new T.DirectionalLight(0xfff6e6, 2.45);
  sun.castShadow = true;
  Object.assign(sun.shadow.camera, {left:-4, right:4, top:4, bottom:-4, near:0.1, far:18});
  sun.shadow.mapSize.set(1024, 1024);
  sun.shadow.normalBias = 0.012;
  sun.shadow.bias = -0.00015;
  scene.add(sun, sun.target);

  const arrowShape = new T.Shape();
  arrowShape.moveTo(-0.027,0);
  arrowShape.lineTo(0.027,0);
  arrowShape.lineTo(0.027,0.65);
  arrowShape.lineTo(0.135,0.65);
  arrowShape.lineTo(0,1);
  arrowShape.lineTo(-0.135,0.65);
  arrowShape.lineTo(-0.027,0.65);
  arrowShape.closePath();
  const arrowGeometry = new T.ShapeGeometry(arrowShape).rotateX(-Math.PI/2);
  const windArrow = new T.Mesh(arrowGeometry,new T.MeshBasicMaterial({color:0x207ca1}));
  scene.add(windArrow);

  const targetMaterial = new T.MeshBasicMaterial({color:0xb06a1f});
  const targetRing = new T.Mesh(new T.RingGeometry(0.135,0.17,40),targetMaterial);
  targetRing.rotation.x = -Math.PI/2;
  const targetPin = new T.Mesh(new T.ConeGeometry(0.065,0.16,6),targetMaterial);
  targetPin.rotation.z = Math.PI;
  const targetLine = new T.Line(
    new T.BufferGeometry().setFromPoints([new T.Vector3(),new T.Vector3()]),
    new T.LineDashedMaterial({color:0xad804d,dashSize:0.09,gapSize:0.09})
  );
  targetLine.frustumCulled = false;
  const distances = new T.Float32BufferAttribute([0,0],1);
  targetLine.geometry.setAttribute('lineDistance',distances);
  scene.add(targetRing,targetPin,targetLine);

  // Sparse curled leaves close to the floor make the horizontal airflow legible.
  const geometry = new T.BufferGeometry();
  geometry.setAttribute('position', new T.Float32BufferAttribute([
    0,0,-0.063, -0.022,0,0, 0,0.008,0.013, 0.025,0,-0.004, 0,0,0.068
  ],3));
  geometry.setIndex([0,1,2,0,2,3,1,4,2,2,4,3]);
  geometry.computeVertexNormals();
  const leaves = new T.InstancedMesh(geometry,new T.MeshLambertMaterial({side:T.DoubleSide}),22);
  leaves.frustumCulled = false;
  scene.add(leaves);
  const leaf = new T.Object3D();
  const seeds = Array.from({length:leaves.count}, (_,i) => {
    leaves.setColorAt(i, new T.Color([0x996c44,0x927c54,0xa56543][i%3]));
    return { x:Math.random()*12-6, z:Math.random()*12-6, phase:Math.random()*6.28, speed:0.65+Math.random()*0.7 };
  });
  function update(dt,state) {
    const p = state.position;
    const {wind,target} = state;
    windArrow.position.set(p.x - 0.46*wind.z - 0.45*wind.x,0.014,p.z + 0.46*wind.x - 0.45*wind.z);
    windArrow.rotation.y = Math.atan2(-wind.x,-wind.z);
    windArrow.scale.z = 0.48 + 1.05*state.windStrength;
    targetRing.position.set(target.x,0.012,target.z);
    targetPin.position.set(target.x,0.12,target.z);
    const endpoints = targetLine.geometry.attributes.position;
    endpoints.setXYZ(0,p.x,0.009,p.z);
    endpoints.setXYZ(1,target.x,0.009,target.z);
    endpoints.needsUpdate = true;
    distances.setX(1,p.distanceTo(target));
    distances.needsUpdate = true;
    floor.position.set(p.x,0,p.z);
    shadow.position.set(p.x,0.001,p.z);
    sun.position.set(p.x-3.6,6,p.z+3.1);
    sun.target.position.copy(p);
    leaves.visible = state.windStrength > 0.01;
    if (!leaves.visible) return;
    seeds.forEach((s,i) => {
      const speed = state.windStrength * s.speed;
      s.x += state.wind.x * speed * dt * 5;
      s.z += state.wind.z * speed * dt * 5;
      const wrap = (value,center) => center + T.MathUtils.euclideanModulo(value-center+6,12)-6;
      s.x = wrap(s.x,p.x);
      s.z = wrap(s.z,p.z);
      s.phase += speed * dt * 7;
      leaf.position.set(s.x,0.045 + speed * (0.25 + 0.2 * Math.sin(s.phase)),s.z);
      leaf.rotation.set(s.phase, s.phase*0.72, s.phase*0.43);
      leaf.scale.setScalar(Math.min(1,state.windStrength*4) * s.speed);
      leaf.updateMatrix();
      leaves.setMatrixAt(i,leaf.matrix);
    });
    leaves.instanceMatrix.needsUpdate = true;
  }
  return {update};
}
