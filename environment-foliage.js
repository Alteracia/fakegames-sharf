import * as T from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { bed, N, HALF, CELL, groundHeight } from './environment-coast.js';

const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
const beds = new T.DataTexture(bed, N, N, T.RedFormat, T.FloatType);
beds.needsUpdate = true;
const cache = new Map();

// Keep artist UVs and textures. Normalize once so physics, contact animation,
// and planting all use the same metre scale and root origin.
async function loadPlant(species) {
  const { scene } = await loader.loadAsync('/vegetation/' + species + '.glb');
  scene.updateMatrixWorld(true);
  const bounds = new T.Box3().setFromObject(scene);
  const height = bounds.max.y - bounds.min.y;
  const parts = [];
  scene.traverse(node => {
    if (!node.isMesh) return;
    const geometry = node.geometry.clone().applyMatrix4(node.matrixWorld);
    geometry.translate(0, -bounds.min.y, 0).scale(1 / height, 1 / height, 1 / height);
    parts.push({ geometry, material: node.material });
  });
  // Place the foot of the trunk on the body axis, even for an asymmetric crown.
  const foot = new T.Box3().makeEmpty(), point = new T.Vector3();
  for (const { geometry } of parts) {
    const p = geometry.attributes.position;
    for (let i = 0; i < p.count; i++) {
      point.fromBufferAttribute(p, i);
      if (point.y < 0.035) foot.expandByPoint(point);
    }
  }
  const root = foot.getCenter(point);
  for (const { geometry } of parts) geometry.translate(-root.x, 0, -root.z);
  return parts;
}

export function plantAsset(species) {
  if (!cache.has(species)) cache.set(species, loadPlant(species));
  return cache.get(species);
}

function animateMaterial(material, uniforms, depth) {
  material.onBeforeCompile = shader => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = `uniform sampler2D vegetationBed;
      uniform vec2 plantWind; uniform float plantClock, fallen, cutHeight;
      varying float stemHeight;
    ` + shader.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
      stemHeight = position.y;
      vec3 world = (modelMatrix * vec4(transformed, 1.)).xyz;
      float scale = length(modelMatrix[1].xyz);
      float radial = length(position.xz);
      float flex = smoothstep(.015,.25,radial) * smoothstep(.03,.54,position.y);
      float wave = .73 + .27*sin(plantClock*3.1 - dot(world.xz,normalize(plantWind+vec2(.0001))) * .94);
      vec3 delta = vec3(plantWind.x,0.,plantWind.y) * flex * scale * wave;
      if (fallen > .5) {
        float floorY = texture2D(vegetationBed,(world.xz + ${HALF.toFixed(1)} + ${CELL/2}) / ${(CELL*N).toFixed(2)}).r;
        float press = max(0.,floorY+.025-world.y) * smoothstep(.023,.081,radial);
        delta.y += press;
        vec2 side = (modelMatrix * vec4(position.x,0.,position.z,0.)).xz;
        delta.xz += press * .16 * side/(length(side)+.05);
      }
      transformed += (delta * mat3(modelMatrix)) / (scale*scale);
    `);
    shader.fragmentShader = 'uniform float autumn, cutHeight; varying float stemHeight;\n' +
      shader.fragmentShader.replace('#include <clipping_planes_fragment>',
        '#include <clipping_planes_fragment>\nif(stemHeight < cutHeight) discard;');
    if (!depth) shader.fragmentShader = shader.fragmentShader.replace('#include <map_fragment>', `
      #include <map_fragment>
      float foliage = smoothstep(.0,.11,diffuseColor.g - diffuseColor.r*.79) * smoothstep(.16,.42,stemHeight);
      float luma = dot(diffuseColor.rgb,vec3(.30,.58,.12));
      vec3 dry = vec3(1.75 + .65*stemHeight,.40+.49*stemHeight,.065)*luma;
      diffuseColor.rgb = mix(diffuseColor.rgb,dry,autumn*foliage);`);
  };
  material.customProgramCacheKey = () => depth ? 'plant-depth' : 'plant-color';
}

export function plantMesh(parts, {height, yaw, cut = 0, offset = 0}) {
  const group = new T.Group();
  group.position.y = offset;
  group.rotation.y = yaw;
  group.scale.setScalar(height);
  const uniforms = {
    plantWind: { value: new T.Vector2() }, plantClock: { value: 0 },
    fallen: { value: 0 }, autumn: { value: 0 }, cutHeight: { value: cut / height },
    vegetationBed: { value: beds },
  };
  const surfaces = [];
  for (const part of parts) {
    const material = part.material.clone(), mesh = new T.Mesh(part.geometry, material);
    const depth = new T.MeshDepthMaterial({depthPacking: T.RGBADepthPacking, side: T.DoubleSide});
    animateMaterial(material, uniforms, false);
    animateMaterial(depth, uniforms, true);
    mesh.customDepthMaterial = depth;
    mesh.castShadow = mesh.receiveShadow = true;
    surfaces.push(material);
    group.add(mesh);
  }
  return { group, surfaces, uniforms };
}

export function plantBushes(scene, asset) {
  const bushes = [];
  for (let i = 0; i < 36; i++) {
    const a = i * 2.39996, r = 8.5 + 6.8 * (0.5 + 0.5 * Math.sin(i * 3.17 + 1));
    const x = r * Math.cos(a), z = r * Math.sin(a);
    const height = .6 + .68 * (.5 + .5*Math.sin(i * 4.12));
    const bush = plantMesh(asset, { height, yaw: a });
    bush.group.position.set(x, groundHeight(x,z), z);
    scene.add(bush.group);
    bushes.push(bush);
  }
  const reading = new T.Vector3();
  return sim => {
    for (const {group, uniforms} of bushes) {
      reading.copy(group.position); reading.y += .6;
      sim.local(reading, null, reading);
      uniforms.plantWind.value.set(reading.x, reading.z).multiplyScalar(.48 / (12 + reading.length()));
      uniforms.plantClock.value = sim.time;
      uniforms.autumn.value = sim.season === 'autumn' ? .85 : 0;
    }
  };
}
