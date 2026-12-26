import * as T from 'three';
import { randomStream } from './environment-model.js';
import { branchPalette, broadLeaf, skinBranches, Sprigs } from './environment-vegetation.js';
import { litterSites } from './environment-fire.js';
import { BranchRig } from './environment-branches.js';
import { grassCover, path } from './environment-ground.js';
import { seasons } from './environment-trees.js';
import { groundHeight, sample, bed, rocks } from './environment-coast.js';

const { sin, cos, hypot } = Math;
const v = (x, y, z) => new T.Vector3(x, y, z);
const rgb = n => new T.Color(n);
const tip = (a, r, h) => v(cos(a) * r, h, sin(a) * r);

function tuft(rng) {
  const g = new Sprigs(rng);
  for (let j = 0; j < 14; j++) {
    const a = j * 2.4 + rng(-0.4, 0.4);
    const foot = tip(a, rng(0.01, 0.105), -0.012);
    const h = rng(0.11, 0.33), out = rng(0.055, 0.23);
    const width = rng(0.0035, 0.0085);
    const turn = rng(-0.61, 0.61), droop = rng(0.04, 0.31);
    const c = rgb(j < 3 ? 0xf3ce87 : 0xe7eea8);
    const seed = rng();
    const base = g.positions.length / 3;
    for (const t of [0, 0.38, 0.72, 1]) {
      const phi = a + t * turn;
      const pos = foot.clone().add(tip(phi, out * t*t, h * (t - droop * t*t*t*t)));
      const i = g.positions.length / 3;
      if (t === 1) {
        g.vertex(pos, c, 1.52, 0.5, 1, 1, 1, seed);
        g.near.push(i-2, i-1, i);
      } else {
        const side = tip(phi + Math.PI / 2, width * (1 - 0.86 * t*t), 0);
        for (const sign of [-1, 1])
          g.vertex(pos.clone().addScaledVector(side, sign), c, 0.38 + t, (1+sign)/2, t, t*t, 1, seed);
        if (t) g.near.push(i-2, i-1, i, i, i-1, i+1);
      }
    }
    // At overview scale a single triangle retains each waving silhouette.
    g.far.push(base, base+1, base+6);
  }
  return g.finish();
}

export function scrub(rng) {
  const g = new Sprigs(rng, 1);
  for (let i = 0; i < 14; i++) {
    const a = i * 2.4, r = rng(0.12, 0.76);
    const h = rng(0.66, 1.2) - r * 0.41;
    const b = tip(a, 0.1, -0.05), elbow = tip(a, r * 0.6, h * 0.37), end = tip(a + 0.3, r, h);
    // Pin the bottom ring. The joint at the elbow carries every lateral
    // shoot, which can still twist around its own point of attachment.
    const cane = g.addJoint(0, b, end, 0.028, 1);
    const outer = g.addJoint(cane, elbow, end, 0.016, 2);
    g.rod([b, elbow, end], [0.028, 0.016, 0.004], rgb(0x71412d), 4, 0, false, 1, [0, cane, outer]);
    for (let j = 0; j < 5; j++) {
      const root = elbow.clone().lerp(end, j / 5), angle = a + 2.4 * j;
      const shoot = root.clone().add(tip(angle, rng(0.15, 0.39), rng(0.06, 0.28)));
      g.addJoint(outer, root, shoot, 0.009, 4);
      g.rod([root, shoot], [0.009, 0.003], rgb(0x84523a), 3, 0.42, false, 1);
      const c = rgb(j < 3 ? 0x495d2e : 0x7d8a43);
      for (let k = 0; k < 14; k++) {
        const f = k / 14;
        const node = { p: root.clone().lerp(shoot, f), flex: 0.42 + 0.58 * f };
        // A folded blade catches light as the shoot twists.
        const phi = angle + k * 2.39 + rng(-0.21, 0.21);
        broadLeaf(g, node, phi, rng(0.07, 0.165), c, rng(0.68, 1.52), 'aspen');
      }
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

function scatter(scene, geo, sites, type) {
  const options = { vertexColors: true, side: T.DoubleSide };
  const mat = type === 'grass' ? new T.MeshStandardMaterial({ ...options, roughness: 0.77 })
    : new T.MeshLambertMaterial(options);
  const group = new T.InstancedMesh(geo, mat, sites.length);
  group.castShadow = type === 'bush' || type === 'grass';
  group.receiveShadow = true;
  const obj = new T.Object3D();
  for (const [i, [x, y, z, size, angle, tint]] of sites.entries()) {
    obj.position.set(x, y, z);
    obj.scale.setScalar(size);
    obj.rotation.y = angle;
    obj.updateMatrix();
    group.setMatrixAt(i, obj.matrix);
    group.setColorAt(i, tint);
  }
  scene.add(group);
  group.customDepthMaterial = new T.MeshDepthMaterial({ depthPacking: T.RGBADepthPacking, side: T.DoubleSide });
  mat.customProgramCacheKey = () => 'understory-' + type;
  group.customDepthMaterial.customProgramCacheKey = () => 'stem-' + type;
  return group;
}

function shrubPatch(scene, geo, sites, season, shrubs) {
  const group = scatter(scene, geo, sites, 'bush');
  const damage = new T.InstancedBufferAttribute(new Float32Array(sites.length),1);
  geo.setAttribute('shrubBurn',damage);
  const stride = 1 + geo.userData.shoots.length;
  const pose = branchPalette(group.material, stride * sites.length);
  for (const site of sites) shrubs.push(BranchRig.shrub(site, geo.userData.shoots));
  geo.computeBoundingSphere();
  geo.boundingSphere.radius += 0.6;
  function vertex(shader) {
    shader.uniforms.season = season;
    shader.vertexShader = `
      attribute vec3 plant;
      uniform float season;
      attribute float shrubBurn;
      varying float damage;
      varying vec3 details, blade;
      ` + shader.vertexShader.replace('#include <begin_vertex>', `
      #include <begin_vertex>
      details = plant;
      blade = vec3(uv, rotateJoint(orientation,normal).y);
      damage = shrubBurn;
      if (plant.y>.5 && (damage>=1. || (season>1.5 && plant.z<.88))) transformed=vec3(0.);
      `);
    skinBranches(shader, pose, stride);
  }
  group.customDepthMaterial.onBeforeCompile = vertex;
  group.material.onBeforeCompile = shader => {
    vertex(shader);
    shader.fragmentShader = 'uniform float season; varying float damage; varying vec3 details, blade;\n' + shader.fragmentShader.replace(
      '#include <color_fragment>', `
      #include <color_fragment>
      if (details.y < .5) diffuseColor.rgb *= 1.-.91*damage;
      if (details.y > .5) {
        float vein = 1. - smoothstep(.008,.045,abs(blade.x-.5));
        diffuseColor.rgb *= (.91 + .19*details.z + .24*vein);
        if (season > .5) diffuseColor.rgb *= vec3(2.42,.51,.42);
      }
      if (season > 1.5) {
        float up = gl_FrontFacing ? blade.z : -blade.z;
        float snow = smoothstep(.25,.87,up + .29*details.z) * smoothstep(.12,.72,details.x);
        diffuseColor.rgb = mix(diffuseColor.rgb,vec3(.78,.85,.86),.95*snow);
      }
      `);
  };
  return (low, aerial) => {
    if (low || aerial) geo.setDrawRange(0, geo.userData.distant);
    else geo.setDrawRange(geo.userData.closeStart, Infinity);
    for (let i = 0; i < shrubs.length; i++) {
      shrubs[i].writePalette(pose.image.data, i * stride);
      damage.setX(i,1-(shrubs[i].fuel?.remaining ?? 1));
    }
    damage.needsUpdate = true;
    pose.needsUpdate = true;
  };
}

function patch(scene, geo, sites, type, uniforms, sampleCell) {
  const grass = type === 'grass';
  const group = scatter(scene, geo, sites, type);
  const cells = sites.map(([x, y, z]) => sampleCell(x, y, z));
  const wind = new T.InstancedBufferAttribute(new Float32Array(2 * sites.length), 2).setUsage(T.DynamicDrawUsage);
  geo.setAttribute('breeze', wind);
  function vertex(shader) {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = `
      attribute vec3 plant;
      attribute vec2 breeze;
      uniform float seconds;
      varying vec3 details;
      uniform sampler2D burnMap;
      ${grass ? 'varying vec2 bladeUV; varying vec2 burn;' : ''}
      ` + shader.vertexShader.replace('#include <begin_vertex>', `
      #include <begin_vertex>
      details = plant;
      vec3 root = instanceMatrix[3].xyz;
      ${grass ? `
      bladeUV = uv;
      burn = texture2D(burnMap, root.xz / 40. + .5).rg;
      // Vary the fan of each clump, keeping both edges of a blade together.
      float shape = fract(dot(root.xz,vec2(.7621,.3891))*(1.3+plant.z));
      transformed.y *= .73 + .54*shape;
      transformed.xz *= .78 + .62*fract(shape*4.3);
      ` : ''}
      float amount = length(breeze);
      vec2 dir = breeze / max(.001,amount);
      float phase = dot(root.xz,dir)*1.72 - seconds*4.4;
      float wave = .73+.24*sin(phase+.54*sin(root.x*.87-root.z*1.76))+.1*sin(phase*2.7+plant.z);
      float bend = plant.x * wave;
      vec3 world = vec3(breeze.x,0.,breeze.y);
      float scale = length(instanceMatrix[0].xyz);
      transformed += world * mat3(instanceMatrix) * (bend * ${grass ? '0.29' : '0.022'} / scale);
      transformed.y *= 1.-.52*amount*amount*bend*bend;
      ${grass ? 'transformed *= 1. - smoothstep(.04,.77,burn.x) * (.88 + .12*plant.z);'
        : 'transformed *= 1. - smoothstep(.04,.45,texture2D(burnMap,root.xz / 40. + .5).r);'}
      `);
  }
  group.customDepthMaterial.onBeforeCompile = vertex;
  group.material.onBeforeCompile = shader => {
    vertex(shader);
    shader.fragmentShader = 'uniform float season; varying vec3 details;\n' + shader.fragmentShader.replace(
      '#include <color_fragment>', `
      #include <color_fragment>
      if(season>.5 && details.y>.5) diffuseColor.rgb *= ${grass ? 'vec3(1.48,.78,.62)' : 'vec3(.86,.74,.72)'};
      if(season>1.5) diffuseColor.rgb = mix(diffuseColor.rgb,vec3(.78,.85,.86),
        smoothstep(.47,1.08,details.x*1.24 + details.z*.38)*${grass ? '.53' : '.95'});
      `);
    if (grass) shader.fragmentShader = 'varying vec2 bladeUV, burn;\n' + shader.fragmentShader
      .replace('#include <roughnessmap_fragment>', `
        #include <roughnessmap_fragment>
        float u = bladeUV.x - .5;
        float rib = 1.-smoothstep(.015,.07+fwidth(u),abs(u));
        float fibre = sin(64.*u + details.z*8.)*(1.-smoothstep(.01,.08,fwidth(u)));
        diffuseColor.rgb *= .93 + .14*rib + .055*fibre;
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.021,.014,.009), smoothstep(.01,.48,burn.x));
        totalEmissiveRadiance += vec3(1.6,.37,.025)*burn.y*(.35+bladeUV.y);
        roughnessFactor = .85 - .13*bladeUV.y + .05*fibre;
      `)
      .replace('#include <normal_fragment_maps>', `
        #include <normal_fragment_maps>
        vec3 up = viewMatrix[1].xyz;
        normal = normalize(normal + .68*up + .42*u*cross(normal,up));
      `);
  };
  return (low, aerial) => {
    if (grass) {
      // In an overhead view the blade is narrower than one shadow texel.
      // Keep receiving the trees' shadows without casting flickering specks.
      group.castShadow = !aerial;
      if (low || aerial) geo.setDrawRange(0, geo.userData.distant);
      else geo.setDrawRange(geo.userData.closeStart, Infinity);
    }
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
function leafLitter(scene, trees, burnMap) {
  const rng = randomStream(902),
    litter = new Sprigs(rng);
  const roots = [];
  for (const { tree, x, z } of litterSites(trees)) {
    const y = sample(bed, x, z);
    const tint = rgb(tree.species === 'oak' ? 0xba6c2a : 0xe7a542).lerp(rgb(0x653619), rng(0, 0.86));
    const start = litter.positions.length;
    broadLeaf(
      litter,
      { p: v(x, y, z), flex: 0 },
      rng(0, 6.28),
      rng(0.055, 0.13),
      tint,
      rng(0.65, 1.21),
      tree.species,
      rng(-0.02, 0.12)
    );
    // Follow the ground across each leaf and retain a slight curl.
    const p = litter.positions;
    for (let k = start; k < p.length; k += 3) {
      roots.push(Math.floor(2 * x + 40), Math.floor(2 * z + 40));
      p[k + 1] = sample(bed, p[k], p[k + 2]) + 0.003 + Math.max(0, (p[k + 1] - y) * 0.38);
    }
  }
  const mat = new T.MeshStandardMaterial({ vertexColors: true, side: T.DoubleSide, roughness: 0.91 });
  function removeLitter(shader) {
    shader.uniforms.burnMap = burnMap;
    shader.vertexShader =
      'attribute vec2 rootCell; uniform sampler2D burnMap; varying vec2 leafUV;\n' +
      shader.vertexShader.replace(
        '#include <begin_vertex>',
        '#include <begin_vertex>\nleafUV = uv; if(texelFetch(burnMap,ivec2(rootCell),0).r > .045) transformed=vec3(0.);'
      );
  }
  mat.onBeforeCompile = (shader) => {
    removeLitter(shader);
    shader.fragmentShader =
      'varying vec2 leafUV;\n' +
      shader.fragmentShader.replace(
        '#include <color_fragment>',
        `
      #include <color_fragment>
      float x = abs(leafUV.x-.5);
      float vein = 1.-smoothstep(.004,.035,x);
      float ribs = smoothstep(.83,1.,cos(38.*(leafUV.y-.55*x)));
      diffuseColor.rgb *= .90 + .42*vein + .15*ribs;

      `
      );
  };
  const mesh = new T.Mesh(litter.finish(), mat);
  mesh.geometry.setAttribute('rootCell', new T.Float32BufferAttribute(roots, 2));
  mesh.customDepthMaterial = new T.MeshDepthMaterial({
    depthPacking: T.RGBADepthPacking,
    side: T.DoubleSide,
  });
  mesh.customDepthMaterial.onBeforeCompile = removeLitter;
  mesh.castShadow = mesh.receiveShadow = true;
  scene.add(mesh);
  return mesh;
}

export function undergrowth(scene, forest, shrubs, scars) {
  const rng = randomStream(569), cells = new Map(), grass = [], bushes = [], moss = [], lichen = [];
  const uniforms = { seconds: { value: 0 }, season: { value: 0 }, wind: { value: new T.Vector2() } };
  uniforms.burnMap = { value: scars };
  function sampleCell(x, y, z) {
    const key = Math.floor(x * 1.65) + Math.floor(z * 1.65) * 100;
    if (!cells.has(key)) cells.set(key, { p: v(x, y + 0.18, z), flow: v() });
    return cells.get(key);
  }
  for (let i = 0; i < 15100; i++) {
    const x = rng(-18, 18), z = rng(-18, 18), r = hypot(x,z), y = groundHeight(x,z);
    if (r > 18 || y < -0.56 || (r < 12 && path(x, z) < rng(0.24, 1.02))) continue;
    const s = sin(x * 1.23 + z * 0.72) + cos(z * 1.34 - 0.3 * x) + 0.55 * sin(3 * z + 4 * x);
    const angle = rng(0, 6.28);
    if (s > -1.41) {
      const tint = rgb(r > 14 || rng() < 0.21 ? 0xcca568 : 0x82934f).lerp(rgb(0xac9f5d), rng(0, 0.61));
      const size = rng(0.39, 1.06) * (1 + 0.21 * s);
      // Short shoots creep into the worn edge of a path.
      const cover = grassCover(x, z);
      if (cover > 0.16) grass.push([x, y, z, size * (0.32 + 0.68 * cover), angle, tint]);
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
  // Keep the established shrub and cushion shapes independent of the
  // number of grass blades or their placement.
  const woody = randomStream(1803171266);
  const patches = [
    patch(scene, tuft(randomStream(569)), grass, 'grass', uniforms, sampleCell),
    patch(scene, cushion(woody, false), moss, 'moss', uniforms, sampleCell),
    patch(scene, cushion(woody, true), lichen, 'lichen', uniforms, sampleCell),
    shrubPatch(scene, scrub(woody), bushes, uniforms.season, shrubs),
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
  return (sim, low, aerial) => {
    litter ??= leafLitter(scene, sim.trees, uniforms.burnMap);
    litter.visible = sim.season === 'Autumn';
    uniforms.seconds.value = sim.time;
    uniforms.season.value = seasons.indexOf(sim.season);
    const wind = sim.wind.velocity;
    uniforms.wind.value.set(wind.x, wind.z).multiplyScalar(1 / (10 + wind.length()));
    for (const { p, flow } of cells.values()) {
      sim.local(p, null, flow);
      flow.multiplyScalar(1 / (10 + flow.length()));
    }
    for (const update of patches) update(low, aerial);
  };
}
