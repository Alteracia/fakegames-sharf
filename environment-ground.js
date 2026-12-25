import * as T from 'three';
import { randomStream } from './environment-model.js';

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
function patch(x, z) {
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

// Bake the large-scale coverage and tint once for the whole island. The
// height maps decide which individual blades and grains cross this band.
function groundField() {
  const size = 512, pixels = new Uint8Array(size * size * 4);
  for (let j = 0; j < size; j++) for (let i = 0; i < size; i++) {
    const x = ((i + 0.5) / size - 0.5) * 40, z = ((j + 0.5) / size - 0.5) * 40;
    const k = (j * size + i) * 4;
    pixels[k] = Math.round(255 * grassCover(x, z));
    pixels[k + 1] = 128 + 86 * patch(x * 0.46, z * 0.46) + 39 * patch(x * 1.42, z * 1.42);
    pixels[k + 2] = 128 + 73 * patch(z * 0.24, x * 0.24) + 51 * patch(x * 2.1, z * 2.1);
    pixels[k + 3] = 128 + 124 * patch(x * 5.6, z * 5.6);
  }
  const map = new T.DataTexture(pixels, size, size);
  map.minFilter = map.magFilter = T.LinearFilter;
  map.needsUpdate = true;
  return map;
}

const loader = new T.TextureLoader();
async function surface(name) {
  const maps = await Promise.all(['base.webp', 'normal.jpg', 'arh.webp'].map(file =>
    loader.loadAsync('/terrain/' + name + '-' + file)));
  maps[0].colorSpace = T.SRGBColorSpace;
  for (const map of maps) {
    map.wrapS = map.wrapT = T.RepeatWrapping;
    map.anisotropy = 4;
  }
  return maps;
}

const sampling = `
  uniform sampler2D groundField;
  uniform sampler2D turfColor, turfNormal, turfData, sandColor, sandNormal, sandData;
  struct Soil {
    vec3 base;
    vec2 slope;
    vec3 arh; // ambient occlusion, roughness, height
  };

  vec3 cellRandom(vec2 cellId) {
    vec3 h = fract(vec3(cellId.xyx) * vec3(.1031,.1030,.0973));
    h += dot(h,h.yzx + 33.33);
    return fract((h.xxy + h.yzz) * h.zyx);
  }

  // Three overlapping samples live at the vertices of a triangular grid.
  // A vertex keeps the same transform in every adjacent triangle. Use the
  // continuous world gradients for mip selection across cell boundaries.
  Soil materialAt(sampler2D baseMap, sampler2D normalTex, sampler2D dataMap,
                  vec2 p, vec2 dx, vec2 dy, float heightGain) {
    vec2 skew = vec2(p.x - .57735027*p.y, 1.15470054*p.y);
    vec2 id = floor(skew), f = fract(skew);
    float stepDir = 1.;
    if (f.x + f.y > 1.) {
      id += 1.;
      f = 1. - f;
      stepDir = -1.;
    }
    vec3 bary = vec3(1.-f.x-f.y, f);
    Soil result = Soil(vec3(0.), vec2(0.), vec3(0.));
    float total = 0.;
    for (int i=0; i<3; i++) {
      vec2 cellId = id + stepDir * (i==0 ? vec2(0.) : (i==1 ? vec2(1.,0.) : vec2(0.,1.)));
      vec3 seed = cellRandom(cellId + vec2(3.13,8.66));
      vec2 axis = normalize(seed.xy - .5 + vec2(.0001));
      mat2 turn = mat2(axis, vec2(-axis.y,axis.x));
      mat2 uvFrame = turn * (.87 + .26*seed.z);
      vec2 uv = uvFrame * p + seed.yz;
      vec2 du = uvFrame * dx, dv = uvFrame * dy;
      vec3 data = textureGrad(dataMap, uv, du, dv).rgb;
      float w = bary[i]*bary[i] * clamp(1. + (data.b - .30)*heightGain, .35, 2.);
      result.base += w * textureGrad(baseMap,uv,du,dv).rgb;
      // Rotate the OpenGL normal back to the common ground frame.
      result.slope += w * ((textureGrad(normalTex,uv,du,dv).rg*2.-1.) * turn);
      result.arh += w * data;
      total += w;
    }
    return Soil(result.base/total, result.slope/total, result.arh/total);
  }
`;

const surfaceFragment = `
  vec4 field = texture2D(groundField, bankPos.xz / 40. + .5);
  float cover = field.r * smoothstep(sea+.52, sea+1.12, bankPos.y);
  vec2 groundUV = vec2(bankPos.x,-bankPos.z);
  vec2 groundDx = dFdx(groundUV), groundDy = dFdy(groundUV);
  Soil grassSoil = Soil(vec3(0.),vec2(0.),vec3(1.,.8,.37));
  Soil sandSoil = Soil(vec3(0.),vec2(0.),vec3(1.,.8,.22));
  if (cover > .001)
    grassSoil = materialAt(turfColor,turfNormal,turfData,groundUV/2.26,groundDx/2.26,groundDy/2.26,4.);
  if (cover < .999)
    sandSoil = materialAt(sandColor,sandNormal,sandData,groundUV/1.82+13.,groundDx/1.82,groundDy/1.82,7.);

  // The scans have different height ranges. Centre each around its soil
  // level before allowing a raised pebble or a tuft to win the same pixel.
  float reliefGrass = (grassSoil.arh.b-.37)*1.95;
  float reliefSand = (sandSoil.arh.b-.22)*4.3;
  float edge = 4.*cover*(1.-cover);
  float balance = cover-.5 + edge*(reliefGrass-reliefSand + .19*(field.a-.5));
  float turf = smoothstep(-.075,.075,balance);
  vec3 grassTint = mix(vec3(.30,.57,.29),vec3(.76,.87,.49),field.g);
  if(season>.5) grassTint *= vec3(1.46,.79,.64);
  vec3 grassAlbedo = grassSoil.base * grassTint;
  vec3 sandAlbedo = sandSoil.base * vec3(1.10,1.18,1.30);
  diffuseColor.rgb = mix(sandAlbedo,grassAlbedo,turf) * (.78+.43*field.b);
  vec2 groundSlope = mix(sandSoil.slope*.92,grassSoil.slope*.85,turf);
  vec3 soilData = mix(sandSoil.arh,grassSoil.arh,turf);
  float soilAO = soilData.r * (.77 + .23*smoothstep(.0,.16,abs(balance)));
  roughnessFactor = clamp(soilData.g + turf*.095 + .08*(field.g-.5),.44,1.);
  if(season>1.5) {
    float snow = smoothstep(.29,.64,field.g*.55+field.a*.25+.28*turf-.46*mix(reliefSand,reliefGrass,turf));
    snow *= smoothstep(sea+.25,sea+.95,bankPos.y);
    diffuseColor.rgb = mix(diffuseColor.rgb,vec3(.73,.79,.84)*(.87+.22*field.b),snow);
    groundSlope *= 1.-.72*snow;
    roughnessFactor = mix(roughnessFactor,.88,snow);
    soilAO = mix(soilAO,1.,snow*.7);
  }
`;

export async function groundShader() {
  const materials = Promise.all([surface('leafy_grass'), surface('gravelly_sand')]);
  const field = groundField();
  const [[turfColor, turfNormal, turfData], [sandColor, sandNormal, sandData]] = await materials;
  return shader => {
    const maps = { groundField: field, turfColor, turfNormal, turfData, sandColor, sandNormal, sandData };
    for (const [key, value] of Object.entries(maps)) shader.uniforms[key] = { value };
    // Install before the tide pass so the shore can still wet the surface.
    shader.fragmentShader = sampling + shader.fragmentShader
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\n' + surfaceFragment)
      .replace('#include <normal_fragment_maps>', `
        #include <normal_fragment_maps>
        vec3 east = viewMatrix[0].xyz;
        vec3 tangentSoil = normalize(east - normal * dot(east,normal));
        normal = normalize(normal + groundSlope.x*tangentSoil + groundSlope.y*cross(normal,tangentSoil));
      `)
      .replace('#include <aomap_fragment>', `
        #include <aomap_fragment>
        reflectedLight.indirectDiffuse *= soilAO;
        reflectedLight.indirectSpecular *= soilAO;
      `);
  };
}
