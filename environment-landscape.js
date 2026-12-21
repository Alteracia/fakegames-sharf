import * as T from 'three';
import { randomStream } from './environment-model.js';

const { sin, cos, hypot } = Math;
const { smoothstep } = T.MathUtils;
const v = (x, y, z) => new T.Vector3(x, y, z);
const color = (hex) => new T.Color(hex);
const groundHeight = (x, z) => {
  const d = hypot(x, z);
  return -0.01 + smoothstep(d, 14, 24) * (-2.2 + 1.6 * sin(0.25 * x) * cos(0.24 * z) + 0.8 * cos(0.46 * z));
};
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

function sky(scene) {
  scene.background = color(0xf6e6c6);
  scene.fog = new T.FogExp2(0xe1eee6, 0.0135);
  const dome = new T.Mesh(
    new T.SphereGeometry(160, 48, 32),
    new T.ShaderMaterial({
      side: T.BackSide,
      depthWrite: false,
      vertexShader: `varying vec3 dir;
      void main(){dir=position;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
      fragmentShader: `varying vec3 dir;
      void main(){
        vec3 n=normalize(dir);
        float h=pow(max(0.,n.y),.56);
        vec3 sky=mix(vec3(1.,.86,.63),vec3(.11,.54,.82),smoothstep(.0,.82,h));
        float sun=max(0.,dot(n,normalize(vec3(-.72,.39,-.54))));
        sky+=vec3(.68,.40,.19)*pow(sun,18.)+vec3(1.,.7,.45)*pow(sun,580.);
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
      const radius = 68 - 13 * layer;
      const peak = 13 - layer * 3 + sin(a * 9 + layer * 5) * 3 + sin(a * 4 + layer) * 3 + rng(-1, 1);
      const tint = color([0x6a899c, 0x446875, 0x345f5d][layer]);
      for (const [r, y] of [
        [radius - 8, -4],
        [radius, peak * 0.66],
        [radius + 3, peak],
      ]) {
        positions.push(sin(a) * r, y, cos(a) * r);
        const c = tint.clone().multiplyScalar(y === peak ? 1.26 : 1);
        colors.push(c.r, c.g, c.b);
      }
      if (i)
        for (let k = 0; k < 2; k++) {
          const j = (i - 1) * 3 + k;
          indices.push(j, j + 1, j + 3, j + 1, j + 4, j + 3);
        }
    }
    const geo = new T.BufferGeometry();
    geo.setAttribute('position', new T.Float32BufferAttribute(positions, 3));
    geo.setAttribute('color', new T.Float32BufferAttribute(colors, 3));
    geo.setIndex(indices);
    scene.add(new T.Mesh(geo, new T.MeshBasicMaterial({ vertexColors: true, side: T.DoubleSide })));
  }
}

export function landscape(scene) {
  const rng = randomStream(88),
    obj = new T.Object3D();
  sky(scene);
  const geo = new T.PlaneGeometry(90, 90, 300, 300);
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
    tints.push(c.r, c.g, c.b);
  }
  geo.setAttribute('color', new T.Float32BufferAttribute(tints, 3));
  geo.computeVertexNormals();
  const ground = new T.Mesh(geo, new T.MeshStandardMaterial({ vertexColors: true, flatShading: true }));
  ground.receiveShadow = true;
  scene.add(ground);
  const lake = new T.Mesh(
    new T.CircleGeometry(57, 100),
    new T.MeshStandardMaterial({ color: 0x2989a1, roughness: 0.36 })
  );
  lake.rotation.x = -Math.PI / 2;
  lake.position.y = -1.24;
  scene.add(lake);

  function batch(geometry, count, shadows = true) {
    const inst = new T.InstancedMesh(geometry, new T.MeshStandardMaterial({ flatShading: true }), count);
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
  const stone = batch(new T.DodecahedronGeometry(1), 450);
  for (let i = 0; i < 219; i++) {
    const a = rng(0, 6.283),
      r = rng(16, 39),
      x = r * sin(a),
      z = r * cos(a),
      y = groundHeight(x, z);
    if (y < -1.32 || sin(a * 6) < -0.53 || (x < 1 && z > 10)) continue;
    const h = rng(2, 7);
    stem(x, y + 0.26 * h, z, 0.041 * h, 0.6 * h, 0.041 * h, 0x745841);
    for (let j = 0; j < 3; j++) {
      const size = h * (0.23 - j * 0.042);
      pine(x, y + h * (0.38 + j * 0.206), z, size, h * 0.49, size, [0x24594b, 0x36705a, 0x54835e][j], a + j);
    }
  }
  for (let i = 0; i < 96; i++) {
    const a = rng(0, 6.283),
      r = rng(13, 22);
    for (let k = 0; k < 3; k++) {
      const x = r * sin(a) + rng(-0.7, 0.7),
        z = r * cos(a) + rng(-0.7, 0.7),
        s = rng(0.2, 1.2);
      stone(x, groundHeight(x, z), z, s, s * rng(0.42, 1.1), s * 0.73, k === 1 ? 0x998e73 : 0x888a74, a);
    }
  }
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
  grass.count = clusters.length;
  const reading = v(0, 0, 0);
  let last = -1,
    lastModel,
    heading,
    speed;
  return (sim) => {
    time.value = sim.time;
    if (lastModel === sim && last === sim.tick && heading === sim.wind.bearing && speed === sim.wind.speed)
      return;
    last = sim.tick;
    lastModel = sim;
    heading = sim.wind.bearing;
    speed = sim.wind.speed;
    for (let i = 0; i < clusters.length; i++) {
      sim.local(clusters[i], null, reading);
      const m = 1 / (10 + reading.length());
      wind.setXY(i, reading.x * m, reading.z * m);
    }
    wind.needsUpdate = true;
  };
}
