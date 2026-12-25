import * as T from 'three';
import { randomStream } from './environment-model.js';
import { Sprigs } from './environment-vegetation.js';
import { seasons } from './environment-trees.js';
import { groundHeight, sample, bed, rocks } from './environment-coast.js';

const { sin, cos, hypot } = Math;
const v = (x, y, z) => new T.Vector3(x, y, z);
const rgb = n => new T.Color(n);
const tip = (a, r, h) => v(cos(a) * r, h, sin(a) * r);

function tuft(rng) {
  const g = new Sprigs(rng);
  for (let j = 0; j < 11; j++) {
    const a = j * 2.4 + rng(-0.4, 0.4);
    const foot = tip(a, rng(0.01, 0.09), -0.015);
    const h = rng(0.12, 0.36), out = rng(0.05, 0.18);
    const side = tip(a + Math.PI / 2, rng(0.007, 0.016), 0);
    const mid = foot.clone().add(tip(a, out * 0.28, h * 0.63));
    const top = foot.clone().add(tip(a, out, h));
    const c = rgb(j < 3 ? 0xf3ce87 : 0xe7eea8), i = g.positions.length / 3;
    const seed = rng();
    for (const [pos, width, tint, bend] of [[foot, 1, 0.22, 0], [mid, 0.68, 0.79, 0.42]]) {
      for (const sign of [-1, 1]) g.vertex(pos.clone().addScaledVector(side, width * sign), c, tint, 0, 0, bend, 1, seed);
    }
    g.vertex(top, c, 1.65, 0, 0, 1, 1, seed);
    g.main.push(i, i + 1, i + 2, i + 2, i + 1, i + 3, i + 2, i + 3, i + 4);
    if (j === 0) {
      // A few folded husks at the end of a straw stem.
      for (let k = 0; k < 4; k++)
        g.leaf(top.clone().lerp(mid, k * 0.09), a + k * 2.4, 0.019, 0.048, rgb(0xffda8b), 1, 1.55);
    }
  }
  return g.finish();
}

function scrub(rng) {
  const g = new Sprigs(rng);
  for (let i = 0; i < 14; i++) {
    const a = i * 2.4, r = rng(0.12, 0.76);
    const h = rng(0.66, 1.2) - r * 0.41;
    const b = tip(a, 0.1, -0.05), elbow = tip(a, r * 0.6, h * 0.37), end = tip(a + 0.3, r, h);
    g.rod([b, elbow, end], [0.028, 0.016, 0.004], rgb(0x71412d), 4, 0, false, 1);
    for (let j = 0; j < 5; j++) {
      const root = elbow.clone().lerp(end, j / 5), angle = a + 2.4 * j;
      const shoot = root.clone().add(tip(angle, rng(0.15, 0.39), rng(0.06, 0.28)));
      g.rod([root, shoot], [0.009, 0.003], rgb(0x84523a), 3, 0.42, false, 1);
      const c = rgb(j < 3 ? 0x495d2e : 0x7d8a43);
      for (let k = 0; k < 14; k++)
        g.leaf(root.clone().lerp(shoot, k / 14), angle + k * 2.39, rng(0.07, 0.17), rng(-0.06, 0.1), c, 1, rng(0.64, 1.5));
    }
  }
  return g.finish();
}

function cushion(rng, lichen) {
  const g = new Sprigs(rng);
  const c = rgb(lichen ? 0xc1bd95 : 0x73803d);
  for (let j = 0; j < 26; j++) {
    const a = 2.4 * j, r = 0.24 * Math.sqrt(j / 26);
    const h = (0.15 - r * 0.42) * rng(0.67, 1.08);
    const root = tip(a, r, -0.024);
    if (lichen) {
      const fork = tip(a, r, h * 0.41), tipA = tip(a + 0.17, r + 0.018, h);
      g.rod([root, fork, tipA], [0.012, 0.007, 0.002], c, 3, 0, false, 1);
      g.leaf(fork, a - 1.52, 0.045, 0.04, c, 2, 1.32);
    } else {
      const top = tip(a, r, h);
      g.rod([root, tip(a, r, h * 0.6), top], [0.091, 0.069, 0.009], c, 5, 0, false, 0.83);
      g.leaf(top, a, 0.058, 0.05, c, 2, 1.2);
    }
  }
  return g.finish();
}

function patch(scene, geo, sites, type, uniforms, sampleCell) {
  const grass = type === 'grass', bush = type === 'bush';
  const mat = new T.MeshLambertMaterial({ vertexColors: true, side: T.DoubleSide });
  const group = new T.InstancedMesh(geo, mat, sites.length);
  group.castShadow = bush || grass;
  group.receiveShadow = true;
  const obj = new T.Object3D();
  const cells = [];
  const wind = new T.InstancedBufferAttribute(new Float32Array(2 * sites.length), 2).setUsage(T.DynamicDrawUsage);
  geo.setAttribute('breeze', wind);
  for (const [i, [x, y, z, size, angle, tint]] of sites.entries()) {
    obj.position.set(x, y, z);
    obj.scale.setScalar(size);
    obj.rotation.y = angle;
    obj.updateMatrix();
    group.setMatrixAt(i, obj.matrix);
    group.setColorAt(i, tint);
    cells.push(sampleCell(x, y, z, bush ? 0.68 : 0.18));
  }
  scene.add(group);
  group.customDepthMaterial = new T.MeshDepthMaterial({ depthPacking: T.RGBADepthPacking, side: T.DoubleSide });
  function vertex(shader) {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = `
      attribute vec3 plant;
      attribute vec2 breeze;
      uniform float seconds,season;
      varying vec3 details;
      ` + shader.vertexShader.replace('#include <begin_vertex>', `
      #include <begin_vertex>
      details = plant;
      vec3 root = instanceMatrix[3].xyz;
      float amount = length(breeze);
      vec2 dir = breeze / max(.001,amount);
      float phase = dot(root.xz,dir)*1.72 - seconds*4.4;
      float wave = .73+.24*sin(phase+.54*sin(root.x*.87-root.z*1.76))+.1*sin(phase*2.7+plant.z);
      float bend = plant.x * wave;
      vec3 world = vec3(breeze.x,0.,breeze.y);
      float scale = length(instanceMatrix[0].xyz);
      transformed += world * mat3(instanceMatrix) * (bend * ${bush ? '0.32' : grass ? '0.29' : '0.022'} / scale);
      transformed.y *= 1.-.52*amount*amount*bend*bend;
      ${bush ? 'if (season>1.5 && plant.y>.5 && plant.z<.88) transformed=vec3(0.);' : ''}
      `);
  }
  group.customDepthMaterial.onBeforeCompile = vertex;
  mat.onBeforeCompile = shader => {
    vertex(shader);
    shader.fragmentShader = 'uniform float season; varying vec3 details;\n' + shader.fragmentShader.replace(
      '#include <color_fragment>', `
      #include <color_fragment>
      if(season>.5 && details.y>.5) diffuseColor.rgb *= ${bush ? 'vec3(2.42,.51,.42)' : grass ? 'vec3(1.48,.78,.62)' : 'vec3(.86,.74,.72)'};
      if(season>1.5) diffuseColor.rgb = mix(diffuseColor.rgb,vec3(.78,.85,.86),
        smoothstep(.47,1.08,details.x*1.24 + details.z*.38)*${grass ? '.53' : '.95'});
      `);
  };
  mat.customProgramCacheKey = () => 'understory-' + type;
  group.customDepthMaterial.customProgramCacheKey = () => 'stem-' + type;
  return low => {
    group.count = low && grass ? Math.floor(cells.length * 0.69) : cells.length;
    for (let i = 0; i < group.count; i++) {
      const p = cells[i].flow;
      wind.setXY(i, p.x, p.z);
    }
    wind.needsUpdate = true;
  };
}

// A sparse layer of old leaves stays in place under the original crowns.
// The windblown leaves are separate particles owned by the simulation.
function leafLitter(scene, trees) {
  const rng = randomStream(902), litter = new Sprigs(rng);
  for (const tree of trees) {
    if (tree.conifer) continue;
    for (let i = 0; i < 160; i++) {
      const a = rng(0, 6.28), r = rng(0.35, 3.28);
      const x = tree.base.x + r * cos(a), z = tree.base.z + r * sin(a);
      const y = sample(bed, x, z);
      if (y < -0.51 || sin(3 * x + 2 * z) < -0.37) continue;
      const tint = rgb(tree.species === 'oak' ? 0x9c4920 : 0xe7a542);
      litter.leaf(v(x, y + 0.022, z), rng(0, 6.28), rng(0.075, 0.159), rng(-0.01, 0.014),
        tint, 1, rng(0.48, 1.24));
    }
  }
  const mesh = new T.Mesh(litter.finish(), new T.MeshLambertMaterial({ vertexColors: true, side: T.DoubleSide }));
  mesh.receiveShadow = true;
  scene.add(mesh);
  return mesh;
}

export function undergrowth(scene, path, forest) {
  const rng = randomStream(569), cells = new Map(), grass = [], bushes = [], moss = [], lichen = [];
  const uniforms = { seconds: { value: 0 }, season: { value: 0 }, wind: { value: new T.Vector2() } };
  function sampleCell(x, y, z, h) {
    const key = Math.floor(x * 1.65) + Math.floor(z * 1.65) * 100 + (h > 0.4 ? 10000 : 0);
    if (!cells.has(key)) cells.set(key, { p: v(x, y + h, z), flow: v() });
    return cells.get(key);
  }
  for (let i = 0; i < 15100; i++) {
    const x = rng(-18, 18), z = rng(-18, 18), r = hypot(x,z), y = groundHeight(x,z);
    if (r > 18 || y < -0.56 || (r < 12 && path(x, z) < rng(0.24, 1.02))) continue;
    const s = sin(x * 1.23 + z * 0.72) + cos(z * 1.34 - 0.3 * x) + 0.55 * sin(3 * z + 4 * x);
    const angle = rng(0, 6.28);
    if (s > -1.41) {
      const tint = rgb(r > 14 || rng() < 0.21 ? 0xcca568 : 0x82934f).lerp(rgb(0xac9f5d), rng(0, 0.61));
      grass.push([x, y, z, rng(0.39, 1.06) * (1 + 0.21 * s), angle, tint]);
    }
    if (s > 0.18 && rng() < 0.106)
      moss.push([x, y, z, rng(0.47, 1.52), angle, rgb(0xdadaac).multiplyScalar(rng(0.46, 1.2))]);
    if (s < -0.86 && rng() < 0.063) lichen.push([x, y, z, rng(0.45, 1.16), angle, rgb(0xd3dfbe)]);
    if (r > 8.6 && s > 0.6 && rng() < 0.018 && !(x < 0 && z > 10))
      bushes.push([x, y, z, rng(0.38, 1.14), angle, rgb(0xffefce).multiplyScalar(rng(0.65, 1.26))]);
  }
  for (const rock of rocks) {
    const y = sample(bed, rock.x, rock.z);
    if (y > -0.67) lichen.push([rock.x, y - 0.04, rock.z, rng(0.52, 1.18), rock.angle, rgb(0xe4d9b8)]);
  }
  for (const [x, z, size] of [[-5.3,-6,0.82],[4.4,-5.7,0.96],[3.86,-6.2,0.52],[-7.6,2.4,0.63],
    [-8,1.5,0.86],[6.4,5.6,0.68],[-3.4,7.3,0.62],[0.2,-9.6,0.77],[-7.9,14.95,0.86],[-4.5,14.72,0.73]])
    bushes.push([x, groundHeight(x,z), z, size, rng(0, 6.28), rgb(0xf6e3c2)]);
  const patches = [
    patch(scene, tuft(rng), grass, 'grass', uniforms, sampleCell),
    patch(scene, cushion(rng, false), moss, 'moss', uniforms, sampleCell),
    patch(scene, cushion(rng, true), lichen, 'lichen', uniforms, sampleCell),
    patch(scene, scrub(rng), bushes, 'bush', uniforms, sampleCell),
  ];
  forest.material.onBeforeCompile = shader => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = 'uniform float seconds; uniform vec2 wind;\n' + shader.vertexShader.replace(
      '#include <begin_vertex>', `#include <begin_vertex>
      transformed.xz += wind * pow(max(0.,position.y+.5),2.)*(.053+.021*sin(seconds*2.+instanceMatrix[3].x));`);
    shader.fragmentShader = 'uniform float season;\n' + shader.fragmentShader.replace(
      '#include <color_fragment>', `#include <color_fragment>
      if(season>1.5) diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.31,.43,.48),.17);
      else if(season>.5) diffuseColor.rgb*=vec3(1.36,.87,.72);`);
  };
  let litter;
  return (sim, low) => {
    litter ??= leafLitter(scene, sim.trees);
    litter.visible = sim.season === 'Autumn';
    uniforms.seconds.value = sim.time;
    uniforms.season.value = seasons.indexOf(sim.season);
    const wind = sim.wind.velocity;
    uniforms.wind.value.set(wind.x, wind.z).multiplyScalar(1 / (10 + wind.length()));
    for (const { p, flow } of cells.values()) {
      sim.local(p, null, flow);
      flow.multiplyScalar(1 / (10 + flow.length()));
    }
    for (const update of patches) update(low);
  };
}
