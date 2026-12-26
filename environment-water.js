import * as T from 'three';
import { SEA, N, CELL, HALF, bed } from './environment-coast.js';
import { MAX_SPRAY } from './environment-surf.js';
import { foamTexture, rippleTexture, captureCoast } from './environment-water-maps.js';
import { createSplashes } from './environment-splash.js';
import { STERN, BOW } from './environment-boat.js';

// Evaluate the same flared stations as hullPoint in boat coordinates.
// The cut ends inside the thickness of the planking, including when heeled.
const hullMask = `
  uniform mat4 worldToBoat;
  uniform float dryHull;
  bool inCockpit(vec3 world) {
    if (dryHull <= 0.) return false;
    vec3 p = (worldToBoat * vec4(world,1.)).xyz;
    if (abs(p.x) > .8 || p.z < ${STERN} || p.z > ${BOW}) return false;
    float z2 = p.z*p.z, fore = max(0.,p.z)*max(0.,p.z);
    float rise = .031*z2 + .028*fore;
    float t = (p.y+.31-rise)/(.74-.3*rise);
    float width = (.79-.095*z2-.108*fore)*(.44+.56*sqrt(clamp(t,0.,1.)));
    return t > 0. && t < dryHull && abs(p.x) < width-.012;
  }`;

// Seamless paint grain. Store the two slope components separately so that
// shifting the grain changes small highlights without displacing the shore.
function grainTexture() {
  const width = 256,
    pixels = new Uint8Array(width * width * 4);
  const tone = new Float32Array(width * width);
  let seed = 345;
  for (let n = 4; n <= 128; n *= 2) {
    const tile = Float32Array.from({ length: n * n }, () => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed / 4294967296 - 0.5;
    });
    const read = (x, z) => tile[(z % n) * n + (x % n)];
    for (let i = 0; i < tone.length; i++) {
      const x = ((i % width) * n) / width,
        z = (Math.floor(i / width) * n) / width;
      const u = Math.floor(x),
        v = Math.floor(z);
      const a = T.MathUtils.smoothstep(x - u, 0, 1),
        b = T.MathUtils.smoothstep(z - v, 0, 1);
      tone[i] +=
        ((1 - b) * ((1 - a) * read(u, v) + a * read(u + 1, v)) +
          b * ((1 - a) * read(u, v + 1) + a * read(u + 1, v + 1))) *
        Math.pow(4 / n, 0.62);
    }
  }
  const byte = (v) => T.MathUtils.clamp(Math.round(127 + v * 255), 0, 255);
  for (let i = 0; i < tone.length; i++) {
    const next = i % width === width - 1 ? i - width + 1 : i + 1;
    pixels[i * 4] = byte((tone[next] - tone[i]) * 5);
    pixels[i * 4 + 1] = byte((tone[(i + width) % tone.length] - tone[i]) * 5);
    pixels[i * 4 + 2] = byte(tone[i] * 0.72);
    pixels[i * 4 + 3] = 255;
  }
  const texture = new T.DataTexture(pixels, width, width);
  texture.wrapS = texture.wrapT = T.RepeatWrapping;
  texture.generateMipmaps = true;
  texture.minFilter = T.LinearMipmapLinearFilter;
  texture.magFilter = T.LinearFilter;
  texture.needsUpdate = true;
  return texture;
}

function wetShore(material, uniforms, terrain) {
  if (!terrain) material.defines.SHORE_ROCK = 1;
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader =
      'varying vec3 bankPos; varying float upFace;\n' +
      shader.vertexShader.replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
      vec4 pointOnBank=vec4(transformed,1.);
      upFace=0.;
      #ifdef USE_INSTANCING
        pointOnBank=instanceMatrix*pointOnBank;
        upFace=normal.y;
      #endif
      bankPos=(modelMatrix*pointOnBank).xyz;`
      );
    shader.fragmentShader =
      `varying vec3 bankPos;
    varying float upFace;
    uniform sampler2D surface,grain,foamMap,ripples;
    uniform float count,cell,sea,clock,season;
    uniform vec2 drift;
    ` +
      shader.fragmentShader.replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
      #ifdef SHORE_ROCK
      // Only the rocks use the old stone grain. The ground provides
      // its own surface detail before the same wetting pass.
      if(bankPos.y>sea+.22) {
        vec3 face = normalize(cross(dFdx(bankPos),dFdy(bankPos)));
        vec2 turf = bankPos.xz + bankPos.y*.38;
        float coarse = texture2D(grain, turf*.091).b;
        float tuft = texture2D(grain, turf*.68).b;
        float lint = texture2D(grain, turf*3.47).b;
        float marks = .45*coarse+.36*tuft+.19*lint;
        diffuseColor.rgb *= clamp(.93 + 1.9*(marks-.5) + .42*(lint-.5),.44,1.34);
        float green = smoothstep(-.02,.04,diffuseColor.g-diffuseColor.r);
        if(season>.5) diffuseColor.rgb *= mix(vec3(1.),vec3(1.46,.76,.53),green*.94);
        if(season>1.5) {
          float snow = smoothstep(.34,.59,marks+.21*(face.y-1.)+.11*(tuft-.5));
          snow *= smoothstep(sea+.25,sea+.95,bankPos.y)*smoothstep(.2,.82,face.y);
          diffuseColor.rgb = mix(diffuseColor.rgb,vec3(.73,.79,.84)*(.88+.21*lint),snow);
        }
      }
      #endif
      if(bankPos.y<sea+1.08) {
        vec2 uvBank=bankPos.xz/(cell*count)+.5;
        vec4 wash=texture2D(surface,uvBank);
        float stain=wash.a*1.6-.8+sea;
        vec3 axis=abs(normalize(cross(dFdx(bankPos),dFdy(bankPos))));
        vec2 stoneUV=axis.y>=max(axis.x,axis.z)?bankPos.xz:(axis.x>axis.z?bankPos.zy:bankPos.xy);
        float noise=texture2D(grain,stoneUV*.83).b;
        float tide=1.-smoothstep(stain-.055,stain+.045,bankPos.y+.08*(noise-.55));
        float strata=texture2D(grain,stoneUV*vec2(.35,.76)).b;
        if(upFace>0.) {
          float algae=smoothstep(.35,.82,noise*.4+strata*.6+.32*upFace)*
                      (1.-smoothstep(.2,.82,abs(bankPos.y-sea-.14)));
          diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.18,.27,.078)*(.4+noise),algae*.83);
        }
        diffuseColor.rgb*=.71+.28*noise+.34*strata;
        float waterDepth=wash.r*1.6-.8+sea-bankPos.y;
        float below=smoothstep(-.01,.16,waterDepth);
        diffuseColor.rgb*=mix(vec3(1.),vec3(.42,.56,.67),tide*(1.-below));
        roughnessFactor=mix(roughnessFactor,.26+.17*noise,tide*(1.-below));
        // Light focused by the ripples moves across the submerged faces.
        vec2 warp=texture2D(ripples,stoneUV*.16-drift*.08+clock*.013).rg-.5;
        float rays=texture2D(foamMap,stoneUV*.226+warp*.054+drift*.019).a;
        float rays2=texture2D(foamMap,stoneUV.yx*.275-warp*.048-clock*.018).a;
        float focus=min(rays,rays2)+.32*max(rays,rays2);
        diffuseColor.rgb*=1.+below*(.19+1.75*focus)*(1.-smoothstep(.64,2.4,waterDepth));
        // Exposed bubbles cling to the beach rather than sliding with the sea.
        vec3 pores=texture2D(foamMap,stoneUV*.71+.04*strata).rgb;
        float film=tide*wash.b*(1.-below);
        float edge=film+.43*noise+.21*pores.r+.16*pores.g-1.13;
        float residue=max(smoothstep(-.034,.018,edge),pores.b*smoothstep(.34,.75,film));
        diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.76,.97,1.),residue*.91);
      }`
      );
    terrain?.(shader);
  };
}

// Each segment of the crest contour carries one cross section, from the
// back of the wave, over the lip and back under it. Both ends are submerged.
// The fourth column controls the transition from clear water to whitewater.
function breakers(scene, uniforms) {
  const profile = [
    // travel, lift, fraction of plunge, froth
    [-1.12, -0.05, 0, 0],
    [-0.81, 0.035, 0, 0],
    [-0.52, 0.143, 0, 0.03],
    [-0.26, 0.277, 0, 0.08],
    [-0.06, 0.376, 0.01, 0.16],
    [0.13, 0.439, 0.05, 0.31],
    [0.28, 0.456, 0.12, 0.43],
    [0.42, 0.442, 0.23, 0.55],
    [0.54, 0.39, 0.39, 0.72],
    [0.62, 0.31, 0.59, 0.9],
    [0.657, 0.231, 0.79, 1],
    [0.655, 0.162, 0.95, 1],
    [0.618, 0.123, 1, 0.95],
    [0.55, 0.135, 0.96, 0.8],
    [0.51, 0.202, 0.77, 0.58],
    [0.44, 0.252, 0.55, 0.31],
    [0.35, 0.282, 0.36, 0.15],
    [0.25, 0.271, 0.22, 0.07],
    [0.17, 0.211, 0.12, 0],
    [0.115, 0.118, 0.05, 0],
    [0.094, 0.014, 0, 0],
    [0.093, -0.055, 0, 0],
  ];
  const geo = new T.InstancedBufferGeometry();
  const points = [], shapes = [], indices = [];
  for (let k = 0; k < profile.length; k++) {
    const [x, y, fall, foam] = profile[k];
    points.push(x, y, 0, x, y, 1);
    shapes.push(fall, foam, fall, foam);
    if (k) {
      const i = 2 * k;
      indices.push(i - 2, i - 1, i, i, i - 1, i + 1);
    }
  }
  geo.setIndex(indices);
  geo.setAttribute('position', new T.Float32BufferAttribute(points, 3));
  geo.setAttribute('shape', new T.Float32BufferAttribute(shapes, 2));
  const capacity = 4096;
  function attribute(name, width) {
    const attr = new T.InstancedBufferAttribute(new Float32Array(capacity * width), width);
    geo.setAttribute(name, attr.setUsage(T.DynamicDrawUsage));
    return attr;
  }
  const left = attribute('leftEdge', 4),
    right = attribute('rightEdge', 4),
    plunge = attribute('plunge', 2);
  const travel = new T.Vector2();
  const mat = new T.ShaderMaterial({
    side: T.DoubleSide,
    transparent: true,
    forceSinglePass: true,
    uniforms: { ...uniforms, travel: { value: travel } },
    vertexShader: `
      attribute vec4 leftEdge,rightEdge;
      attribute vec2 shape,plunge;
      uniform vec2 travel;
      uniform float count,cell,sea,clock;
      uniform sampler2D surface,grain;
      varying vec3 worldPos;
      varying vec4 roll;
      void main(){
        vec4 root=mix(leftEdge,rightEdge,position.z);
        float fall=mix(plunge.x,plunge.y,position.z);
        float n=texture2D(grain,root.xy*.47+clock*.08).b-.5;
        float scallop=texture2D(grain,root.xy*1.1-clock*.14).b-.5;
        float scale=root.w*(.58+1.6*clamp(root.z-sea,0.,.44));
        float gravity=smoothstep(.12,1.,fall+.36*n+.19*scallop);
        float span=position.x*(.78+.36*smoothstep(.0,.56,fall))+.18*shape.x*gravity;
        vec2 p=root.xy+travel*scale*(span+(n*.27+scallop*.15)*shape.y);
        float water=sea+texture2D(surface,.5+p/(count*cell)).r*1.6-.8;
        float lift=position.y*(.87-.61*gravity)-shape.x*gravity*.58;
        lift+=(.22*n+.1*scallop)*shape.y;
        float arch=smoothstep(.04,.51,position.x)*(1.-gravity);
        worldPos=vec3(p.x,mix(water,root.z,arch)+scale*lift-.009,p.y);
        roll=vec4(shape.y,scale,gravity,position.y);
        gl_Position=projectionMatrix*viewMatrix*vec4(worldPos,1.);
      }`,
    fragmentShader: `
      uniform sampler2D grain,foamMap,ripples;
      uniform vec3 sunDir,sunLight,skyLight;
      uniform float clock;
      uniform vec2 drift,travel;
      varying vec3 worldPos;
      varying vec4 roll;
      ${hullMask}
      void main(){
        if(inCockpit(worldPos)) discard;
        vec2 p=worldPos.xz-drift*.53-worldPos.y*travel*1.16;
        vec3 rough=texture2D(ripples,p*.21).rgb-.5;
        vec3 pools=texture2D(foamMap,p*.46+rough.rg*.064).rgb;
        vec3 bubbles=texture2D(foamMap,p*.86-rough.rg*.03+clock*.043).rgb;
        vec3 N=normalize(cross(dFdx(worldPos),dFdy(worldPos)));
        N=normalize(N+vec3(rough.r,.18*rough.b,rough.g)*.43);
        float light=dot(N,sunDir);
        float facing=max(0.,dot(N,normalize(cameraPosition-worldPos)));
        float rim=pow(1.-min(1.,facing),3.);
        float shade=smoothstep(-.32,.82,N.y+.35*light);
        vec3 body=mix(vec3(.002,.161,.21),vec3(.007,.59,.56),shade);
        body+=vec3(.1,.26,.24)*(.64*rim+rough.b*.48+.17*light);
        float cap=smoothstep(.38,.455,roll.w);
        float mass=roll.x*(.46+.24*roll.z)+.11*roll.z+.37*cap+rough.b*.5;
        float white=smoothstep(.66,.735,mass+pools.r*.18+bubbles.g*.09);
        white=max(white,max(bubbles.b,pools.r*.7)*smoothstep(.26,.65,mass));
        body*=.65*skyLight+.39*sunLight;
        vec3 snow=vec3(.90,.99,1.)*(vec3(.33,.46,.53)*skyLight+sunLight*(.44+.24*shade));
        snow+=.33*sunLight*(1.-skyLight);
        vec3 col=mix(max(body,vec3(.0)),snow,white);
        float alpha=smoothstep(.016,.52,roll.y)*smoothstep(.016,.24,roll.w+.05*rough.b+.055*white);
        alpha*=.42+.58*white;
        if(alpha<.015) discard;
        gl_FragColor=vec4(col,alpha);
        #include <colorspace_fragment>
      }`,
  });
  const mesh = new T.Mesh(geo, mat);
  mesh.frustumCulled = false;
  mesh.renderOrder = -1;
  scene.add(mesh);
  return (waves) => {
    travel.set(waves.direction.x, waves.direction.z).normalize();
    let n = 0;
    waves.crests((a, b) => {
      if (n === capacity) return;
      left.setXYZW(n, a[0], a[1], a[2], a[3]);
      right.setXYZW(n, b[0], b[1], b[2], b[3]);
      plunge.setXY(n++, a[4], b[4]);
    });
    geo.instanceCount = n;
    left.needsUpdate = right.needsUpdate = plunge.needsUpdate = true;
  };
}

// Mist spreads into soft wisps. Larger drops are closed, velocity-aligned
// volumes with a lit rim, including the beads shed by each rolling lip.
function spray(scene, { grain, sunLight, skyLight }) {
  function batch(base, vertexShader, fragmentShader) {
    const geo = new T.InstancedBufferGeometry();
    geo.index = base.index;
    for (const [name, attr] of Object.entries(base.attributes)) geo.setAttribute(name, attr);
    function buffer(name) {
      const attr = new T.InstancedBufferAttribute(new Float32Array(4 * MAX_SPRAY), 4);
      geo.setAttribute(name, attr.setUsage(T.DynamicDrawUsage));
      return attr;
    }
    const origins = buffer('origin'), speeds = buffer('speed');
    const mat = new T.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      uniforms: { grain, sunLight, skyLight },
      vertexShader: `
        attribute vec4 origin,speed;
        varying float age;
        ` + vertexShader,
      fragmentShader: `
        uniform vec3 sunLight,skyLight;
        varying float age;
        ` + fragmentShader,
    });
    const mesh = new T.Mesh(geo, mat);
    mesh.frustumCulled = false;
    mesh.renderOrder = 1;
    scene.add(mesh);
    return { geo, origins, speeds };
  }
  const mist = batch(new T.PlaneGeometry(1, 1), `
    varying vec2 coord;
    varying float seed, veil;
    void main() {
      age=origin.w;
      coord=uv-.5;
      seed=abs(speed.w)*61.;
      veil=step(speed.w,0.);
      vec4 center=modelViewMatrix*vec4(origin.xyz,1.);
      vec2 vel=(modelViewMatrix*vec4(speed.xyz,0.)).xy;
      vec2 axis=normalize(vel+vec2(.0001,.0002));
      vec2 size=vec2(.2,.34)+age*vec2(.82,1.05);
      size+=veil*vec2(.18,.24);
      center.xy+=mat2(axis.y,-axis.x,axis.x,axis.y)*(position.xy*size);
      gl_Position=projectionMatrix*center;
    }`, `
    uniform sampler2D grain;
    varying vec2 coord;
    varying float seed, veil;
    void main() {
      float n=texture2D(grain,coord*.79+age*.18+seed).b-.5;
      float haze=(1.-smoothstep(.02,.52,length(coord)+.31*n))*(1.-smoothstep(.07,.82,age))*(.19+.26*n);
      haze*=1.+veil*(.72+1.6*n);
      gl_FragColor=vec4(.44*skyLight+.7*sunLight,haze);
      #include <colorspace_fragment>
    }`);
  const beads = batch(new T.IcosahedronGeometry(1, 1), `
    varying vec3 facing, eye;
    void main() {
      age=origin.w;
      vec3 axis=normalize(speed.xyz+vec3(.0001,.0002,0.));
      vec3 side=normalize(cross(axis,abs(axis.y)>.96?vec3(1.,0.,0.):vec3(0.,1.,0.)));
      float stretch=1.+min(2.4,.32*length(speed.xyz));
      vec3 across=side*position.x+cross(side,axis)*position.z;
      vec3 p=origin.xyz+speed.w*(axis*position.y*stretch+across*(1.+.32*position.y));
      eye=cameraPosition-p;
      facing=normalize(axis*(position.y-.22)/stretch+across);
      gl_Position=projectionMatrix*viewMatrix*vec4(p,1.);
    }`, `
    varying vec3 facing, eye;
    void main() {
      vec3 n=normalize(facing);
      float rim=1.-abs(dot(n,normalize(eye)));
      float ink=smoothstep(.07,.24,rim+.48*n.y);
      vec3 color=mix(vec3(.075,.52,.71)*(.92+.4*n.y),vec3(.91,.99,1.),ink);
      gl_FragColor=vec4(color*(.44*skyLight+.7*sunLight),1.-smoothstep(.58,1.48,age));
      #include <colorspace_fragment>
    }`);
  return (drops) => {
    mist.geo.instanceCount = beads.geo.instanceCount = 0;
    for (const { pos, vel, size, age, fine, fromLip } of drops) {
      const layer = fine ? mist : beads;
      const i = layer.geo.instanceCount++;
      layer.origins.setXYZW(i, pos.x, pos.y, pos.z, age);
      const radius = fromLip ? (fine ? -size : size * 0.34) : size * 0.21;
      layer.speeds.setXYZW(i, vel.x, vel.y, vel.z, radius);
    }
    for (const layer of [mist, beads]) layer.origins.needsUpdate = layer.speeds.needsUpdate = true;
  };
}

export function createWater(scene, sun) {
  const ocean = new T.Group();
  scene.add(ocean);
  const geo = new T.PlaneGeometry(2 * HALF, 2 * HALF, N - 1, N - 1).rotateX(-Math.PI / 2);
  const bytes = new Uint8Array(N * N * 4);
  const map = new T.DataTexture(bytes, N, N);
  map.minFilter = map.magFilter = T.LinearFilter;
  for (let i = 0; i < bed.length; i++) bytes[4 * i + 1] = T.MathUtils.clamp((bed[i] - SEA + 3) * 63, 0, 255);
  const material = new T.ShaderMaterial({
    uniforms: {
      surface: { value: map },
      worldToBoat: { value: new T.Matrix4() },
      dryHull: { value: 0 },
      sea: { value: SEA },
      cell: { value: CELL },
      count: { value: N },
      clock: { value: 0 },
      wind: { value: new T.Vector2() },
      grain: { value: grainTexture() },
      foamMap: { value: foamTexture() },
      ripples: { value: rippleTexture() },
      sunDir: { value: new T.Vector3() },
      sunLight: { value: new T.Color() },
      skyLight: { value: new T.Color() },
      mist: { value: scene.fog.color },
      fire: { value: new T.Vector4() },
      drift: { value: new T.Vector2() },
    },
    vertexShader: `
    uniform sampler2D surface;
    uniform float sea,cell,count;
    varying vec3 worldPos;
    varying vec2 uv0;
    varying vec3 slope;
    void main(){
      vec2 texel=vec2(1./count,0.);
      uv0=.5+position.xz/(cell*count);
      vec4 f=texture2D(surface,uv0);
      worldPos=vec3(position.x,sea+f.r*1.6-.8,position.z);
      float sx=texture2D(surface,uv0-texel).r-texture2D(surface,uv0+texel).r;
      float sz=texture2D(surface,uv0-texel.yx).r-texture2D(surface,uv0+texel.yx).r;
      slope=vec3(sx*1.6,2.*cell,sz*1.6);
      gl_Position=projectionMatrix*viewMatrix*vec4(worldPos,1.);
    }`,
    transparent: true,
    fragmentShader: `
    uniform sampler2D surface,grain,ripples,foamMap,reflectedScene,bottom;
    uniform float sea,clock,mirrorStrength;
    uniform vec2 wind,drift,screenSize;
    uniform vec3 sunDir,sunLight,skyLight,mist;
    uniform vec4 fire;
    uniform mat4 mirrorMatrix;
    varying vec3 worldPos;
    varying vec2 uv0;
    varying vec3 slope;
    ${hullMask}
    void main(){
      if(inCockpit(worldPos)) discard;
      vec4 field=texture2D(surface,uv0);
      float elev=worldPos.y-sea;
      float depth=max(.0,elev+3.-field.g*255./63.);
      vec3 eye=normalize(cameraPosition-worldPos);
      float dist=length(cameraPosition-worldPos);
      float breeze=smoothstep(.0,24.,length(wind));
      vec2 dir=wind/max(length(wind),.01);
      vec2 p=worldPos.xz;
      vec2 flow=p-drift;
      flow+=.64*dir*dot(flow,dir);
      vec4 swell=texture2D(ripples,flow*.132+clock*vec2(.009,-.005))-.5;
      vec4 chop=texture2D(ripples,(p.yx-drift.yx*.64)*.285+.058*swell.rg)-.5;
      vec3 fleck=texture2D(grain,(p-drift*.81)*.336+chop.rg*.035).rgb-.5;
      vec2 wavelet=(swell.rg+.74*chop.gr+.38*fleck.rg)*(.058+.38*breeze);
      vec3 normal=normalize(normalize(slope)+vec3(wavelet.x,0.,wavelet.y));
      float facing=clamp(dot(normal,eye),0.,1.);
      vec3 ray=reflect(-eye,normal);
      vec2 perturb=(viewMatrix*vec4(normal.x,0.,normal.z,0.)).xy;
      vec2 aspect=vec2(screenSize.y/screenSize.x,1.);

      // Bend the image of the beach, tapering distortion at the contact line.
      // Absorb red first, then green. The visible bottom gives way to blue
      // scatter over a longer optical path in deeper water and at low angles.
      vec2 screen=gl_FragCoord.xy/screenSize;
      float path=depth*inversesqrt(.4375+.5625*facing*facing);
      vec2 bend=-perturb*aspect*min(.13,path*.84/max(2.,dist))*smoothstep(.0,.32,depth);
      vec3 sand=pow(texture2D(bottom,screen+bend).rgb,vec3(2.2));
      vec3 trans=exp(-path*vec3(3.35,1.22,.93));
      float shallows=1.-smoothstep(.18,2.85,path+.32*swell.b+.16*chop.b);
      vec3 scatter=mix(vec3(.002,.086,.222),vec3(.003,.39,.39),shallows);
      float light=clamp(dot(normal,sunDir)*.78+.22,.0,1.);
      float through=smoothstep(.02,.53,elev-.15*normal.y+.18*swell.b+.08)*(.5+.5*shallows);
      vec3 tint=vec3(.27,.34,.43)*skyLight+sunLight*(.46+.47*light);
      vec3 water=sand*trans+scatter*tint*(1.-trans);
      water+=vec3(.0,.24,.21)*through*light*sunLight;

      // Mirror real rocks, trees and sky, broken up by the two ripple scales.
      // Reflector includes its own rotation and translation in this matrix.
      vec4 projected=mirrorMatrix*vec4(p.x,-p.y,0.,1.);
      vec2 uv=projected.xy/max(.01,projected.w)+perturb*aspect*.135;
      float border=min(min(uv.x,uv.y),min(1.-uv.x,1.-uv.y));
      vec3 sky=mix(mist,skyLight*vec3(.085,.42,.86),smoothstep(.08,.75,ray.y));
      vec3 env=texture2D(reflectedScene,uv).rgb;
      env=mix(sky,min(env,vec3(1.3))*vec3(.54,.87,1.),mirrorStrength*smoothstep(.0,.05,border));
      float fresnel=.048+.56*pow(1.-facing,4.35);
      fresnel+=.22*(1.-smoothstep(.0,.27,env.g));
      water=mix(water,env,fresnel);

      // Thin islands, then a smaller lace web and independent bubble trails.
      // The centre of each band is denser than either dissolving edge.
      vec2 curls=swell.rg*.105+chop.gr*.043;
      vec2 wash=p-drift*.3+.15*normal.xz;
      vec3 pools=texture2D(foamMap,wash*.32+curls).rgb;
      vec3 lace=texture2D(foamMap,(p+drift*.14)*.59-curls*.59).rgb;
      float patches=texture2D(grain,wash*.344+curls*.34).b;
      float fringe=1.-smoothstep(.024,.158,depth+.093*(patches-.5));
      float windward=dot(normal.xz,dir);
      float cap=smoothstep(.165,.405,elev+.08*breeze+.16*windward);
      float foam=max(field.b*.83,fringe*(.29+.48*breeze));
      foam=max(foam,cap*(.37+.23*breeze)*smoothstep(.68,1.8,depth));
      float film=foam+patches*.39+swell.b*.14;
      float body=smoothstep(.94,1.01,film+.19*pools.r+.084*lace.g);
      float net=smoothstep(.86,.95,film+.34*pools.r+.12*lace.r)*pools.r;
      float beads=max(lace.b,pools.b)*smoothstep(.44,.8,film);
      float froth=max(max(body,.78*net),beads);
      float under=smoothstep(.62,.95,film+.25*lace.g)*.43;
      vec3 foamLight=vec3(.25,.36,.44)*skyLight+sunLight*(.46+.39*light+.32*(1.-skyLight));
      water=mix(water,vec3(.18,.73,.77)*foamLight,under);
      water=mix(water,vec3(.91,.995,1.)*foamLight,froth);

      // Reflected discs and a wider halo, only on facets facing each light.
      float spec=max(.0,dot(ray,sunDir));
      float glitter=pow(spec,165.)*.32+pow(spec,1260.)*2.45;
      // Sparkle on small wavelets crossing the sun path. Each luminous
      // point has a tight core and a weaker halo, with no screen-space grid.
      vec2 grid=(p-drift*.53)*3.3+swell.rg*.43;
      vec2 hash=fract(sin(floor(grid)*mat2(31.3,17.1,19.5,53.8))*15487.8);
      vec2 delta=fract(grid)-(.15+.7*hash);
      float focus=pow(spec,17.);
      float variation=fract(hash.x*37.+hash.y*23.);
      float twinkle=smoothstep(.29,.94,focus+chop.b*.77)*smoothstep(.51,.89,variation);
      float r2=dot(delta,delta)/clamp(.092*dist,.58,1.65);
      float sparkle=(3.8*exp(-r2*196.)+.69*exp(-r2*38.))*twinkle;
      vec3 glintColor=sunLight*(1.+1.78*(1.-skyLight.g));
      water+=glintColor*(glitter+sparkle)*(.7+.3*light)*(1.-.91*froth)*smoothstep(.0,.14,depth);
      vec3 ember=fire.xyz-worldPos;
      float hot=max(0.,dot(ray,normalize(ember)));
      water+=vec3(1.,.32,.035)*fire.w*(.14+pow(hot,32.)*3.)/(1.+dot(ember,ember));
      water=mix(water,mist,smoothstep(20.,72.,dist)*.31);
      gl_FragColor=vec4(water,1.);
      #include <colorspace_fragment>
    }`,
  });
  const lake = new T.Mesh(geo, material);
  lake.renderOrder = -2;
  ocean.add(lake);
  captureCoast(lake, ocean);
  const updateBreakers = breakers(ocean, material.uniforms);
  const updateSpray = spray(ocean, material.uniforms);
  const updateSplashes = createSplashes(ocean, material.uniforms);
  const update = (sim) => {
    const { waves, foam, wet } = sim.surf;
    const boat = sim.boat;
    material.uniforms.dryHull.value = boat ? T.MathUtils.smoothstep(boat.up.y, 0.15, 0.82) : 0;
    if (boat) material.uniforms.worldToBoat.value.makeRotationFromQuaternion(boat.rotation)
      .setPosition(boat.center).invert();
    const pit = sim.brazier.center;
    material.uniforms.fire.value.set(pit.x, pit.y + 0.72, pit.z, sim.brazier.intensity);
    material.uniforms.clock.value = sim.time;
    material.uniforms.season.value = sim.season === 'Late summer' ? 0 : sim.season === 'Autumn' ? 1 : 2;
    material.uniforms.wind.value.set(waves.breeze.x, waves.breeze.z);
    material.uniforms.drift.value.set(waves.drift.x, waves.drift.z);
    for (let i = 0; i < bed.length; i++) {
      bytes[i * 4] = Math.round(127.5 + (waves.height[i] - SEA) * 159.375);
      bytes[i * 4 + 2] = foam[i] * 255;
      bytes[i * 4 + 3] = Math.round(127.5 + (wet[i] - SEA) * 159.375);
    }
    map.needsUpdate = true;
    updateBreakers(waves);
    updateSplashes(sim.surf.splashes);
    updateSpray(sim.surf.drops);
  };
  update.light = (sky) => {
    material.uniforms.sunDir.value.copy(sun.position).sub(sun.target.position).normalize();
    material.uniforms.sunLight.value.copy(sun.color).multiplyScalar(sun.intensity / 2.36);
    material.uniforms.skyLight.value.setHex(sky.fill);
  };
  material.uniforms.season = { value: 0 };
  update.wet = (mat, terrain) => wetShore(mat, material.uniforms, terrain);
  return update;
}
