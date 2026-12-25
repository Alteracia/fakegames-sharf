import * as T from 'three';
import { randomStream } from './environment-model.js';
import { groundHeight, rocks, shoreRock, N, HALF } from './environment-coast.js';
import { path, groundShader } from './environment-ground.js';
import { undergrowth } from './environment-undergrowth.js';
import { createWater } from './environment-water.js';
import { FIRE_SIZE } from './environment-fire.js';

const { sin, cos } = Math;
const v = (x, y, z) => new T.Vector3(x, y, z);
const color = (hex) => new T.Color(hex);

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

export async function landscape(scene, sun, shrubs) {
  const scars = new T.DataTexture(null, FIRE_SIZE, FIRE_SIZE, T.RGFormat);
  scars.minFilter = scars.magFilter = T.LinearFilter;
  const terrain = groundShader(scars);
  const rng = randomStream(2226211831),
    obj = new T.Object3D();
  const { forest, tintSky } = sky(scene, sun);
  const geo = new T.PlaneGeometry(2 * HALF, 2 * HALF, N - 1, N - 1);
  geo.rotateX(-Math.PI / 2);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) pos.setY(i, groundHeight(pos.getX(i), pos.getZ(i)));
  geo.computeVertexNormals();
  const ground = new T.Mesh(geo, new T.MeshStandardMaterial({ metalness: 0 }));
  ground.receiveShadow = true;
  scene.add(ground);
  const water = createWater(scene, sun);

  function batch(geometry, count, shadows = true) {
    const inst = new T.InstancedMesh(geometry, new T.MeshStandardMaterial({ flatShading: geometry === shoreRock }), count);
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
  const stone = batch(shoreRock, rocks.length);
  for (const r of rocks) stone(r.x, r.y, r.z, r.w, r.h, r.d, r.color, r.angle);
  const cobble = new T.IcosahedronGeometry(1, 1);
  const vertices = cobble.attributes.position;
  for (let i = 0; i < vertices.count; i++) {
    const x = vertices.getX(i), y = vertices.getY(i), z = vertices.getZ(i);
    const r = 1 + .11 * sin(4*x + 3*z) * cos(5*y - z);
    vertices.setXYZ(i, r*x, r*y, r*z);
  }
  const pebble = batch(cobble, 130);
  for (let i = 0; i < 130; i++) {
    const x = rng(-9, 9),
      z = rng(-9, 9),
      s = rng(0.018, 0.065);
    if (path(x, z) < 0.7) pebble(x, groundHeight(x,z) - s*.09, z, s, s*.46, s*.77, 0x978574, x);
  }

  const plants = undergrowth(scene, forest, shrubs, scars);
  water.wet(ground.material, await terrain);
  let lastModel, lastState, lastBurn;
  return {
    grass(sim, low, aerial) {
      const state = [sim.tick, sim.wind.speed, sim.wind.bearing, sim.season, low, aerial].join('/');
      if (sim === lastModel && lastState === state) return;
      if (sim !== lastModel || sim.grassFire.version !== lastBurn) {
        scars.image.data = sim.grassFire.map;
        scars.needsUpdate = true;
        lastBurn = sim.grassFire.version;
      }
      lastModel = sim;
      lastState = state;
      water(sim);
      plants(sim, low, aerial);
    },
    setSky(sky) {
      tintSky(sky);
      water.light(sky);
    },
  };
}
