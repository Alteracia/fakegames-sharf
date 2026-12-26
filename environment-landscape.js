import * as T from 'three';
import { randomStream } from './environment-model.js';
import { groundHeight, rocks, shoreRock, SEA, N, HALF } from './environment-coast.js';
import { meadow } from './environment-grass.js';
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
  const profile = [[.02,-.5],[.09,-.46],[.12,-.23],[.76,-.22],[.55,-.03],[.68,-.06],[.42,.12],[.50,.10],[.22,.32],[.27,.30],[.008,.5]];
  const silhouette = new T.LatheGeometry(profile.map(([r,y])=>new T.Vector2(r,y)),6);
  const forest = new T.InstancedMesh(silhouette, new T.MeshBasicMaterial(), 1300);
  const clock={value:0}, wind={value:new T.Vector2()};
  forest.material.onBeforeCompile=shader=>{
    Object.assign(shader.uniforms,{clock,wind});
    shader.vertexShader='uniform float clock; uniform vec2 wind;\n'+shader.vertexShader.replace('#include <begin_vertex>',
      `#include <begin_vertex>
       float h=position.y+.5; transformed.xz+=wind*h*h*(.8+.2*sin(clock*2.+instanceMatrix[3].x));`);
  };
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
  const tint = (sky) => {
    horizon.setHex(sky.horizon);
    zenith.setHex(sky.zenith);
    distant.setHex(sky.distance);
  };
  tint.wind=sim=>{
    clock.value=sim.time;
    const flow=sim.wind.velocity;
    wind.value.set(flow.x,flow.z).multiplyScalar(.20/(14+flow.length()));
  };
  return tint;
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
  const stone = batch(shoreRock, rocks.length + 130);
  for (const r of rocks) stone(r.x, r.y, r.z, r.w, r.h, r.d, r.color, r.angle);
  for (let i = 0; i < 130; i++) {
    const x = rng(-9, 9),
      z = rng(-9, 9),
      s = rng(0.023, 0.092);
    if (path(x, z) < 0.7) stone(x, 0, z, s, s * 0.45, s * 0.8, 0xb19870, x);
  }

  const grasses = meadow(scene, rng, path);
  const green = geo.attributes.color.array.slice(), colors = geo.attributes.color;
  let season;
  return {
    grass(sim) {
      grasses(sim);
      tintSky.wind(sim);
      water(sim);
      if (sim.season === season) return;
      season = sim.season;
      const autumn = season === 'autumn';
      for (let i=0; i<colors.count; i++) {
        const offset=i*3, t=autumn ? smoothstep(pos.getY(i), SEA+.48, SEA+1.1) : 0;
        const r=green[offset], g=green[offset+1], b=green[offset+2];
        colors.setXYZ(i, r+(g*.88-r*.58)*t, g*(1-.18*t), b*(1-.22*t));
      }
      colors.needsUpdate=true;
    },
    setSky(sky) {
      tintSky(sky);
      water.light(sky);
    },
  };
}
