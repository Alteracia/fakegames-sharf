import * as T from 'three';
import { MAX_SMOKE } from './environment-smoke.js';
import { randomStream } from './environment-field.js';

// Each plume occupies a strip rooted on the moving fuel. Bend its centreline
// in world space, then widen it perpendicular to the projected flow. Multiple
// strips at different depths wrap the wood even when viewed from above.
const rise = `
  attribute vec4 rootScale, driftSeed;
  attribute vec3 surface;
  varying float visibility;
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
    vec3 origin = center.xyz;
    float lift = h - .13;
    center.xyz += height*lift * (axis + mat3(viewMatrix)*vec3(stream.x,0.,stream.z)*(.48*h-.28));
    center.xy += side * width * (position.x + h*wave);
    // Keep a small cap visible when looking straight down the plume.
    center.xy += vec2(-side.y,side.x) * (.42*size*lift * (1.-smoothstep(0.,.5,length(axis.xy))));
    st = vec2(uv.x*2.-1.,h);
    // A crosswind can otherwise shear the middle of a strip through its
    // own board. Slide it along the face while still depth testing the scene.
    vec3 n = mat3(viewMatrix)*surface;
    // Fade the far face as the near one takes over. Otherwise slat gaps
    // and the top edge outline the entire second layer of fire.
    visibility = 1. - .84*smoothstep(.04,.67,dot(n,normalize(origin)));
    float push = max(0.,-dot(center.xyz-origin,n));
    center.xyz += n*push;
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
  varying float visibility;
  void main() {
    float h = st.y;
    float t = seconds * (1. + .09*cos(seed));
    vec2 q = vec2(st.x*1.65+seed, h*3.1-t*3.8);
    float twist = eddy(q*.76 + vec2(t*.57,seed));
    float x = st.x + (twist-.5)*(.39+1.12*h);
    float roll = eddy(vec2(3.9*x + seed, 3.*h - t*5.2) + 1.2*twist);
    float lace = eddy(vec2(7.5*x - seed, h*4.9-t*7.7) + roll*2.7);
    float envelope = 1.-smoothstep(.54,1.,abs(st.x));
    float root = smoothstep(.0,.11,h);
    float field = .76 - h - abs(x)*(.94-.24*h) + .82*(roll-.5) + .38*(lace-.5);
    field += .13*sin(3.7*x+twist*8.) - .26*(1.-root);
    float foot = h - .14*abs(x) - .095*(lace-.5);
    float edge = smoothstep(-.102,.08,field) * smoothstep(.008,.225,foot);
    float body = smoothstep(.01,.46,field);
    float tip = 1.-smoothstep(.77,1.,h);
    float alpha = edge * envelope * tip * smoothstep(.0,.17,h);
    vec3 tint = mix(vec3(1.,.165,.008),vec3(1.,.60,.045),smoothstep(-.065,.16,field));
    tint = mix(tint,vec3(1.,.955,.55),body);
    tint = mix(tint,vec3(1.,1.,.89),smoothstep(.43,.69,field));
    float halo = exp(-3.2*st.x*st.x - 6.8*(h-.29)*(h-.29)) * (.19+.14*roll);
    halo *= envelope*tip*smoothstep(0.,.20,foot);
    // Thin tips add light without painting over the adjoining plume.
    // The hot core absorbs enough background to hide the slats behind it.
    float absorption = alpha * (.49 + .49*body);
    vec3 light = tint * alpha * (.66 + .34*body) + vec3(.87,.23,.012)*halo;
    gl_FragColor = vec4(light,absorption)*visibility;
  }
`;

// Refract a copy of the main view only in the hot air. Normal depth testing
// keeps nearer solid objects sharp. Never capture the water reflection pass.
const haze = turbulence + `
  varying float visibility;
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
    gl_FragColor = vec4(behind, mask*.85*visibility);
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

// A torn leaf tumbling edge-on. The small glowing rim cools to a dark
// flake that stays readable against the fire and the sky.
const flakeVertex = `
  attribute vec4 rootScale, driftSeed;
  varying vec2 st;
  varying float heat;
  void main() {
    vec4 center = viewMatrix * vec4(rootScale.xyz,1.);
    float a = driftSeed.x;
    vec2 side = vec2(cos(a),sin(a));
    center.xy += rootScale.w * (side*position.y +
      vec2(-side.y,side.x)*position.x*driftSeed.y);
    gl_Position = projectionMatrix * center;
    st = uv*2.-1.;
    heat = driftSeed.z;
  }
`;
const flakeFragment = `
  varying vec2 st;
  varying float heat;
  void main() {
    float edge = abs(st.x+.22*st.y)+.79*abs(st.y)+.15*sin(9.*st.y);
    if (edge>1.) discard;
    float ember = smoothstep(.47,1.,heat+.38*edge);
    vec3 color = mix(vec3(.085,.04,.021),vec3(1.,.24,.015),ember);
    color += vec3(.55,.75,.22)*smoothstep(.76,1.,heat);
    gl_FragColor = vec4(color,1.);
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
  const surface = vertexShader === rise
    ? new T.InstancedBufferAttribute(new Int8Array(3*capacity),3,true).setUsage(T.DynamicDrawUsage)
    : null;
  if (surface) geo.setAttribute('surface', surface);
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
    push(p, size, velocity, seed, normal) {
      if (count === capacity) return;
      roots.setXYZW(count,p.x,p.y,p.z,size);
      if (surface) surface.setXYZ(count,normal?.x ?? 0,normal?.y ?? 0,normal?.z ?? 0);
      drift.setXYZW(count,velocity.x,velocity.y,velocity.z,seed);
      count++;
    },
    finish() {
      mesh.visible = count > 0;
      geo.instanceCount = count;
      for (const attr of Object.values(geo.attributes)) {
        if (!attr.isInstancedBufferAttribute) continue;
        attr.clearUpdateRanges();
        attr.addUpdateRange(0,count*attr.itemSize);
        attr.needsUpdate = true;
      }
      count = 0;
    },
  };
}

const smokeVertex = `
  attribute vec4 rootScale, driftSeed;
  varying vec2 st;
  varying float seed, opacity;
  void main() {
    st = uv*2.-1.;
    seed = driftSeed.w;
    opacity = driftSeed.x;
    vec4 center = viewMatrix*vec4(rootScale.xyz,1.);
    center.xy += position.xy*rootScale.w;
    gl_Position = projectionMatrix*center;
  }
`;
const smokeFragment = turbulence + `
  varying float opacity;
  void main() {
    vec2 p = st*2.7 + vec2(seed,-seconds*.56);
    float swirl = eddy(p + 1.8*eddy(p*.75+seconds*.32));
    float density = 1.-smoothstep(.06,1.,length(st)+.42*(.5-swirl));
    vec3 soot = mix(vec3(.16,.145,.14),vec3(.56,.54,.52),swirl+.12*st.y);
    gl_FragColor = vec4(soot,density*opacity*(.3+swirl));
  }
`;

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
  const smoke = batch(scene,MAX_SMOKE,smokeVertex,smokeFragment,uniforms,1);
  const fire = batch(scene,4096,rise,flame,uniforms,3);
  const sparks = batch(scene,3072,sparkVertex,spark,{},4);
  const flakes = batch(scene,384,flakeVertex,flakeFragment,{},5);
  const front = new T.Vector3(), launch = new T.Vector3();
  // Reuse a table of directions and lifetimes. Sampling by age makes
  // pause, slow motion and skipped frames independent of particle count.
  const scatter = Array.from({length: 128}, () => ({
    angle: rng(0, 6.28), speed: rng(2.4, 6.8), lift: rng(-1.5, 6.5),
    spin: rng(-19, 19), life: rng(.58, 1.24), size: rng(.62, 1.34),
  }));
  const lights = [0,1,2].map(() => {
    const light = new T.PointLight(0xff7822,0,4.7,1.65);
    scene.add(light);
    return light;
  });
  const normal = new T.Vector3(), face = new T.Vector3();
  const root = new T.Vector3(), pos = new T.Vector3(), flow = new T.Vector3(), bend = new T.Vector3();
  const view = new T.Frustum(), vp = new T.Matrix4(), bounds = new T.Sphere();
  return (sim,camera,low) => {
    uniforms.seconds.value = sim.time;
    camera.updateMatrixWorld();
    view.setFromProjectionMatrix(vp.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse));
    for (const light of lights) light.intensity = 0;
    let best = 0;
    function plume(p, wind, scale, seed, distort, normal) {
      bend.copy(wind).multiplyScalar(1.48/(wind.length()+17));
      fire.push(p,scale,bend,seed,normal);
      if (distort && camera.position.distanceToSquared(p) < 225) air.push(p,scale,bend,seed,normal);
    }
    let id = 0;
    function illuminate(p, power, index) {
      const score = power / (camera.position.distanceToSquared(p) + 5);
      if (index === 2 && score <= best) return;
      if (index === 2) best = score;
      const light = lights[index];
      light.position.copy(p);
      light.position.y += 0.48;
      light.intensity = power * (4.8 + 0.48 * Math.sin(16 * sim.time + id) + 0.27 * Math.cos(23 * sim.time));
    }
    for (const box of [sim.camp, sim.brazier]) {
      id++;
      if (!box.burning) continue;
      root.copy(sim.flamePoint(box));
      sim.local(root, box, flow);
      illuminate(root, box.intensity, box === sim.camp ? 0 : 1);
      const size = (box === sim.camp ? 1.95 : 1.53) * Math.sqrt(box.intensity);
      for (let j = 0; j < 7; j++) {
        const a = j * 2.4 + id;
        const r = j ? 0.31 * (0.86 + 0.15 * Math.sin(j * 23)) : 0;
        pos.set(r * Math.cos(a), 0, r * Math.sin(a)).add(root);
        plume(pos, flow, size * (j ? 0.59 + 0.22 * Math.cos(j * 7) : 1), id * 17.7 + j * 3.8, j === 0);
      }
    }
    // Each spray erupts between its attachment and its outer tips. Spread
    // a similar amount of fire over a few oak limbs or many spruce boughs.
    for (const tree of sim.trees) {
      const sections = tree.crown.sections;
      const scale = tree.species === 'oak' ? 1.25 : tree.species === 'spruce' ? .68 : .95;
      for (const s of sections) {
        if (!s.flash) continue;
        const { age, wind, origin, contact } = s.flash;
        if (!view.intersectsSphere(bounds.set(origin, 6))) continue;
        const near = camera.position.distanceToSquared(origin) < 225;
        const seed = tree.seed + s.index*17;
        const limb = tree.limbs[s.index];
        const full = near && !low;
        const peak = (.22+.78*T.MathUtils.smoothstep(age,0,.105)) *
          (1-T.MathUtils.smoothstep(age,.28,.69));
        if (peak > 0) {
          const n = Math.max(full ? 2 : 1, Math.ceil((full ? 48 : 32)/sections.length));
          const size = scale * (full ? 2.45 : 2.72) * Math.sqrt(peak);
          front.subVectors(camera.position,s.pos).normalize();
          illuminate(s.pos, 6.5*peak, 2);
          for (let j=0; j<n; j++) {
            const a = seed + j*2.4;
            const key = seed + j*7.37;
            root.copy(s.pos);
            if (limb) root.lerp(limb.wood.pos, (j%3)*.44);
            if (j === 0 && contact) root.copy(contact);
            else {
              root.x += .47*scale*Math.sin(a);
              root.z += .47*scale*Math.cos(a);
              root.y += scale*(.25*Math.sin(a*4.8)-.25);
            }
            // Wrap some flames around the viewer-facing edge of the spray.
            root.addScaledVector(front,scale*(j%2 ? .72 : .17));
            root.y += age*age*2.65;
            root.addScaledVector(wind,age*age*.19);
            plume(root,wind,size*(1+.21*Math.sin(key)),key,full && !j && s.index%Math.ceil(sections.length/6)===0);
          }
        }
        // A radial spray of tracers and tumbling chips, purely visual.
        const count = Math.ceil((full ? 178 : 92)/sections.length);
        for (let j=0; j<count; j++) {
          const p = scatter[(seed+j*31)%scatter.length];
          const chip = j%4===0;
          const t = age - .018*(j%4);
          const life = p.life*(chip ? 1 : .78);
          if (t<0 || t>=life) continue;
          const heat = 1-t/life;
          const angle = p.angle + seed;
          const drag = t/(1+1.12*t);
          launch.set(Math.cos(angle)*p.speed,p.lift,Math.sin(angle)*p.speed);
          pos.copy(origin).addScaledVector(launch,drag+.04).addScaledVector(wind,t*drag*.42);
          pos.y += t*(chip ? 1.4-2.85*t : 2.6);
          if (chip) {
            const spin = angle+t*p.spin;
            flow.set(spin,(tree.conifer ? .3 : .68)*Math.cos(1.7*spin),heat);
            flakes.push(pos,.168*p.size*Math.min(1,heat*4),flow,0);
          } else {
            launch.y += 2.6;
            sparks.push(pos,.046*p.size,launch,heat);
          }
        }
      }
    }
    flakes.finish();
    for (const s of sim.fireSections.active) {
      if (s.box.soft) continue;
      const source = s.ignition?.point ?? s.pos;
      if (!view.intersectsSphere(bounds.set(source, 2))) continue;
      const near = camera.position.distanceToSquared(s.pos) < 128;
      const limb = s.joint && !s.thin;
      const height = s.kind === 'canvas' ? 0.54 : s.thin ? 0.84 : limb ? 0.86 : 1.17;
      const size = height * Math.sqrt(s.intensity);
      const seed = s.index * 17.7 + s.offset.y * 19;
      illuminate(source, s.intensity, 2);
      const box = s.box;
      if (box === sim.gate || box === sim.cloth) {
        // Stagger the roots in material space. Two faces share the heat
        // source, but the wind and the shader let each lick peel off freely.
        const panel = box === sim.gate;
        if (panel) face.set(0,0,1).applyQuaternion(box.rotation);
        else face.set(0,box.bend.z,1.42-.36*box.bend.lengthSq()).normalize();
        for (let j=0; j<2; j++) {
          const key = seed + j*36.7;
          normal.copy(face).multiplyScalar(j ? -1 : 1);
          pos.set(.095*Math.sin(13.71*key+2.),.14*Math.cos(key*2.35)-.089,0)
            .applyQuaternion(box.rotation).add(source).addScaledVector(normal,panel ? .155 : .082);
          const height = size*(1.07+.24*Math.sin(key*5.17+1.6));
          plume(pos,s.flow,height,key,near && j===0 && s.index%3===0,normal);
        }
        continue;
      }
      if (box.layout?.z > 1) {
        // A corner section of a crate exposes three faces.
        for (let j=0;j<3;j++) {
          const sign = Math.sign(s.offset.getComponent(j));
          normal.setScalar(0).setComponent(j,sign);
          pos.copy(s.offset).setComponent(j,sign*(box.half.getComponent(j)+.055));
          pos.setComponent((j+1)%3,pos.getComponent((j+1)%3)+.09*Math.sin(seed+3.1*j));
          pos.applyQuaternion(box.rotation).add(box.center);
          normal.applyQuaternion(box.rotation);
          plume(pos,s.flow,size*(.85+.22*Math.sin(3.63*seed+j)),seed+j*4.3,j===0 && near,normal);
        }
        continue;
      }
      const n = s.thin || limb ? (near ? 2 : 1) : near ? 5 : 3;
      for (let j = 0; j < n; j++) {
        const a = (j * 6.28) / n + seed;
        const r = s.thin ? 0.065 : Math.min(0.38, s.radius);
        pos.set(r * Math.cos(a), -0.08 + 0.1 * Math.sin(a*4.3), r * Math.sin(a));
        if (s.box.rotation && !s.thin) pos.applyQuaternion(s.box.rotation);
        if (s.ignition && !j) pos.copy(source);
        else pos.add(s.pos);
        plume(pos, s.flow, size * (j ? 0.76 + 0.16 * Math.cos(j * 7) : 1), seed + j * 3.8, j === 0 && near);
      }
    }
    for (const leaf of sim.leaves)
      if (leaf.flare) plume(leaf.pos, leaf.vel, 0.42 * Math.sqrt(leaf.flare / 0.36), leaf.spin, false);
    for (let i = 0; i < sim.smoke.length; i++) {
      const p = sim.smoke.puffs[i];
      const age = 1 - p.life / p.duration;
      const width = p.size * (0.64 + 2.55 * age);
      if (!view.intersectsSphere(bounds.set(p.pos, width))) continue;
      const opacity = p.opacity * Math.min(1, age * 10) * (1 - age) ** 1.5;
      smoke.push(p.pos, width, flow.set(opacity, 0, 0), p.seed);
    }
    smoke.finish();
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
