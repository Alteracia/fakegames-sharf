import * as T from 'three';
import { randomStream } from './environment-model.js';
import { groundHeight, rocks, shoreRock, SEA, N, HALF } from './environment-coast.js';
import { undergrowth } from './environment-undergrowth.js';
import { createWater } from './environment-water.js';

const { sin, cos, hypot } = Math;
const { smoothstep } = T.MathUtils;
const v = (x, y, z) => new T.Vector3(x, y, z);
const color = (hex) => new T.Color(hex);
function path(x, z) {
  const trail = Math.abs(x - 1 - 0.85 * sin(z * 0.44));
  const cross = Math.abs(z - 2.25 - 0.52 * sin(x * 0.82));
  const camp = hypot(x * 0.72, z - 6.25) * 0.52;
  const returnTrail = Math.abs(z + 3.9 - 0.38 * sin(x * 0.68));
  return (
    Math.min(trail, cross * 1.35, camp - 0.43, returnTrail * 1.65) +
    0.17 * sin(x * 3.1 + z * 2.7) +
    0.09 * sin(z * 8 - x * 7)
  );
}

function sky(scene, sun) {
  scene.background = color(0xf6e6c6);
  scene.fog = new T.FogExp2(0xe1eee6, 0.0135);
  const horizon = scene.background, zenith = color(0x58bbec), distant = color(0xffffff);
  const dome = new T.Mesh(
    new T.SphereGeometry(160, 48, 32),
    new T.ShaderMaterial({
      side: T.BackSide,
      uniforms: {
        lightDirection: { value: sun.position }, lightTint: { value: sun.color },
        horizon: { value: horizon }, zenith: { value: zenith },
      },
      depthWrite: false,
      vertexShader: `varying vec3 dir;
      void main(){dir=position-cameraPosition;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
      fragmentShader: `varying vec3 dir;
      uniform vec3 lightDirection,lightTint,horizon,zenith;
      void main(){
        vec3 n=normalize(dir);
        float h=pow(max(0.,n.y),.56);
        vec3 sky=mix(horizon,zenith,smoothstep(.0,.82,h));
        float sun=max(0.,dot(n,normalize(lightDirection)));
        sky+=lightTint*(.21*pow(sun,18.)+.56*pow(sun,460.)+2.6*smoothstep(.9991,.9993,sun));
        gl_FragColor=vec4(sky,1.);
        #include <colorspace_fragment>
      }`,
    })
  );
  scene.add(dome);
  const rng = randomStream(231);
  for (let layer = 0; layer < 3; layer++) {
    const positions = [],
      indices = [],
      colors = [];
    for (let i = 0; i <= 128; i++) {
      const a = (i / 128) * Math.PI * 2;
      const radius = 76 - 17 * layer;
      const peak =
        (1 + sin(a * 9 + layer * 5) * 0.35 + sin(a * 4 + layer) * 0.36 + rng(-0.11, 0.11)) *
        [9.5, 4.6, 1.8][layer];
      const tint = color([0x819cae, 0x587f89, 0x30625e][layer]);
      for (const [r, y, shade] of [
        [radius - 10, -4, 0.45],
        [radius - 6, -0.2 + rng(-0.4, 0.4), 0.73],
        [radius + rng(-2, 1), peak * 0.58, 0.92],
        [radius + 3, peak, 1.24],
      ]) {
        positions.push(sin(a) * r, y, cos(a) * r);
        const c = tint.clone().multiplyScalar(shade * rng(0.83, 1.23));
        colors.push(c.r, c.g, c.b);
      }
      if (i)
        for (let k = 0; k < 3; k++) {
          const j = (i - 1) * 4 + k;
          indices.push(j, j + 1, j + 4, j + 1, j + 5, j + 4);
        }
    }
    const geo = new T.BufferGeometry();
    geo.setAttribute('position', new T.Float32BufferAttribute(positions, 3));
    geo.setAttribute('color', new T.Float32BufferAttribute(colors, 3));
    geo.setIndex(indices);
    const mat = new T.MeshBasicMaterial({ vertexColors: true, side: T.DoubleSide });
    mat.color = distant;
    scene.add(new T.Mesh(geo, mat));
  }
  // Thin, uneven sprays leave gaps on the skyline. Rotate two crossed
  // profiles per instance to vary the outline in one draw call.
  const boughs = [], branch = randomStream(343);
  for (const a of [0, Math.PI / 2]) {
    const point = (r, y) => [r * sin(a), y, r * cos(a)];
    boughs.push(...point(-0.057,-0.5), ...point(0.054,-0.5), ...point(0,0.5));
    for (const sign of [-1, 1]) {
      for (let k = 0; k < 16; k++) {
        const u = k / 16, y = -0.32 + u * 0.81 + branch(-0.021, 0.021);
        const w = sign * (1 - u) ** 0.78 * branch(0.38, 0.96);
        const tip = y - branch(0.016, 0.11) * (1 - u);
        boughs.push(...point(0, y + 0.057), ...point(w, tip), ...point(0, y - 0.048));
        if (k % 2) boughs.push(...point(w * 0.18,y), ...point(w * 0.77,tip - 0.053), ...point(0,y - 0.042));
      }
    }
  }
  const silhouette = new T.BufferGeometry();
  silhouette.setAttribute('position', new T.Float32BufferAttribute(boughs, 3));
  const forest = new T.InstancedMesh(silhouette, new T.MeshBasicMaterial({ side: T.DoubleSide }), 1300);
  const tree = new T.Object3D();
  for (let i = 0; i < forest.count; i++) {
    const a = (2 * Math.PI * i) / forest.count,
      r = rng(36.8, 39.6);
    const h = (2.12 + 0.46 * sin(17 * a) + 0.37 * sin(8 * a)) * rng(0.65, 1.48);
    tree.position.set(r * sin(a), h * 0.5 - 0.8, r * cos(a));
    const w = h * branch(0.17, 0.33);
    tree.scale.set(w, h, w);
    tree.rotation.set(0, a + branch(-1.5, 1.5), branch(-0.09, 0.09));
    tree.updateMatrix();
    forest.setMatrixAt(i, tree.matrix);
    forest.setColorAt(i, color(0x244d50).multiplyScalar(rng(0.55, 1.12)));
  }
  scene.add(forest);
  forest.material.color = distant;
  return {
    forest,
    tintSky(sky) {
      horizon.setHex(sky.horizon);
      zenith.setHex(sky.zenith);
      distant.setHex(sky.distance);
    },
  };
}

export function landscape(scene, sun) {
  const rng = randomStream(88),
    obj = new T.Object3D();
  const { forest, tintSky } = sky(scene, sun);
  const geo = new T.PlaneGeometry(2 * HALF, 2 * HALF, N - 1, N - 1);
  geo.rotateX(-Math.PI / 2);
  const pos = geo.attributes.position,
    tints = [];
  const low = color(0x34472d),
    high = color(0x86874a),
    sand = color(0xa5825e);
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i),
      z = pos.getZ(i),
      r = hypot(x, z);
    pos.setY(i, groundHeight(x, z));
    const s = 0.45 + 0.21 * cos(0.8 * x + 0.6 * z) + 0.15 * sin(0.92 * z) + rng(-0.06, 0.06);
    const c = low
      .clone()
      .lerp(high, s)
      .lerp(sand, (1 - smoothstep(path(x, z), 0.12, 1)) * (1 - smoothstep(r, 10, 14)));
    c.lerp(color(0x536242), smoothstep(r, 11, 15) * 0.75);
    c.lerp(sand, 1 - smoothstep(pos.getY(i), SEA + 0.52, SEA + 1.12));
    tints.push(c.r, c.g, c.b);
  }
  geo.setAttribute('color', new T.Float32BufferAttribute(tints, 3));
  geo.computeVertexNormals();
  const ground = new T.Mesh(geo, new T.MeshStandardMaterial({ vertexColors: true, flatShading: true }));
  ground.receiveShadow = true;
  scene.add(ground);
  const water = createWater(scene, sun);
  water.wet(ground.material);

  function batch(geometry, count, shadows = true) {
    const inst = new T.InstancedMesh(geometry, new T.MeshStandardMaterial({ flatShading: true }), count);
    if (geometry === shoreRock) water.wet(inst.material);
    inst.count = 0;
    inst.castShadow = shadows;
    inst.receiveShadow = true;
    scene.add(inst);
    return (x, y, z, w, h, d, c, rot = 0) => {
      obj.position.set(x, y, z);
      obj.rotation.set(0, rot, 0);
      obj.scale.set(w, h, d);
      obj.updateMatrix();
      inst.setMatrixAt(inst.count, obj.matrix);
      inst.setColorAt(inst.count++, color(c));
    };
  }
  const stone = batch(shoreRock, rocks.length + 130);
  for (const r of rocks) stone(r.x, r.y, r.z, r.w, r.h, r.d, r.color, r.angle);
  for (let i = 0; i < 130; i++) {
    const x = rng(-9, 9),
      z = rng(-9, 9),
      s = rng(0.023, 0.092);
    if (path(x, z) < 0.7) stone(x, 0, z, s, s * 0.45, s * 0.8, 0xb19870, x);
  }

  const plants = undergrowth(scene, path, forest);
  let lastModel, lastState;
  return {
    grass(sim, low) {
      const state = [sim.tick, sim.wind.speed, sim.wind.bearing, sim.season, low].join('/');
      if (sim === lastModel && lastState === state) return;
      lastModel = sim;
      lastState = state;
      water(sim);
      plants(sim, low);
    },
    setSky(sky) {
      tintSky(sky);
      water.light(sky);
    },
  };
}
