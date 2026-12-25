import * as T from 'three';
import { randomStream } from './environment-field.js';

// Each plume occupies a strip rooted on the moving fuel. Bend its centreline
// in world space, then widen it perpendicular to the projected flow. Multiple
// strips at different depths wrap the wood even when viewed from above.
const rise = `
  attribute vec4 rootScale, driftSeed;
  uniform float seconds;
  varying vec2 st;
  varying float seed;
  void main() {
    seed = driftSeed.w;
    float t = seconds * (1. + .11*sin(seed)) + seed;
    float h = uv.y;
    float size = rootScale.w;
    vec3 stream = driftSeed.xyz;
    float bend = length(stream.xz);
    float wave = .06*sin(t*9. - 6.*h) + .04*sin(t*15.3 - 10.*h);
    float height = (1. + wave) * size;
    float width = size * .72;
    #ifdef HAZE
      height *= 1.65;
      width *= 1.32;
    #endif
    vec3 path = vec3(stream.x, 1. - .42*bend + stream.y, stream.z);
    vec3 axis = mat3(viewMatrix)*path;
    vec2 side = normalize(vec2(axis.y, -axis.x) + vec2(.001,0.));
    vec4 center = viewMatrix * vec4(rootScale.xyz,1.);
    float lift = h - .13;
    center.xyz += height*lift * (axis + mat3(viewMatrix)*vec3(stream.x,0.,stream.z)*(.48*h-.28));
    center.xy += side * width * (position.x + h*wave);
    // Keep a small cap visible when looking straight down the plume.
    center.xy += vec2(-side.y,side.x) * (.42*size*lift * (1.-smoothstep(0.,.5,length(axis.xy))));
    st = vec2(uv.x*2.-1.,h);
    gl_Position = projectionMatrix * center;
  }
`;

const turbulence = `
  uniform sampler2D randomField;
  uniform float seconds;
  varying vec2 st;
  varying float seed;
  float noiseAt(vec2 p) {
    vec2 f = fract(p);
    return texture2D(randomField,(floor(p)+f*f*(3.-2.*f)+.5)/128.).r;
  }
  float eddy(vec2 p) {
    return .57*noiseAt(p) + .28*noiseAt(2.17*p+7.) + .15*noiseAt(4.53*p-17.);
  }
`;

const flame = turbulence + `
  void main() {
    float h = st.y;
    float t = seconds * (1. + .09*cos(seed));
    vec2 q = vec2(st.x*1.65+seed, h*3.1-t*3.8);
    float twist = eddy(q*.76 + vec2(t*.57,seed));
    float x = st.x + (twist-.5)*(.39+1.12*h);
    float roll = eddy(vec2(3.9*x + seed, 3.*h - t*5.2) + 1.2*twist);
    float lace = eddy(vec2(7.5*x - seed, h*4.9-t*7.7) + roll*2.7);
    float envelope = 1.-smoothstep(.65,1.,abs(st.x));
    float root = smoothstep(.0,.11,h);
    float field = .76 - h - abs(x)*(.94-.24*h) + .82*(roll-.5) + .38*(lace-.5);
    field += .13*sin(3.7*x+twist*8.) - .26*(1.-root);
    float foot = h - .14*abs(x) - .095*(lace-.5);
    float edge = smoothstep(-.102,.08,field) * smoothstep(.008,.225,foot);
    float body = smoothstep(.01,.46,field);
    float tip = 1.-smoothstep(.77,1.,h);
    float alpha = edge * envelope * tip;
    vec3 tint = mix(vec3(1.,.165,.008),vec3(1.,.60,.045),smoothstep(-.065,.16,field));
    tint = mix(tint,vec3(1.,.955,.55),body);
    tint = mix(tint,vec3(1.,1.,.89),smoothstep(.43,.69,field));
    float halo = exp(-3.2*st.x*st.x - 6.8*(h-.29)*(h-.29)) * (.19+.14*roll);
    halo *= envelope*tip*smoothstep(0.,.20,foot);
    gl_FragColor = vec4(tint*alpha + vec3(1.,.31,.025)*halo,alpha);
  }
`;

// Refract a copy of the main view only in the hot air. Normal depth testing
// keeps nearer solid objects sharp. Never capture the water reflection pass.
const haze = turbulence + `
  uniform sampler2D background;
  uniform vec2 pixels;
  uniform float enabled;
  void main() {
    if (enabled < .5) discard;
    vec2 p = vec2(st.x*2.7 + seed,st.y*6.-seconds*4.);
    vec2 offset = vec2(eddy(p), eddy(p+17.)) - .5;
    float mask = (1.-smoothstep(.12,1.,abs(st.x))) *
                 smoothstep(.13,.41,st.y)*(1.-smoothstep(.43,1.,st.y));
    vec2 uv = gl_FragCoord.xy / pixels;
    vec3 behind = texture2D(background, uv + offset * vec2(.009,.005)*mask).rgb;
    gl_FragColor = vec4(behind, mask*.85);
  }
`;

const sparkVertex = `
  attribute vec4 rootScale, driftSeed;
  varying vec2 st;
  varying float heat;
  void main() {
    heat = driftSeed.w;
    vec4 center = viewMatrix * vec4(rootScale.xyz,1.);
    vec2 motion = (mat3(viewMatrix)*driftSeed.xyz).xy;
    vec2 dir = normalize(motion+vec2(.0001));
    float width = max(rootScale.w, -.0035*center.z);
    center.xy += dir*position.y*(width + min(.19,length(motion)*.014))
               + vec2(dir.y,-dir.x)*position.x*width;
    gl_Position = projectionMatrix * center;
    st = uv*2.-1.;
  }
`;
const spark = `
  varying vec2 st;
  varying float heat;
  void main() {
    float glow = max(0.,1.-dot(st,st));
    vec3 color = mix(vec3(1.,.125,.008),vec3(1.,.94,.39),heat*glow);
    gl_FragColor = vec4(color, glow*min(1.,heat*2.7));
  }
`;

function batch(scene, capacity, vertexShader, fragmentShader, uniforms, order) {
  const geo = new T.InstancedBufferGeometry();
  const strip = new T.PlaneGeometry(1, 1, 1, vertexShader === rise ? 7 : 1);
  geo.setIndex(strip.index);
  geo.setAttribute('position', strip.attributes.position);
  geo.setAttribute('uv', strip.attributes.uv);
  const buffer = () => new T.InstancedBufferAttribute(new Float32Array(4*capacity),4)
    .setUsage(T.DynamicDrawUsage);
  const roots = buffer(), drift = buffer();
  geo.setAttribute('rootScale', roots);
  geo.setAttribute('driftSeed', drift);
  const material = new T.ShaderMaterial({
    uniforms, vertexShader, fragmentShader, transparent: true, depthWrite: false,
    side: T.DoubleSide, forceSinglePass: true, toneMapped: false,
    premultipliedAlpha: fragmentShader === flame,
    blending: fragmentShader === spark ? T.AdditiveBlending : T.NormalBlending,
  });
  const mesh = new T.Mesh(geo,material);
  mesh.frustumCulled = false;
  mesh.renderOrder = order;
  scene.add(mesh);
  let count = 0;
  return {
    mesh,
    push(p, size, velocity, seed) {
      if (count === capacity) return;
      roots.setXYZW(count,p.x,p.y,p.z,size);
      drift.setXYZW(count,velocity.x,velocity.y,velocity.z,seed);
      count++;
    },
    finish() {
      mesh.visible = count > 0;
      geo.instanceCount = count;
      for (const attr of [roots,drift]) {
        attr.clearUpdateRanges();
        attr.addUpdateRange(0,count*4);
        attr.needsUpdate = true;
      }
      count = 0;
    },
  };
}

export function fireEffects(scene) {
  const rng = randomStream(832);
  const noise = new T.DataTexture(Uint8Array.from({ length: 128*128 }, () => rng(0,256)),128,128,T.RedFormat);
  noise.magFilter = noise.minFilter = T.LinearFilter;
  noise.wrapS = noise.wrapT = T.RepeatWrapping;
  noise.needsUpdate = true;
  const pixels = new T.Vector2();
  const uniforms = {
    seconds: { value: 0 }, randomField: { value: noise }, background: { value: null },
    pixels: { value: pixels }, enabled: { value: 1 },
  };
  const air = batch(scene,256,rise,haze,uniforms,2);
  air.mesh.material.defines.HAZE = 1;
  air.mesh.onBeforeRender = renderer => {
    uniforms.enabled.value = renderer.getRenderTarget() ? 0 : 1;
    if (!uniforms.enabled.value) return;
    renderer.getDrawingBufferSize(pixels);
    let frame = uniforms.background.value;
    if (!frame || frame.image.width !== pixels.x || frame.image.height !== pixels.y) {
      frame?.dispose();
      frame = uniforms.background.value = new T.FramebufferTexture(pixels.x,pixels.y);
      frame.minFilter = frame.magFilter = T.LinearFilter;
    }
    renderer.copyFramebufferToTexture(frame);
  };
  const fire = batch(scene,4096,rise,flame,uniforms,3);
  const sparks = batch(scene,3072,sparkVertex,spark,{},4);
  const lights = [0,1,2].map(() => {
    const light = new T.PointLight(0xff7822,0,4.7,1.65);
    scene.add(light);
    return light;
  });
  const root = new T.Vector3(), pos = new T.Vector3(), flow = new T.Vector3(), bend = new T.Vector3();
  const view = new T.Frustum(), vp = new T.Matrix4(), bounds = new T.Sphere();
  return (sim,camera,low) => {
    uniforms.seconds.value = sim.time;
    camera.updateMatrixWorld();
    view.setFromProjectionMatrix(vp.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse));
    for (const light of lights) light.intensity = 0;
    let best = 0;
    function plume(p, wind, scale, seed, distort) {
      bend.copy(wind).multiplyScalar(1.48/(wind.length()+17));
      fire.push(p,scale,bend,seed);
      if (distort && camera.position.distanceToSquared(p) < 225) air.push(p,scale,bend,seed);
    }
    let id = 0;
    for (const box of sim.solids) {
      id++;
      if (!box.burning) continue;
      const pit = box === sim.camp || box === sim.brazier;
      const trunk = box.owner && !box.soft;
      const power = box.intensity;
      root.copy(sim.flamePoint(box));
      if (!pit && !box.owner) root.y = box.center.y + box.height * .45;
      sim.local(root,box.owner || box,flow);
      const distance = camera.position.distanceToSquared(root);
      const score = power / (distance+5);
      if (pit || score > best) {
        const light = lights[box === sim.camp ? 0 : box === sim.brazier ? 1 : 2];
        if (!pit) best = score;
        light.position.copy(root);
        light.position.y += .48;
        light.intensity = power * (4.8 + .48*Math.sin(16*sim.time+id) + .27*Math.cos(23*sim.time));
      }
      const radius = pit ? .31 : box.soft ? .85 : Math.min(.54,box.half.x+.025);
      const count = box.owner ? 13 : 7;
      const size = (box === sim.camp ? 1.95 : box.soft ? 1.85 : 1.53) * Math.sqrt(power);
      for (let j = 0; j < count; j++) {
        const a = j*2.4 + id;
        const r = j ? radius * (.86 + .15*Math.sin(j*23)) : 0;
        pos.set(r*Math.cos(a),0,r*Math.sin(a));
        if (trunk) {
          pos.y = box.half.y * (j/count*1.8-.9);
          pos.applyQuaternion(box.rotation).add(box.center);
        } else {
          pos.add(root);
          if (box.soft) pos.y += Math.sin(j*17)*.65;
        }
        const scale = size * (j ? .59 + .22*Math.cos(j*7) : 1);
        plume(pos,flow,scale,id*17.7+j*3.8,j === 0 || (trunk && j%4 === 0));
      }
    }
    // Ground fire shares the batches, noise and clock with the larger plumes.
    for (const cell of sim.grassFire.burning) {
      const p = cell.center, seed = cell.index * 1.31;
      if (!view.intersectsSphere(bounds.set(p,1.8))) continue;
      const size = (.70 + .22*Math.sin(seed)) * Math.sqrt(cell.intensity);
      pos.copy(p);
      pos.x += .15*Math.sin(seed*3.1);
      pos.z += .14*Math.cos(seed*1.8);
      pos.y -= .091;
      plume(pos,cell.flow,size,seed,cell.index%3 === 0);
      if (!low && camera.position.distanceToSquared(p)<144) {
        pos.x = p.x + .21*Math.sin(seed);
        pos.z = p.z + .21*Math.cos(seed);
        plume(pos,cell.flow,(.59-.095*Math.sin(seed))*Math.sqrt(cell.intensity),seed+7,false);
      }
      const age = (sim.time*1.4 + seed)%1;
      pos.copy(p).addScaledVector(cell.flow,.075*age*age);
      pos.y += size*age;
      pos.x += Math.sin(age*5. + seed)*.08;
      flow.copy(cell.flow).multiplyScalar(.15*age);
      flow.y += size;
      sparks.push(pos,.036,flow,1-age);
    }
    for (const p of sim.sparks) sparks.push(p.pos,p.size,p.vel,p.life/p.maxLife);
    for (const p of sim.particles) {
      if (p.type !== 'fire') continue;
      const heat = p.life/p.maxLife;
      sparks.push(p.pos,(.019+.026*heat)*Math.sqrt(p.power),p.vel,heat);
    }
    fire.finish();
    air.finish();
    sparks.finish();
  };
}
