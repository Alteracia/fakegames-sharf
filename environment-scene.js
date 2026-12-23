import * as T from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { randomStream } from './environment-model.js';
import { landscape } from './environment-landscape.js';

const v = (x = 0, y = 0, z = 0) => new T.Vector3(x, y, z);
const up = v(0, 1, 0);
const { sin, cos, PI } = Math;
const mat = (color, options = {}) =>
  new T.MeshStandardMaterial({ color, roughness: 0.86, flatShading: true, ...options });
const materials = {
  stone: mat(0xaa9b85),
  wood: mat(0x87512f),
  bark: mat(0x67412a),
  edge: mat(0x523626),
  metal: mat(0x46514a, { metalness: 0.22, roughness: 0.52 }),
  brass: mat(0xffcc79, { metalness: 0.35, roughness: 0.31 }),
  rope: mat(0xf1d190),
  fabric: mat(0xd5512a, { side: T.DoubleSide }),
  water: mat(0x45ccd3, { transparent: true, opacity: 0.88, roughness: 0.18 }),
};
function mesh(geometry, material) {
  const m = new T.Mesh(geometry, material);
  m.castShadow = true;
  m.receiveShadow = true;
  return m;
}
const box = (w, h, d, m) => mesh(new T.BoxGeometry(w, h, d), m);
const cylinder = (a, b, h, m, n = 10) => mesh(new T.CylinderGeometry(a, b, h, n), m);
const sphere = (r, m, n = 0) => mesh(new T.IcosahedronGeometry(r, n), m);
function add(parent, obj, x = 0, y = 0, z = 0) {
  parent.add(obj);
  obj.position.set(x, y, z);
  return obj;
}
const group = (parent, ...pos) => add(parent, new T.Group(), ...pos);

// Bake the many small blocks, braces, branches and faceted leaves into a
// single vertex-coloured mesh per moving part. Material changes stay local.
function bake(parent) {
  const shapes = [];
  for (const item of parent.children) {
    item.updateMatrix();
    const geo = item.geometry.index ? item.geometry.toNonIndexed() : item.geometry;
    geo.applyMatrix4(item.matrix);
    geo.deleteAttribute('uv');
    const arr = new Float32Array(geo.attributes.position.count * 3);
    for (let i = 0; i < arr.length; i += 3) item.material.color.toArray(arr, i);
    geo.setAttribute('color', new T.BufferAttribute(arr, 3));
    shapes.push(geo);
  }
  parent.clear();
  const surface = mat(0xffffff, { vertexColors: true });
  add(parent, mesh(mergeGeometries(shapes), surface));
  return surface;
}
function makeWall(g, b, rng) {
  const h = b.height,
    w = b.half.x * 2;
  const stones = [0xd4c3a9, 0xc0ad95, 0xb59f85, 0xc9b89d, 0xc7b598].map((c) => mat(c));
  add(g, box(w - 0.035, h - 0.04, 0.25, materials.stone));
  for (let row = 0; row < h * 3; row++) {
    const count = Math.floor(w / 0.89) + (row % 2),
      span = w / count;
    for (let i = 0; i < count; i++) {
      const piece = add(
        g,
        box(span - 0.014, 0.32, rng(0.28, 0.303), stones[Math.floor(rng(0, 5))]),
        -w / 2 + (i + 0.5) * span,
        -h / 2 + 0.16 + row / 3,
        0
      );
      piece.rotation.y = rng(-0.014, 0.014);
    }
  }
  const cap = mat(0xe4cda8);
  for (let i = 0; i < Math.round(w); i++) {
    const step = w / Math.round(w);
    add(g, box(step - 0.008, 0.095, 0.395, cap), -w / 2 + step * (i + 0.5), h / 2 - 0.022, 0);
  }
}
function makeCrown(g, old, rng) {
  const palette = (
    old
      ? [0x9b4726, 0xcd6025, 0xe38727, 0xf6ac37, 0xf7c656]
      : [0x336848, 0x4e863e, 0x82a338, 0xabc640, 0xd7d953]
  ).map((c) => mat(c));
  for (let n = 0; n < 24; n++) {
    const angle = n * 2.39,
      y = rng(-0.52, 0.83),
      r = (1 - Math.max(0, y) * 0.62) * rng(0.39, 1.08);
    const part = add(
      g,
      sphere(rng(0.61, 1.1), palette[Math.max(0, Math.min(4, Math.floor(1.7 + y * 2.6 + rng(-1, 1))))], 0),
      r * sin(angle),
      y,
      r * cos(angle)
    );
    part.scale.set(1, rng(0.64, 0.97), 1);
    part.rotation.set(rng(), rng(), rng());
  }
}
function makeTrunk(g, b, old) {
  const h = b.height;
  add(g, cylinder(0.137, 0.25, h, materials.bark, 9));
  for (let i = 0; i < 6; i++) {
    const a = 2.4 * i;
    const branch = add(
      g,
      cylinder(0.06, 0.13, 1.94, materials.bark, 7),
      0.53 * cos(a),
      h / 2 - 0.92 + 0.26 * sin(a),
      0.53 * sin(a)
    );
    branch.quaternion.setFromUnitVectors(up, v(0.73 * cos(a), 0.9, 0.73 * sin(a)).normalize());
    if (!old) {
      const root = add(
        g,
        cylinder(0.065, 0.14, 0.7, materials.bark, 6),
        0.21 * cos(a),
        0.17 - h / 2,
        0.21 * sin(a)
      );
      root.quaternion.setFromUnitVectors(up, v(-cos(a), 1, -sin(a)).normalize());
    }
  }
}
function makeGate(g) {
  for (let i = 0; i < 7; i++) {
    const x = (i - 3) * 0.35;
    add(g, box(0.335, 1.65, 0.094, mat(i % 2 ? 0xa8663e : 0xba7745)), x, 0, 0);
  }
  for (const z of [-0.074, 0.074]) {
    for (const y of [-0.59, 0.59]) {
      add(g, box(2.46, 0.138, 0.07, materials.wood), 0, y, z);
      add(g, box(0.63, 0.105, 0.093, materials.metal), -0.945, y, z);
      for (const x of [-1.12, -0.75, 1.1]) add(g, sphere(0.039, materials.brass), x, y, z * 1.56);
    }
    const brace = add(g, box(2.46, 0.134, 0.05, materials.wood), 0, 0, z);
    brace.rotation.z = 0.44;
  }
}
function makeCrate(g) {
  add(g, box(0.88, 1.02, 0.88, mat(0xca844c)));
  for (const y of [-0.45, 0.45]) add(g, box(0.965, 0.127, 0.962, materials.wood), 0, y, 0);
  for (const x of [-0.42, 0.42])
    for (const z of [-0.42, 0.42]) add(g, box(0.09, 1, 0.09, materials.wood), x, 0, z);
  for (const z of [-0.456, 0.456]) add(g, box(1.04, 0.1, 0.047, materials.rope), 0, 0, z).rotation.z = 0.73;
}
function makeHearth(g) {
  for (let i = 0; i < 10; i++) {
    const a = (i * PI) / 5;
    add(g, sphere(0.198, materials.stone), cos(a) * 0.59, -0.017, sin(a) * 0.59).scale.y = 0.83;
  }
  for (let i = 0; i < 4; i++)
    add(g, cylinder(0.1, 0.118, 1, materials.edge), 0, 0.05, 0).rotation.set(PI / 2, 0, (i * PI) / 4);
  add(g, cylinder(0.35, 0.34, 0.12, mat(0xfa6621)), 0, 0.09, 0);
}
function makeBrazier(g) {
  const iron = mat(0x342e2b),
    copper = mat(0xb36a40);
  add(g, cylinder(0.38, 0.49, 0.43, materials.stone, 8), 0, -0.47, 0);
  add(g, cylinder(0.17, 0.24, 0.31, iron, 8), 0, -0.115, 0);
  add(g, cylinder(0.228, 0.228, 0.045, copper), 0, -0.18, 0);
  add(g, cylinder(0.46, 0.19, 0.29, iron, 12), 0, 0.19, 0);
  add(g, cylinder(0.465, 0.465, 0.06, copper, 12), 0, 0.32, 0);
  add(g, cylinder(0.4, 0.4, 0.042, materials.bark), 0, 0.36, 0);
  for (let i = 0; i < 12; i++) {
    const a = (PI * i) / 6;
    add(g, box(0.04, 0.37, 0.045, copper), 0.335 * sin(a), 0.2, 0.335 * cos(a)).rotation.set(
      0.72,
      a,
      0,
      'YXZ'
    );
    add(g, sphere(0.032, materials.brass), 0.465 * sin(a), 0.32, 0.465 * cos(a));
  }
  for (let i = 0; i < 4; i++)
    add(g, cylinder(0.054, 0.06, 0.65, materials.edge), 0, 0.42, 0).rotation.set(PI / 2, 0, i * 0.8);
}
function makeFountain(g) {
  const teal = mat(0x348b91);
  add(g, cylinder(1, 1.04, 0.27, materials.stone, 24), 0, -0.045, 0);
  add(g, cylinder(0.99, 0.99, 0.1, teal, 24), 0, 0.07, 0);
  add(g, cylinder(0.17, 0.28, 0.66, materials.stone), 0, 0.47, 0);
  add(g, cylinder(0.3, 0.245, 0.11, teal), 0, 0.713, 0);
  for (let i = 0; i < 16; i++) {
    const a = (i * PI) / 8;
    add(
      g,
      box(0.4, 0.13, 0.16, mat(i % 2 ? 0xeed6aa : 0xd9c298)),
      0.95 * sin(a),
      0.14,
      0.95 * cos(a)
    ).rotation.y = a;
  }
}
function makeCloth(g) {
  for (const x of [-1.26, 1.26]) {
    add(g, cylinder(0.048, 0.076, 3, materials.wood), x, -0.51, 0);
    add(g, cylinder(0.08, 0.069, 0.18, materials.brass), x, 0.93, 0);
  }
  add(g, cylinder(0.029, 0.029, 2.7, materials.rope), 0, 0.73, 0).rotation.z = PI / 2;
  const geo = new T.PlaneGeometry(2.2, 1.42, 32, 24);
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 320;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#bd4123';
  ctx.fillRect(0, 0, 512, 320);
  ctx.strokeStyle = '#ffdf95';
  ctx.lineWidth = 7;
  ctx.strokeRect(10, 12, 492, 294);
  ctx.lineWidth = 2;
  ctx.strokeRect(20, 21, 472, 275);
  ctx.translate(256, 160);
  for (let i = 0; i < 12; i++) {
    ctx.rotate(PI / 6);
    ctx.beginPath();
    ctx.moveTo(-10, 52);
    ctx.lineTo(0, i % 3 ? 83 : 105);
    ctx.lineTo(10, 52);
    ctx.stroke();
  }
  ctx.beginPath();
  ctx.arc(0, 0, 42, 0, 2 * PI);
  ctx.fillStyle = '#ffd377';
  ctx.fill();
  const map = new T.CanvasTexture(c);
  map.colorSpace = T.SRGBColorSpace;
  const flag = add(g, mesh(geo, mat(0xffffff, { side: T.DoubleSide, map, flatShading: false })));
  const attr = geo.attributes.position,
    rest = attr.array.slice();
  return {
    surface: flag.material,
    update(sim) {
      const flow = sim.cloth.bend,
        t = sim.time;
      const speed = Math.min(1, flow.length() * 1.7);
      for (let i = 0; i < attr.count; i++) {
        const x = rest[i * 3],
          y = rest[i * 3 + 1],
          f = (0.71 - y) / 1.42;
        const ripples = sin(t * 6 - x * 4 - f * 5) * 0.11 + sin(f * 10 + t * 3 + x * 6) * 0.06;
        const dz = (flow.z + speed * ripples) * f;
        attr.setXYZ(
          i,
          x + flow.x * f * 0.51,
          y + f * (0.36 * flow.lengthSq() + ripples * speed * 0.38),
          dz + 0.036 * sin(x * 14)
        );
      }
      attr.needsUpdate = true;
      geo.computeVertexNormals();
    },
  };
}
function makeChime(g) {
  const arm = add(g, cylinder(0.062, 0.065, 1.8, materials.wood), -0.6, 1.08, 0);
  arm.rotation.z = PI / 2;
  add(g, cylinder(0.51, 0.55, 0.13, materials.wood, 16), 0, 0.88, 0);
  add(g, cylinder(0.19, 0.51, 0.19, mat(0x33746e), 16), 0, 1.03, 0);
  const tubes = [];
  for (let i = 0; i < 5; i++) {
    const a = (2 * PI * i) / 5,
      length = 0.86 + i * 0.114;
    const pivot = group(g, cos(a) * 0.33, 0.81, sin(a) * 0.33);
    add(pivot, cylinder(0.01, 0.01, 0.28, materials.rope), 0, -0.14, 0);
    const metal = mat(i % 2 ? 0xaacbcc : 0xffcf7f, { metalness: 0.39, roughness: 0.19, flatShading: false });
    add(pivot, cylinder(0.066, 0.066, length, metal, 18), 0, -0.28 - length / 2, 0);
    add(pivot, cylinder(0.068, 0.068, 0.04, materials.metal, 18), 0, -0.22 - length, 0);
    tubes.push(pivot);
  }
  const clapper = group(g, 0, 0.81, 0);
  add(clapper, cylinder(0.012, 0.012, 1.58, materials.rope, 6), 0, -0.79, 0);
  add(clapper, sphere(0.12, materials.wood, 1), 0, -0.73, 0);
  add(clapper, box(0.22, 0.4, 0.035, materials.fabric), 0, -1.69, 0);
  const down = v(0, -1, 0);
  function swing(g, s) {
    g.quaternion.setFromUnitVectors(
      down,
      v(s.x, -Math.sqrt(Math.max(0.01, 1 - s.x * s.x - s.z * s.z)), s.z).normalize()
    );
  }
  return ({ chime, time }) => {
    swing(clapper, chime);
    chime.tubes.forEach((tube, i) => {
      swing(tubes[i], tube);
      const glow = Math.max(0, 1 - (time - tube.lastStrike) * 3);
      tubes[i].children[1].material.emissive.setHex(0xffbc53).multiplyScalar(0.62 * glow);
    });
  };
}
function makeFlame(parent) {
  const g = group(parent);
  for (let i = 0; i < 7; i++) {
    const m = new T.MeshBasicMaterial({ color: i % 2 ? 0xff8a19 : 0xffda4c, toneMapped: false });
    const tongue = add(
      g,
      mesh(new T.ConeGeometry(i ? 0.113 : 0.21, 1, 7).translate(0, 0.5, 0), m),
      0.135 * cos(i * 2.4),
      0,
      0.135 * sin(i * 2.4)
    );
    tongue.castShadow = false;
  }
  g.visible = false;
  return g;
}

function makeParticles(scene) {
  const batches = {};
  for (const [type, size, shade] of [
    ['water', 0.042, 0x93edff],
    ['fire', 0.096, 0xff8d1c],
    ['leaf', 0.1, 0xeda92d],
  ]) {
    const geometry = type === 'leaf' ? new T.PlaneGeometry(0.225, 0.109) : new T.IcosahedronGeometry(size, 0);
    const material = new T.MeshBasicMaterial({ color: shade, side: T.DoubleSide, toneMapped: false });
    if (type === 'water') material.color.setHex(0xb8f7ff);
    const batch = add(scene, new T.InstancedMesh(geometry, material, 650));
    batch.instanceMatrix.setUsage(T.DynamicDrawUsage);
    batch.frustumCulled = false;
    batches[type] = batch;
  }
  const temp = new T.Object3D(),
    tint = new T.Color();
  return (sim) => {
    for (const batch of Object.values(batches)) batch.count = 0;
    for (const p of sim.particles) {
      const batch = batches[p.type],
        age = 1 - p.life / p.maxLife;
      temp.position.copy(p.pos);
      temp.rotation.set(p.spin, 0.61 * p.spin, 0.62 * p.spin);
      temp.scale.setScalar(1);
      if (p.type === 'fire') {
        temp.scale.setScalar(1.55 - age * 1.25);
        batch.setColorAt(batch.count, tint.setRGB(1, 1.35 - age, 1));
      } else if (p.type === 'water') {
        temp.quaternion.setFromUnitVectors(up, temp.scale.copy(p.vel).normalize());
        temp.scale.set(0.74, 1 + p.vel.length() * 0.15, 0.74);
      } else batch.setColorAt(batch.count, tint.setHex(p.owner.id.startsWith('Oak') ? 0x9fe5a9 : 0xffecb2));
      if (p.type === 'fire' && p.owner === sim.brazier) {
        temp.quaternion.setFromUnitVectors(up, temp.scale.copy(p.vel).normalize());
        temp.scale.set(0.24, 0.62, 0.24).multiplyScalar(1 - age);
      }
      temp.updateMatrix();
      batch.setMatrixAt(batch.count++, temp.matrix);
    }
    for (const batch of Object.values(batches)) {
      batch.instanceMatrix.needsUpdate = true;
      if (batch.instanceColor) batch.instanceColor.needsUpdate = true;
    }
  };
}

function windOverlay(scene) {
  const g = group(scene),
    max = 1400;
  const lines = new T.BufferGeometry();
  const attr = new T.BufferAttribute(new Float32Array(max * 18), 3).setUsage(T.DynamicDrawUsage);
  lines.setAttribute('position', attr);
  const arrows = add(
    g,
    new T.LineSegments(lines, new T.LineBasicMaterial({ color: 0xfff4ac, toneMapped: false }))
  );
  arrows.frustumCulled = false;
  const patches = add(
    g,
    new T.InstancedMesh(
      new T.BoxGeometry(0.83, 0.045, 0.83),
      new T.MeshBasicMaterial({ color: 0x58d9ff, transparent: true, opacity: 0.61, depthWrite: false }),
      max
    )
  );
  patches.frustumCulled = false;
  const m = new T.Matrix4(),
    p = v(),
    dir = v(),
    tip = v(),
    barb = v(),
    point = v();
  return (sim, enabled, height) => {
    g.visible = enabled;
    if (!enabled) return;
    let n = 0;
    patches.count = 0;
    const line = (a, b) => {
      attr.setXYZ(n++, a.x, a.y, a.z);
      attr.setXYZ(n++, b.x, b.y, b.z);
    };
    for (const y of height === 'all' ? [0.5, 1.6, 2.7] : [+height])
      for (let x = -10; x <= 10; x++)
        for (let z = -10; z <= 10; z++) {
          p.set(x, y, z);
          sim.local(p, null, dir);
          const speed = dir.length();
          if (speed < 0.01) {
            if (sim.wind.velocity.lengthSq() > 0.01)
              patches.setMatrixAt(patches.count++, m.makeTranslation(x, y, z));
            continue;
          }
          const length = 0.13 + 0.77 * (speed / (speed + 14));
          dir.normalize();
          tip.copy(p).addScaledVector(dir, length);
          line(p, tip);
          barb
            .crossVectors(dir, up)
            .normalize()
            .multiplyScalar(0.15 * length);
          for (const sign of [-1, 1])
            line(
              tip,
              point
                .copy(tip)
                .addScaledVector(dir, -0.3 * length)
                .addScaledVector(barb, sign)
            );
        }
    lines.setDrawRange(0, n);
    attr.needsUpdate = true;
    patches.instanceMatrix.needsUpdate = true;
  };
}

function streamers(scene) {
  const ribbons = [];
  const pole = mat(0x674328);
  for (const [x, z] of [
    [-2, -0.55],
    [-2, -2.95],
    [-5.3, -3.18],
    [-5.3, -1.8],
    [-1.95, 1.37],
  ]) {
    add(scene, cylinder(0.015, 0.023, 1.72, pole, 6), x, 0.86, z);
    add(scene, sphere(0.048, materials.brass), x, 1.72, z);
    for (const y of [0.5, 1.6]) {
      const length = y > 1 ? 0.62 : 0.44;
      const geo = new T.PlaneGeometry(length, 0.115, 10, 1).translate(length / 2, 0, 0);
      const ribbon = add(
        scene,
        mesh(geo, y > 1 ? materials.fabric : mat(0xffdf77, { side: T.DoubleSide })),
        x,
        y,
        z
      );
      ribbons.push(ribbon);
    }
  }
  return (sim) => {
    for (const ribbon of ribbons) {
      const flow = sim.local(ribbon.position);
      const n = flow.length();
      const direction = flow.divideScalar(n || 1).multiplyScalar(Math.min(1, n / 3));
      direction.y -= n > 1 ? 0.055 : 1;
      // Let the knot hang just clear of the pole and show its broad face.
      if (n < 0.1) direction.z -= 0.14;
      ribbon.quaternion.setFromUnitVectors(v(1, 0, 0), direction.normalize());
      if (n < 0.1) ribbon.rotateX(1.02);
      const a = ribbon.geometry.attributes.position;
      for (let j = 0; j < a.count; j++) {
        const f = a.getX(j);
        a.setZ(j, 0.12 * f * sin(17 * f - sim.time * 10) * Math.min(1, n / 8));
      }
      a.needsUpdate = true;
    }
  };
}

// The same source drives illumination on land, the disc in the sky and
// specular colour on the water. Presets don't change the simulation clock.
const skies = {
  day: {
    direction: [-11, 16, 8], light: 0xffedcc, intensity: 2.36,
    fill: 0xf3fcff, ground: 0x839871, horizon: 0xfff0d7, zenith: 0x58bbec,
    mist: 0xc3e6ee, distance: 0xffffff,
  },
  dusk: {
    direction: [-12, 4.5, 16], light: 0xffc47a, intensity: 2.9,
    fill: 0xe7b3b0, ground: 0x986577, horizon: 0xffb977, zenith: 0x865ea8,
    mist: 0xffaa74, distance: 0xf6a690,
  },
  moon: {
    direction: [-14, 6, 14], light: 0x94d4ff, intensity: 0.94,
    fill: 0x4561a3, ground: 0x294678, horizon: 0x1e4886, zenith: 0x080e33,
    mist: 0x1c4897, distance: 0x415ea0,
  },
};

export function createScene(model) {
  const scene = new T.Scene(),
    rng = randomStream(172);
  const fill = new T.HemisphereLight(0xf3fcff, 0x839871, 1.3);
  scene.add(fill);
  const sun = add(scene, new T.DirectionalLight(0xffedcc, 2.36), -11, 16, 8);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  sun.position.multiplyScalar(1.6);
  Object.assign(sun.shadow.camera, { left: -25, right: 25, top: 25, bottom: -25, near: 0.1, far: 70 });
  sun.shadow.normalBias = 0.018;
  sun.shadow.bias = -0.00015;
  const { grass, setSky } = landscape(scene, sun);
  function setLighting(id) {
    const sky = skies[id];
    sun.position.fromArray(sky.direction).normalize().multiplyScalar(34);
    sun.color.setHex(sky.light);
    sun.intensity = sky.intensity;
    fill.color.setHex(sky.fill);
    fill.groundColor.setHex(sky.ground);
    scene.fog.color.setHex(sky.mist);
    setSky(sky);
  }
  const overlay = windOverlay(scene),
    particles = makeParticles(scene),
    ribbons = streamers(scene);
  const picks = [],
    parts = [],
    updates = [];
  const light = add(scene, new T.PointLight(0xff8024, 3.8, 4, 1.4));
  const shoreLight = add(scene, new T.PointLight(0xff7931, 3.8, 4.5, 1.5));
  shoreLight.position.copy(model.brazier.center).y += 0.72;
  const flare = document.createElement('canvas');
  flare.width = flare.height = 96;
  const ctx = flare.getContext('2d');
  const gradient = ctx.createRadialGradient(48, 48, 1, 48, 48, 48);
  gradient.addColorStop(0, 'rgba(255,172,38,.68)');
  gradient.addColorStop(0.4, 'rgba(255,104,15,.3)');
  gradient.addColorStop(1, 'rgba(255,61,3,0)');
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, 96, 96);
  const texture = new T.CanvasTexture(flare);
  for (const b of model.solids) {
    const g = group(scene);
    const id = b.id;
    let surface;
    if (id.endsWith('wall')) makeWall(g, b, rng);
    else if (id === 'Old tree' || id === 'Oak') makeTrunk(g, b, id === 'Old tree');
    else if (id.endsWith('canopy')) makeCrown(g, id.startsWith('Old'), rng);
    else if (id === 'Gate') makeGate(g);
    else if (id === 'Stump') add(g, cylinder(0.246, 0.32, b.height, materials.bark));
    else if (id === 'Fountain') {
      makeFountain(g);
      add(scene, cylinder(0.895, 0.895, 0.04, materials.water, 32), b.center.x, 0.34, b.center.z);
    } else if (id === 'Hearth') makeHearth(g);
    else if (id === 'Brazier') makeBrazier(g);
    else if (model.posts.includes(b)) {
      add(g, cylinder(0.14, 0.155, b.height + 0.58, materials.wood, 9), 0, -0.29, 0);
      add(g, cylinder(0.15, 0.16, 0.09, materials.edge, 9), 0, b.height / 2 - 0.14, 0);
      for (let j = 0; j < 4; j++)
        add(g, cylinder(0.168, 0.168, 0.042, materials.rope), 0, b.height / 2 - 0.24 - j * 0.045, 0);
      add(g, cylinder(0.102, 0.102, 0.008, materials.bark, 9), 0, b.height / 2, 0);
    } else if (id === 'Rock') add(g, sphere(0.35, materials.stone)).scale.set(1, 0.72, 0.92);
    else if (id.endsWith('crate')) makeCrate(g);
    else if (id === 'Banner') {
      const cloth = makeCloth(g);
      surface = cloth.surface;
      updates.push(cloth.update);
    } else {
      add(g, box(b.half.x * 2, b.height, b.half.z * 2, materials.wood));
      for (const y of [b.height / 2 - 0.16, -b.height / 2 + 0.24])
        add(g, box(b.half.x * 2 + 0.024, 0.092, b.half.z * 2 + 0.024, materials.metal), 0, y, 0);
      if (id !== 'Chime post')
        add(g, cylinder(0.03, 0.175, 0.184, materials.brass, 4), 0, b.height / 2, 0).rotation.y = PI / 4;
    }
    surface ??= bake(g);
    g.userData.id = id;
    picks.push(g);
    parts.push({ id, g, surface, flame: b.fuel ? makeFlame(scene) : null });
  }
  for (const part of parts)
    if (part.flame) {
      const glow = new T.Sprite(
        new T.SpriteMaterial({
          map: texture,
          blending: T.AdditiveBlending,
          depthWrite: false,
          transparent: true,
        })
      );
      part.glow = add(scene, glow);
      glow.scale.set(2.15, 2.35, 1);
    }
  const chime = group(scene, ...model.chime.center.toArray());
  chime.userData.id = 'Chime';
  picks.push(chime);
  updates.push(makeChime(chime));
  const wet = new T.Color(0x779bb3),
    hot = new T.Color(0xfa6332);
  function draw(sim, debug, height) {
    for (const { id, g, surface, flame, glow } of parts) {
      const b = sim.byId.get(id);
      g.position.copy(b.center);
      g.quaternion.copy(b.rotation);
      surface.color
        .setHex(0xffffff)
        .lerp(wet, Math.min(0.94, b.wetness * 1.3))
        .lerp(hot, Math.min(0.5, b.heat * 0.4));
      surface.roughness = 0.86 - 0.62 * b.wetness;
      surface.emissive.setHex(0x0e3344).multiplyScalar(b.wetness * 0.68);
      if (!flame) continue;
      flame.visible = glow.visible = b.burning;
      if (!b.burning) continue;
      const pos = sim.flamePoint(b);
      if (b !== sim.camp && b !== sim.brazier) pos.y += b.height * 0.44;
      flame.position.copy(pos);
      const flow = sim.local(pos, b);
      const dir = flow.multiplyScalar(0.06).add(up).normalize();
      glow.position.copy(pos).addScaledVector(dir, 0.4);
      glow.material.opacity = 0.86 + 0.13 * sin(sim.time * 18);
      flame.quaternion.setFromUnitVectors(up, dir);
      flame.scale.setScalar(b === sim.camp ? 1.32 : 1);
      flame.children.forEach((tongue, i) => {
        tongue.scale.y = (i ? 0.68 : 1) * (0.95 + 0.22 * sin(sim.time * 14 + i * 1.3));
        tongue.rotation.z = 0.19 * sin(sim.time * 8 + i * 2.7);
      });
    }
    light.position.copy(sim.camp.center);
    light.position.y = 0.87;
    light.intensity = sim.camp.burning ? 4 + 0.5 * sin(sim.time * 17) : 0;
    shoreLight.intensity = sim.brazier.burning ? 5 + 0.7 * sin(sim.time * 14) : 0;
    for (const update of updates) update(sim);
    particles(sim);
    grass(sim);
    ribbons(sim);
    overlay(sim, debug, height);
  }
  return { scene, picks, draw, setLighting };
}
