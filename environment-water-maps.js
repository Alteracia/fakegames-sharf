import * as T from 'three';
import { Reflector } from 'three/addons/objects/Reflector.js';
import { SEA } from './environment-coast.js';

const { sin, cos, PI, floor, sqrt, min } = Math;
const tau = PI * 2;
const { clamp, smoothstep } = T.MathUtils;

function tile(size, paint) {
  const pixels = new Uint8Array(size * size * 4);
  for (let j = 0; j < size; j++) {
    for (let i = 0; i < size; i++) {
      const rgba = paint(i / size, j / size);
      for (let k = 0; k < 4; k++)
        pixels[4 * (j * size + i) + k] = Math.round(255 * clamp(rgba[k], 0, 1));
    }
  }
  const map = new T.DataTexture(pixels, size, size);
  map.wrapS = map.wrapT = T.RepeatWrapping;
  map.generateMipmaps = true;
  map.minFilter = T.LinearMipmapLinearFilter;
  map.magFilter = T.LinearFilter;
  map.needsUpdate = true;
  return map;
}

// Periodic cells with rounded corners. The inside of a bubble is clear, the
// gaps between bubbles hold foam. Separate the sparse beads from the web so
// the last wash can dissolve into dots instead of fading to a grey film.
function cells(count, seed) {
  const next = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const centres = Array.from({ length: count * count }, () =>
    [0.09 + next() * 0.82, 0.09 + next() * 0.82, next()]
  );
  return (u, v) => {
    const x = u * count, z = v * count;
    const i = floor(x), j = floor(z);
    let first = 8, second = 8, radius = 0;
    for (let b = j - 1; b <= j + 1; b++) {
      for (let a = i - 1; a <= i + 1; a++) {
        const c = centres[((b + count) % count) * count + (a + count) % count];
        const d = (a + c[0] - x) ** 2 + (b + c[1] - z) ** 2;
        if (d < first) {
          second = first;
          first = d;
          radius = c[2];
        } else second = min(second, d);
      }
    }
    const distance = sqrt(first);
    const edge = sqrt(second) - distance;
    const film = 1 - smoothstep(edge - 0.23 * distance, -0.15, 0.38);
    const bead = 1 - smoothstep(distance, 0.012, 0.025 + 0.18 * radius ** 4);
    return { film, bead, edge };
  };
}

export function foamTexture() {
  const pools = cells(8, 41), web = cells(21, 524), beads = cells(38, 19);
  return tile(512, (u, v) => {
    const a = u + 0.029 * sin(tau * (2 * v + u)) + 0.007 * cos(tau * (5 * v - 4 * u));
    const b = v + 0.032 * cos(tau * (2 * u - v)) + 0.009 * sin(tau * (4 * a + 3 * v));
    const large = pools(a, b), small = web(a, b);
    return [large.film, small.film, beads(u, v).bead, 1 - smoothstep(large.edge, 0, 0.17)];
  });
}

// Smooth, directional ripples. The larger ripples displace the finer layer
// across the wind, giving the glints a connected, brush-like silhouette.
export function rippleTexture() {
  return tile(256, (u, v) => {
    const x = u * tau, y = v * tau;
    const a = 4 * y + 1.24 * sin(2 * x - y) + 0.43 * sin(3 * x + 3 * y);
    const b = 7 * y + 2 * x + 1.12 * sin(3 * x + y) + sin(a);
    const c = 5 * x - 3 * y + 1.75 * sin(2 * y + x);
    const d = 13 * y - 4 * x + 1.4 * cos(b);
    return [0.5 + 0.21 * cos(c) + 0.1 * cos(b) - 0.07 * sin(d),
      0.5 + 0.2 * cos(a) + 0.16 * sin(b) + 0.09 * cos(d),
      0.5 + 0.22 * sin(a) + 0.16 * cos(c) + 0.09 * sin(b),
      0.5 + 0.28 * sin(d) + 0.21 * sin(c)];
  });
}

// Capture the already lit opaque scene before the water draw. A second,
// lower-resolution camera sees only the world above the mean waterline.
// Keep the water, its lip and all spray out of the reflection pass.
export function captureCoast(lake, waterGroup) {
  const mirror = new Reflector(new T.PlaneGeometry(1, 1), { multisample: 0 });
  mirror.rotation.x = -PI / 2;
  mirror.position.y = SEA;
  mirror.updateMatrixWorld();
  const target = mirror.getRenderTarget();
  const size = new T.Vector2();
  const bottom = { value: null };
  const uniforms = {
    bottom,
    screenSize: { value: size },
    reflectedScene: { value: target.texture },
    mirrorMatrix: mirror.material.uniforms.textureMatrix,
    mirrorStrength: { value: 0 },
  };
  Object.assign(lake.material.uniforms, uniforms);
  lake.onBeforeRender = (renderer, scene, camera) => {
    renderer.getDrawingBufferSize(size);
    const map = bottom.value;
    if (!map || map.image.width !== size.x || map.image.height !== size.y) {
      map?.dispose();
      bottom.value = new T.FramebufferTexture(size.x, size.y);
      bottom.value.minFilter = bottom.value.magFilter = T.LinearFilter;
      const scale = min(0.5, 720 / Math.max(size.x, size.y));
      target.setSize(Math.max(1, floor(size.x * scale)), Math.max(1, floor(size.y * scale)));
      if (!renderer.extensions.has('EXT_color_buffer_float')) target.texture.type = T.UnsignedByteType;
    }
    renderer.copyFramebufferToTexture(bottom.value);
    uniforms.mirrorStrength.value = smoothstep(camera.position.y - SEA, 0.02, 0.5);
    if (!uniforms.mirrorStrength.value) return;
    waterGroup.visible = false;
    try {
      mirror.onBeforeRender(renderer, scene, camera);
    } finally {
      waterGroup.visible = true;
    }
  };
}
