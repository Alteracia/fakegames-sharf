// The simulation runs in world space, so the neck can move ahead of the loose cloth.
export function createScarf(THREE, scene, boy) {
  const rows = 25;
  const cols = 4;
  const width = 0.188;
  const length = 1.21;
  const spacing = length / (rows - 1);
  const count = rows * cols;
  const p = new Float64Array(count * 3);
  const prev = new Float64Array(p.length);
  const inverseMass = new Float64Array(count);
  const neck = new THREE.Vector3();
  const frame = new THREE.Quaternion();
  const side = new THREE.Vector3();
  const up = new THREE.Vector3();
  const back = new THREE.Vector3();
  const wind = new THREE.Vector3();
  const chest = new THREE.Vector3();
  const hip = new THREE.Vector3();
  const head = new THREE.Vector3();
  let initialized = false;

  // The folds spread from a gathered knot into the full width of the scarf.
  const breadth = r => width * (0.50 + 0.50 * Math.min(1, r / 3));
  const across = (r, c) => (c / (cols - 1) - 0.5) * breadth(r);
  const bar = [];
  function link(r, c, rr, cc, stiffness) {
    const a = r * cols + c, b = rr * cols + cc;
    const rest = Math.hypot((rr - r) * spacing, across(r, c) - across(rr, cc));
    bar.push([3 * a, 3 * b, rest, stiffness, inverseMass[a], inverseMass[b]]);
  }
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) inverseMass[r * cols + c] = r === 0 ? 0 : 1;
  }
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      if (c + 1 < cols) link(r,c,r,c+1,0.98);
      if (r + 1 < rows) link(r,c,r+1,c,0.99);
      if (r + 1 < rows && c + 1 < cols) {
        link(r,c,r+1,c+1,0.79);
        link(r,c+1,r+1,c,0.79);
      }
      if (r + 2 < rows) link(r,c,r+2,c,0.19);
      if (c + 2 < cols) link(r,c,r,c+2,0.27);
    }
  }

  const indices = [];
  const colors = [];
  const fringeCount = 8;
  const positions = new Float32Array((count + fringeCount * 4) * 3);
  const color = new THREE.Color();
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const a = r * cols + c;
      if (r + 1 < rows && c + 1 < cols) {
        indices.push(a, a+cols, a+1, a+1, a+cols, a+cols+1);
      }
      const stripe = r === rows - 3 || r === rows - 5;
      color.set(stripe ? 0xe16a4e : 0xb63a31);
      color.multiplyScalar(c === 0 || c === cols - 1 ? 0.86 : 1);
      colors.push(color.r, color.g, color.b);
    }
  }
  color.set(0xa32e2b);
  for (let f = 0; f < fringeCount; f++) {
    const a = count + f * 4;
    indices.push(a, a+2, a+1, a+1, a+2, a+3);
    for (let j = 0; j < 4; j++) colors.push(color.r, color.g, color.b);
  }
  const geometry = new THREE.BufferGeometry();
  const attribute = new THREE.BufferAttribute(positions, 3).setUsage(THREE.DynamicDrawUsage);
  geometry.setAttribute('position', attribute);
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geometry.setIndex(indices);
  const cloth = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({
    side: THREE.DoubleSide, vertexColors: true, roughness: 1
  }));
  cloth.name = 'Scarf';
  cloth.castShadow = true;
  cloth.frustumCulled = false;
  scene.add(cloth);

  function pinAndSeed() {
    for (let r = 0; r < (initialized ? 1 : rows); r++) {
      const s = spacing * r;
      for (let c = 0; c < cols; c++) {
        const i = (r * cols + c) * 3;
        const w = across(r, c);
        // A little roll at the knot keeps the hem from degenerating edge-on.
        const out = 0.18 * (1 - Math.exp(-7 * s));
        p[i] = neck.x + side.x * w * 0.84 + back.x * out;
        p[i+1] = neck.y + side.y * w * 0.84 + w * 0.53 - s * 0.95;
        p[i+2] = neck.z + side.z * w * 0.84 + back.z * out;
        prev[i] = p[i]; prev[i+1] = p[i+1]; prev[i+2] = p[i+2];
      }
    }
    initialized = true;
  }

  function excludeBody(i, center, rx, ry, rz) {
    const x = p[i] - center.x, y = p[i+1] - center.y, z = p[i+2] - center.z;
    const lateral = x*side.x + y*side.y + z*side.z;
    const height = x*up.x + y*up.y + z*up.z;
    const depth = x*back.x + y*back.y + z*back.z;
    const d2 = (lateral/rx)**2 + (height/ry)**2 + (depth/rz)**2;
    if (d2 >= 1) return;
    const gain = 1 / Math.sqrt(Math.max(0.00001, d2)) - 1;
    p[i] += x * gain; p[i+1] += y * gain; p[i+2] += z * gain;
  }

  function solve() {
    for (let pass = 0; pass < 7; pass++) {
      // Alternating the sweep order propagates both pin motion and tip tension.
      for (let n = 0; n < bar.length; n++) {
        const [i,j,rest,k,wi,wj] = bar[pass % 2 ? bar.length - 1 - n : n];
        if (!(wi + wj)) continue;
        const x = p[j]-p[i], y = p[j+1]-p[i+1], z = p[j+2]-p[i+2];
        const dist = Math.max(0.000001, Math.hypot(x,y,z));
        const corr = k * (1 - rest/dist) / (wi+wj);
        const a = corr*wi, b = corr*wj;
        p[i] += a*x; p[i+1] += a*y; p[i+2] += a*z;
        p[j] -= b*x; p[j+1] -= b*y; p[j+2] -= b*z;
      }
      for (let i=cols*3; i<p.length; i+=3) {
        excludeBody(i, chest, 0.225, 0.32, 0.157);
        excludeBody(i, hip, 0.17, 0.26, 0.15);
        excludeBody(i, head, 0.231, 0.253, 0.216);
        p[i+1] = Math.max(0.015, p[i+1]);
      }
    }
  }
  function writeGeometry() {
    positions.set(p);
    for (let f = 0; f < fringeCount; f++) {
      for (let j = 0; j < 4; j++) {
        const u = (f + (j % 2 ? 0.74 : 0.18)) / fringeCount * (cols - 1);
        const c = Math.floor(u), frac = u - c;
        const offset = ((rows - 1) * cols + c) * 3;
        for (let axis = 0; axis < 3; axis++) {
          const i = offset + axis;
          const tip = p[i] + (p[i+3] - p[i]) * frac;
          const k = i - cols * 3;
          const base = p[k] + (p[k+3] - p[k]) * frac;
          positions[(count + f*4 + j)*3 + axis] =
            tip + (j >= 2 ? (tip-base) * (0.60 + (f % 3) * 0.13) : 0);
        }
      }
    }
    attribute.needsUpdate = true;
    geometry.computeVertexNormals();
  }
  return {
    update(dt, state) {
      if (!(dt > 0)) return;
      boy.scarfAnchor.getWorldPosition(neck);
      boy.spine.getWorldQuaternion(frame);
      side.set(1,0,0).applyQuaternion(frame);
      up.set(0,1,0).applyQuaternion(frame);
      back.set(0,0,-1).applyQuaternion(frame);
      pinAndSeed();
      boy.hips.localToWorld(hip.set(0,-.055,0));
      boy.spine.localToWorld(chest.set(0,.19,0));
      boy.head.localToWorld(head.set(0,.17,0));
      const strength = state.windStrength;
      wind.copy(state.wind).multiplyScalar(16 * strength).sub(state.velocity);
      const speed = wind.length();
      const sideX = speed > 0.01 ? -wind.z / speed : side.x;
      const sideZ = speed > 0.01 ? wind.x / speed : side.z;
      const drag = 1.8 + speed * 0.21;
      const damping = Math.exp(-(drag + 0.65) * dt);
      for (let r = 1; r < rows; r++) {
        const s = r / (rows - 1);
        const phase = state.time * (5.8 + 0.26 * speed) - s * 7.3;
        const billow = Math.sin(phase) + 0.38 * Math.sin(phase*1.73 - s);
        const sway = speed * (0.27 + s * 0.49) * billow;
        for (let c = 0; c < cols; c++) {
          const i = (r * cols + c) * 3;
          const lift = speed * (0.23 + s * 0.4) * Math.sin(phase + 1 + c * 0.43);
          const accel = dt * dt;
          const x = p[i], y = p[i+1], z = p[i+2];
          p[i] += (x-prev[i])*damping + (wind.x*drag + sideX*sway)*accel;
          p[i+1] += (y-prev[i+1])*damping + (-9.81 + lift)*accel;
          p[i+2] += (z-prev[i+2])*damping + (wind.z*drag + sideZ*sway)*accel;
          prev[i]=x; prev[i+1]=y; prev[i+2]=z;
        }
      }
      solve();
      writeGeometry();
    }
  };
}
