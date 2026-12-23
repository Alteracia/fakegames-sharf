import * as T from 'three';
import { randomStream } from './environment-model.js';
import { groundHeight, rocks, shoreRock, SEA, N, HALF } from './environment-coast.js';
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
  // A quiet tree line gives the distant water an irregular silhouette.
  const forest = new T.InstancedMesh(new T.ConeGeometry(1, 1, 6), new T.MeshBasicMaterial(), 1300);
  const tree = new T.Object3D();
  for (let i = 0; i < forest.count; i++) {
    const a = (2 * Math.PI * i) / forest.count,
      r = rng(36.8, 39.6);
    const h = (1.65 + 0.65 * sin(17 * a) + 0.72 * sin(8 * a)) * rng(0.65, 1.48);
    tree.position.set(r * sin(a), h * 0.5 - 0.8, r * cos(a));
    tree.scale.set(0.23 * h, h, 0.23 * h);
    tree.updateMatrix();
    forest.setMatrixAt(i, tree.matrix);
    forest.setColorAt(i, color(0x244d50).multiplyScalar(rng(0.55, 1.12)));
  }
  scene.add(forest);
  forest.material.color = distant;
  return (sky) => {
    horizon.setHex(sky.horizon);
    zenith.setHex(sky.zenith);
    distant.setHex(sky.distance);
  };
}

export function landscape(scene, sun) {
  const rng = randomStream(88),
    obj = new T.Object3D();
  const tintSky = sky(scene, sun);
  const geo = new T.PlaneGeometry(2 * HALF, 2 * HALF, N - 1, N - 1);
  geo.rotateX(-Math.PI / 2);
  const pos = geo.attributes.position,
    tints = [];
  const low = color(0x417941),
    high = color(0xa4ba5c),
    sand = color(0xd4ae76);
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
    c.lerp(color(0x67854c), smoothstep(r, 11, 15) * 0.75);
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
  // The tree line sits outside the interactive clearing.
  const pine = batch(new T.ConeGeometry(1, 1, 7), 700);
  const stem = batch(new T.CylinderGeometry(0.6, 1, 1, 6), 220);
  const stone = batch(shoreRock, rocks.length + 130);
  for (let i = 0; i < 219; i++) {
    const a = rng(0, 6.283),
      r = rng(16, 39),
      x = r * sin(a),
      z = r * cos(a),
      y = groundHeight(x, z);
    if (y < -0.53 || sin(a * 6) < -0.53 || (x < 1 && z > 10)) continue;
    const h = rng(2, 7);
    stem(x, y + 0.26 * h, z, 0.041 * h, 0.6 * h, 0.041 * h, 0x745841);
    for (let j = 0; j < 3; j++) {
      const size = h * (0.23 - j * 0.042);
      pine(x, y + h * (0.38 + j * 0.206), z, size, h * 0.49, size, [0x24594b, 0x36705a, 0x54835e][j], a + j);
    }
  }
  for (const r of rocks) stone(r.x, r.y, r.z, r.w, r.h, r.d, r.color, r.angle);
  for (let i = 0; i < 130; i++) {
    const x = rng(-9, 9),
      z = rng(-9, 9),
      s = rng(0.023, 0.092);
    if (path(x, z) < 0.7) stone(x, 0, z, s, s * 0.45, s * 0.8, 0xb19870, x);
  }

  // A clump shares one local sample. The grass shader bends tips around
  // their planted bases. A zero reading removes *all* swaying in shelter.
  const blades = [],
    bladeColors = [],
    clusters = [];
  for (let j = 0; j < 8; j++) {
    const a = rng(0, 6.28),
      dx = rng(-0.12, 0.12),
      dz = rng(-0.12, 0.12),
      w = rng(0.012, 0.029),
      h = rng(0.13, 0.36);
    blades.push(
      dx - cos(a) * w,
      0,
      dz - sin(a) * w,
      dx + sin(a) * 0.075,
      h,
      dz + cos(a) * 0.075,
      dx + cos(a) * w,
      0,
      dz + sin(a) * w
    );
    bladeColors.push(0.48, 0.62, 0.39, 1.35, 1.24, 0.97, 0.48, 0.62, 0.39);
  }
  const blade = new T.BufferGeometry();
  blade.setAttribute('position', new T.Float32BufferAttribute(blades, 3));
  blade.setAttribute('color', new T.Float32BufferAttribute(bladeColors, 3));
  const material = new T.MeshLambertMaterial({ vertexColors: true, side: T.DoubleSide });
  const time = { value: 0 };
  material.onBeforeCompile = (shader) => {
    shader.uniforms.seconds = time;
    shader.vertexShader =
      'attribute vec2 localWind; uniform float seconds;\n' +
      shader.vertexShader.replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
      float gust=.91+.09*sin(seconds*4.+instanceMatrix[3].x*1.7+instanceMatrix[3].z*2.1);
      float bend=length(localWind)*gust;
      transformed.xz+=position.y*localWind*gust;
      transformed.y*=1.-.49*bend*bend;`
      );
  };
  blade.computeVertexNormals();
  const grass = new T.InstancedMesh(blade, material, 7500);
  const wind = new T.InstancedBufferAttribute(new Float32Array(15000), 2).setUsage(T.DynamicDrawUsage);
  blade.setAttribute('localWind', wind);
  grass.receiveShadow = true;
  scene.add(grass);
  const flower = batch(new T.IcosahedronGeometry(1, 0), 1300, false);
  for (let i = 0; i < 7500; i++) {
    const x = rng(-14, 14),
      z = rng(-14, 14),
      h = rng(0.54, 1.27),
      r = hypot(x, z);
    if (r > 14 || path(x, z) < rng(0.24, 0.91)) continue;
    obj.position.set(x, -0.018, z);
    obj.scale.set(1, h, 1);
    obj.rotation.set(0, 0, 0);
    obj.updateMatrix();
    grass.setMatrixAt(clusters.length, obj.matrix);
    grass.setColorAt(
      clusters.length,
      color(rng() > 0.45 ? 0x8fb34b : 0x4c883a).lerp(color(0xdabb53), 0.23 + 0.22 * sin(0.7 * x + 0.67 * z))
    );
    clusters.push(v(x, 0.19, z));
    if (rng() < 0.058 && sin(0.7 * x + 1.9 * z) > 0.12)
      for (let j = 0; j < 4; j++)
        flower(
          x + rng(-0.12, 0.12),
          rng(0.1, 0.26) * h,
          z + rng(-0.12, 0.12),
          0.048,
          0.035,
          0.048,
          j > 1 ? 0xffdc57 : 0xfff2d3
        );
  }
  // Sparse dune grass, planted above the highest wash.
  for (let i = 0; i < 1200 && clusters.length < grass.instanceMatrix.count; i++) {
    const a = rng(0, 6.283),
      r = rng(14, 18.3),
      x = r * sin(a),
      z = r * cos(a),
      y = groundHeight(x, z);
    if (y < SEA + 0.72 || sin(2.4 * x + z) + cos(2 * z - 1.6 * x) < 0.05) continue;
    obj.position.set(x, y - 0.04, z);
    obj.scale.set(1, rng(0.64, 1.73), 1);
    obj.rotation.y = 0;
    obj.updateMatrix();
    grass.setMatrixAt(clusters.length, obj.matrix);
    grass.setColorAt(clusters.length, color(rng() > 0.55 ? 0x9ca847 : 0xbba35a));
    clusters.push(v(x, y + 0.16, z));
  }
  grass.count = clusters.length;
  const reading = v(0, 0, 0);
  let last = -1,
    lastModel,
    heading,
    speed;
  function grassWind(sim) {
    time.value = sim.time;
    if (lastModel === sim && last === sim.tick && heading === sim.wind.bearing && speed === sim.wind.speed)
      return;
    last = sim.tick;
    lastModel = sim;
    water(sim);
    heading = sim.wind.bearing;
    speed = sim.wind.speed;
    for (let i = 0; i < clusters.length; i++) {
      sim.local(clusters[i], null, reading);
      const m = 1 / (10 + reading.length());
      wind.setXY(i, reading.x * m, reading.z * m);
    }
    wind.needsUpdate = true;
  }
  return {
    grass: grassWind,
    setSky(sky) {
      tintSky(sky);
      water.light(sky);
    },
  };
}
