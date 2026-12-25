import * as T from 'three';
export function randomStream(seed) {
  return (a = 0, b = 1) => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return a + ((b - a) * seed) / 4294967296;
  };
}

const { sin, cos, hypot, floor } = Math;
const { smoothstep, clamp, lerp } = T.MathUtils;

// Shared with grass placement. Preserve the four routes through the demo.
export function path(x, z) {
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

const random = randomStream(4745);
const noise = Float32Array.from({ length: 256 * 256 }, () => random(-1, 1));
export function patch(x, z) {
  const i = floor(x), j = floor(z);
  const a = smoothstep(x - i, 0, 1), b = smoothstep(z - j, 0, 1);
  const row = y => lerp(noise[(i & 255) + (y & 255) * 256], noise[((i + 1) & 255) + (y & 255) * 256], a);
  return lerp(row(j), row(j + 1), b);
}

export function grassCover(x, z) {
  const edge = 0.14 * patch(x * 2.4, z * 2.4) + 0.085 * patch(z * 7.1, x * 7.1);
  const cover = clamp((path(x, z) + edge - 0.055) / 0.93, 0, 1);
  return lerp(cover, 1, smoothstep(hypot(x, z), 10, 14));
}
