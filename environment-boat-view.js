import * as T from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { STERN, BOW, MAST, HEAD, hullPoint, section } from './environment-boat.js';
import { randomStream } from './environment-field.js';

const v = (x, y, z) => new T.Vector3(x, y, z);
const { PI, sin, cos } = Math;
const span = BOW - STERN;
const boomLength = 2.19, tack = 0.96;

function texture(width, height, paint) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  paint(canvas.getContext('2d'), randomStream(683));
  const map = new T.CanvasTexture(canvas);
  map.colorSpace = T.SRGBColorSpace;
  map.anisotropy = 4;
  return map;
}

function timber() {
  return texture(1024, 128, (ctx, rng) => {
    ctx.fillStyle = '#f6e5ce';
    ctx.fillRect(0, 0, 1024, 128);
    for (let i = 0; i < 950; i++) {
      const x = rng(-600, 1024), y = rng(0, 128);
      ctx.strokeStyle = i % 4 ? 'rgba(86,45,24,.13)' : 'rgba(255,251,198,.34)';
      ctx.lineWidth = rng(0.35, 2.1);
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.bezierCurveTo(x + 95, y + rng(-7, 7), x + 215, y + rng(-10, 10), x + rng(240, 835), y);
      ctx.stroke();
    }
  });
}

function canvasSail() {
  return texture(768, 1024, (ctx, rng) => {
    ctx.fillStyle = '#fff1cf';
    ctx.fillRect(0, 0, 768, 1024);
    // Faded ochre-red bands and stitched horizontal panels.
    ctx.fillStyle = '#ac4129';
    ctx.fillRect(0, 208, 768, 53);
    ctx.fillRect(0, 274, 768, 11);
    for (let y = 0; y < 1024; y += 128) {
      ctx.fillStyle = 'rgba(95,58,27,.12)';
      ctx.fillRect(0, y, 768, 6);
      ctx.fillStyle = 'rgba(63,35,18,.24)';
      for (let x = 0; x < 768; x += 6) ctx.fillRect(x, y + 1, 3, 1);
    }
    ctx.fillStyle = 'rgba(145,84,38,.22)';
    ctx.fillRect(0, 0, 10, 1024);
    ctx.fillRect(0, 1010, 768, 14);
    ctx.beginPath();
    ctx.moveTo(0, 880); ctx.lineTo(120, 1024); ctx.lineTo(0, 1024); ctx.fill();
    ctx.beginPath();
    ctx.moveTo(623, 1024); ctx.lineTo(768, 858); ctx.lineTo(768, 1024); ctx.fill();
    for (let i = 0; i < 40000; i++) {
      ctx.fillStyle = i % 2 ? 'rgba(105,65,21,.07)' : 'rgba(255,255,255,.19)';
      ctx.fillRect(rng(0, 768), rng(0, 1024), rng(1, 8), 1);
    }
  });
}

// Parametric strips keep the planks, rails and sail on shared station lines.
function grid(cols, rows, point) {
  const pos = [], uv = [], indices = [];
  for (let j = 0; j <= rows; j++) for (let i = 0; i <= cols; i++) {
    const u = i / cols, t = j / rows;
    const k = pos.length / 3;
    pos.push(...point(u, t).toArray());
    uv.push(u, t);
    if (i && j) indices.push(k - cols - 2, k - cols - 1, k, k - cols - 2, k, k - 1);
  }
  const geo = new T.BufferGeometry();
  geo.setAttribute('position', new T.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new T.Float32BufferAttribute(uv, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

function mesh(parent, geometry, material) {
  const obj = new T.Mesh(geometry, material);
  obj.castShadow = obj.receiveShadow = true;
  parent.add(obj);
  return obj;
}

function buildBoat(scene) {
  const boat = new T.Group(), rig = new T.Group();
  scene.add(boat);
  boat.add(rig);
  rig.position.set(0, 0, MAST);
  const wood = timber();
  const batches = new Map();
  function add(geo, color, grain = false) {
    const key = grain ? 'wood' : 'solid';
    if (!batches.has(key)) batches.set(key, []);
    const tint = new T.Color(color);
    const colors = new Float32Array(geo.attributes.position.count * 3);
    for (let i = 0; i < colors.length; i += 3) tint.toArray(colors, i);
    geo.setAttribute('color', new T.BufferAttribute(colors, 3));
    batches.get(key).push(geo);
  }
  const cedar = 0xc9864b, oak = 0x91512b, tar = 0x482b1d, line = 0xd5b98b;
  function box(x, y, z, w, h, d, color) {
    add(new T.BoxGeometry(w, h, d).translate(x, y, z), color, true);
  }
  function rod(a, b, radius, color, end = radius) {
    const mid = a.clone().lerp(b, 0.5);
    const q = new T.Quaternion().setFromUnitVectors(v(0, 1, 0), b.clone().sub(a).normalize());
    add(new T.CylinderGeometry(end, radius, a.distanceTo(b), 10)
      .applyQuaternion(q).translate(mid.x, mid.y, mid.z), color);
  }
  const station = u => STERN + span * u;
  const bands = [0, 0.09, 0.22, 0.36, 0.51, 0.66, 0.81, 0.86, 0.98, 1];
  const colors = [tar, 0x623720, 0x84472c, 0xab6738, cedar, 0xaf5c30, 0xffe6ae, 0x236061, tar];
  for (const sign of [-1, 1]) {
    const plank = (u, t, offset = 0) => {
      const p = hullPoint(station(u), t, sign);
      p.x += offset * sign * Math.min(1, (1 - u) * 18);
      return p;
    };
    for (let i = 0; i < colors.length; i++) {
      const a = bands[i], b = bands[i + 1];
      add(grid(32, 4, (u, t) => plank(u, a + (b - a) * t, 0.015 * (1 - t))), colors[i], i < 6);
      add(grid(32, 1, (u, t) => plank(u, a, t * 0.015)), tar);
      add(grid(32, 4, (u, t) => plank(u, a + (b - a) * t, -0.037)), i % 2 ? 0xb37643 : cedar, true);
    }
    add(grid(32, 1, (u, t) => plank(u, 1, t * 0.097 - 0.072)), 0xe7ae65, true);
    for (const x of [-0.072, 0.025]) {
      add(grid(32, 1, (u, t) => plank(u, 0.938 + 0.062 * t, x)), oak, true);
    }
    for (let z = -1.51; z < 1.69; z += 0.37) {
      const u = (z - STERN) / span;
      for (const t of [0.26, 0.55, 0.89]) {
        const p = plank(u, t, 0.016);
        add(new T.SphereGeometry(0.011, 6, 4).translate(p.x, p.y, p.z), 0x66442a);
      }
      // Bent frames visible inside the open hull.
      const path = new T.CatmullRomCurve3([0.03, 0.14, 0.36, 0.66, 0.97].map(t => plank(u, t, -0.052)));
      add(new T.TubeGeometry(path, 10, 0.034, 6, false), oak);
    }
    const p = plank((0.85 - STERN) / span, 1);
    rod(p, v(0, 3.42, MAST), 0.009, tar);
    rod(p, p.clone().lerp(v(0, 3.42, MAST), 0.072), 0.019, line);
  }
  add(grid(32, 1, (u, t) => hullPoint(station(u), 0, 2 * t - 1)), tar);
  add(grid(10, 16, (u, t) => hullPoint(STERN, t, 2 * u - 1)), oak, true);
  box(0, section(STERN).rim, STERN, 1.04, 0.045, 0.09, cedar);
  rod(v(0, -0.1, BOW), v(0, 0.69, BOW + 0.025), 0.044, cedar);
  for (let k = -3; k <= 3; k++) {
    box(k * 0.133, -0.113, -0.16, 0.125, 0.045, 2.86 - 0.124 * k * k, k % 2 ? oak : cedar);
  }
  for (const z of [-0.92, 0.34]) {
    // Fit the narrowest end of each bench below the flared gunwale.
    const w = 2 * Math.min(...[-1, 1].map(s => hullPoint(z + s * 0.17, 0.61, 1).x)) - 0.06;
    box(0, 0.245, z, w, 0.071, 0.338, 0xe4ac6c);
    box(0, 0.196, z, w * 0.94, 0.06, 0.202, oak);
    for (const s of [-1, 1]) {
      box(s * w * 0.31, 0.043, z, 0.071, 0.35, 0.19, oak);
      for (const dz of [-0.11, 0.11])
        rod(v(s * w * 0.39, 0.27, z + dz), v(s * w * 0.39, 0.283, z + dz), 0.015, tar);
    }
  }
  // Foredeck, stem line, tiller and rudder.
  add(grid(8, 8, (u, t) => hullPoint(1.33 + 0.61 * t, 0.963, 2 * u - 1)), cedar, true);
  box(0, -0.08, -1.91, 0.077, 0.95, 0.21, oak);
  for (const y of [0.06, 0.3]) box(0, y, -1.82, 0.105, 0.05, 0.21, 0x3e403a);
  rod(v(0, 0.38, -1.96), v(0.12, 0.51, -0.86), 0.046, cedar, 0.028);
  rod(v(0, 0.62, BOW), v(0, 3.87, MAST), 0.009, line);
  rod(v(0, -0.13, MAST), v(0, HEAD, MAST), 0.068, 0xb76c37, 0.034);
  for (const y of [0.36, 0.82, 3.86, 4.07]) {
    for (let i = 0; i < 4; i++) {
      const h = y + i * 0.014;
      rod(v(0, h, MAST), v(0, h + 0.011, MAST), y < 1 ? 0.072 : 0.044, line);
    }
  }
  for (let i = 0; i < 5; i++)
    add(new T.TorusGeometry(0.105 + 0.012 * i, 0.012, 6, 26).rotateX(PI / 2)
      .translate(-0.3, 0.296 + i * 0.007, 0.34), line);
  for (const [key, pieces] of batches) {
    mesh(boat, mergeGeometries(pieces), new T.MeshStandardMaterial({
      map: key === 'wood' ? wood : null, vertexColors: true, roughness: 0.78, side: T.DoubleSide,
    }));
  }

  mesh(rig, new T.CylinderGeometry(0.03, 0.04, boomLength + 0.14, 10)
    .rotateX(PI / 2).translate(0, tack - 0.045, -boomLength / 2),
    new T.MeshStandardMaterial({ color: oak }));
  const twine = new T.MeshStandardMaterial({ color: line });
  for (const t of [0.02, 0.24, 0.46, 0.68, 0.9, 0.995]) {
    mesh(rig, new T.TorusGeometry(0.073, 0.009, 5, 16).rotateX(PI / 2)
      .translate(0, tack + (HEAD - 0.21 - tack) * t, -0.012), twine);
  }
  for (const t of [0.05, 0.94, 0.99]) {
    mesh(rig, new T.TorusGeometry(0.056, 0.009, 5, 16).scale(0.7, 1.65, 1)
      .translate(0, tack, -boomLength * t), twine);
  }
  const rows = 32, cols = 24;
  const cloth = grid(cols, rows, () => v());
  const attr = cloth.attributes.position.setUsage(T.DynamicDrawUsage);
  // Texture U follows distance from the mast so seams stay parallel.
  for (let i = 0; i < attr.count; i++) {
    const uv = cloth.attributes.uv;
    uv.setX(i, uv.getX(i) * (1 - 0.965 * uv.getY(i)));
  }
  const sail = mesh(rig, cloth, new T.MeshStandardMaterial({
    map: canvasSail(), side: T.DoubleSide, roughness: 0.93, emissive: 0x382919,
  }));
  sail.frustumCulled = false;
  const sheet = mesh(boat, new T.CylinderGeometry(0.009, 0.009, 1, 6), twine);
  const anchor = v(0, 0.48, STERN), tip = v(), direction = v(), vertical = v(0, 1, 0);
  return (b, time) => {
    boat.visible = !!b;
    if (!b) return;
    boat.position.copy(b.center);
    boat.quaternion.copy(b.rotation);
    rig.rotation.y = -b.trim;
    tip.set(0, tack - 0.045, -boomLength + 0.12).applyQuaternion(rig.quaternion).add(rig.position);
    sheet.position.lerpVectors(tip, anchor, 0.5);
    sheet.scale.y = direction.subVectors(tip, anchor).length();
    sheet.quaternion.setFromUnitVectors(vertical, direction.normalize());
    const pressure = Math.tanh(4 * b.trim) * b.fill;
    for (let j = 0; j <= rows; j++) for (let i = 0; i <= cols; i++) {
      const u = i / cols, t = j / rows, width = 1 - t * 0.965;
      const belly = sin(PI * u) * width * (0.06 + 0.37 * sin(PI * t * 0.9));
      const flutter = sin(24 * t + time * 8 - 3 * u) * (0.009 + 0.05 * (1 - b.fill)) * u * width * sin(PI * t);
      const fold = 0.012 * sin(t * 16 * PI) * sin(PI * u);
      attr.setXYZ(j * (cols + 1) + i, pressure * (belly + fold) + flutter,
        tack + t * (HEAD - 0.21 - tack) + u * width * 0.042, -0.053 - boomLength * width * u);
    }
    attr.needsUpdate = true;
    cloth.computeVertexNormals();
  };
}

export function boatView(scene) {
  let draw;
  return sim => {
    if (sim.boat && !draw) draw = buildBoat(scene);
    draw?.(sim.boat, sim.time);
  };
}
