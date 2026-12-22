import * as T from 'three';
import { SEA, N, CELL, HALF, bed } from './environment-coast.js';
import { MAX_SPRAY } from './environment-surf.js';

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

function wetShore(material, uniforms) {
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
    uniform sampler2D surface,grain;
    uniform float count,cell,sea;
    ` +
      shader.fragmentShader.replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
      if(bankPos.y<sea+1.08) {
        vec2 uvBank=bankPos.xz/(cell*count)+.5;
        float stain=texture2D(surface,uvBank).a*1.6-.8+sea;
        vec2 stoneUV=bankPos.xz+bankPos.y*vec2(.36,.63);
        float noise=texture2D(grain,stoneUV*.83).b;
        float tide=1.-smoothstep(stain-.055,stain+.045,bankPos.y+.08*(noise-.55));
        float strata=texture2D(grain,stoneUV*vec2(.35,.76)).b;
        if(upFace>0.) {
          float algae=smoothstep(.35,.82,noise*.4+strata*.6+.32*upFace)*
                      (1.-smoothstep(.2,.82,abs(bankPos.y-sea-.14)));
          diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.18,.27,.078)*(.4+noise),algae*.83);
        }
        diffuseColor.rgb*=.71+.28*noise+.34*strata;
        diffuseColor.rgb*=mix(vec3(1.),vec3(.32,.44,.53),tide);
        roughnessFactor=mix(roughnessFactor,.24+.17*noise,tide);
      }`
      );
  };
}

// A dense white sheet separates into tapered droplets and a soft veil.
// Each billboard follows the same flight that transfers water on contact.
function spray(scene, grain) {
  const geo = new T.InstancedBufferGeometry();
  const quad = new T.PlaneGeometry(1, 1);
  geo.index = quad.index;
  geo.setAttribute('position', quad.attributes.position);
  geo.setAttribute('uv', quad.attributes.uv);
  const buffer = (name) => {
    const data = new T.InstancedBufferAttribute(new Float32Array(MAX_SPRAY * 4), 4);
    data.setUsage(T.DynamicDrawUsage);
    geo.setAttribute(name, data);
    return data;
  };
  const origins = buffer('origin'),
    speeds = buffer('speed');
  const mat = new T.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: { grain },
    vertexShader: `
      attribute vec4 origin,speed;
      varying vec2 coord;
      varying vec3 info;
      void main(){
        vec4 center=modelViewMatrix*vec4(origin.xyz,1.);
        vec2 vel=(modelViewMatrix*vec4(speed.xyz,0.)).xy;
        vec2 axis=normalize(vel+vec2(.0001,.0002));
        float age=origin.w, mist=step(speed.w,0.), radius=abs(speed.w);
        float sheet=1.-smoothstep(.0,.28,age);
        float width=radius*(.86+3.1*sheet);
        float len=width*(1.3+min(2.6,.24*length(vel)));
        vec2 size=mix(vec2(width,len),vec2(.27+age*.53,.37+age*.54),mist);
        center.xy+=mat2(axis.y,-axis.x,axis.x,axis.y)*(position.xy*size);
        coord=uv-.5;
        info=vec3(age,mist,radius);
        gl_Position=projectionMatrix*center;
      }`,
    fragmentShader: `
      uniform sampler2D grain;
      varying vec2 coord;
      varying vec3 info;
      void main(){
        float age=info.x, mist=info.y;
        float n=texture2D(grain,coord*.79+info.z*10.+age*.18).b-.5;
        float edge=length(coord*vec2(1.-coord.y*.58,1.))+.16*n;
        float drop=(1.-smoothstep(.29,.48,edge))*(1.-smoothstep(.35,1.16,age))*.92;
        float haze=(1.-smoothstep(.02,.53,edge))*(1.-smoothstep(.06,.83,age))*(.27+.29*n);
        float alpha=mix(drop,haze,mist);
        gl_FragColor=vec4(mix(vec3(.64,.9,.95),vec3(1.,.99,.91),.54+coord.y+n*.32),alpha);
        #include <colorspace_fragment>
      }`,
  });
  const mesh = new T.Mesh(geo, mat);
  mesh.frustumCulled = false;
  mesh.renderOrder = -1;
  scene.add(mesh);
  return (drops) => {
    geo.instanceCount = drops.length;
    for (let i = 0; i < drops.length; i++) {
      const { pos, vel, size, age, fine } = drops[i];
      origins.setXYZW(i, pos.x, pos.y, pos.z, age);
      speeds.setXYZW(i, vel.x, vel.y, vel.z, fine ? -size : size);
    }
    origins.needsUpdate = speeds.needsUpdate = true;
  };
}

export function createWater(scene) {
  const geo = new T.PlaneGeometry(2 * HALF, 2 * HALF, N - 1, N - 1).rotateX(-Math.PI / 2);
  const bytes = new Uint8Array(N * N * 4);
  const map = new T.DataTexture(bytes, N, N);
  map.minFilter = map.magFilter = T.LinearFilter;
  for (let i = 0; i < bed.length; i++) bytes[4 * i + 1] = T.MathUtils.clamp((bed[i] - SEA + 3) * 63, 0, 255);
  const material = new T.ShaderMaterial({
    uniforms: {
      surface: { value: map },
      sea: { value: SEA },
      cell: { value: CELL },
      count: { value: N },
      clock: { value: 0 },
      wind: { value: new T.Vector2() },
      grain: { value: grainTexture() },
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
    uniform sampler2D surface,grain;
    uniform float sea,clock;
    uniform vec2 wind,drift;
    varying vec3 worldPos;
    varying vec2 uv0;
    varying vec3 slope;
    void main(){
      vec4 f=texture2D(surface,uv0);
      float elev=worldPos.y-sea;
      float depth=elev+3.-f.g*255./63.;
      vec3 eye=normalize(cameraPosition-worldPos);
      float dist=length(cameraPosition-worldPos);
      float breeze=smoothstep(.0,26.,length(wind));
      vec2 dir=wind/max(length(wind),.01);
      vec2 p=worldPos.xz;
      vec2 ripple=p-drift;
      ripple+=dir*dot(ripple,dir)*.76;
      vec3 fleck=texture2D(grain,ripple*.195).rgb-.5;
      vec3 detail=texture2D(grain,(p-drift*.59)*.61+fleck.rg*.022).rgb-.5;
      vec2 wavelet=(fleck.rg+.63*detail.gr)*(.034+.25*breeze);
      vec3 normal=normalize(normalize(slope)+vec3(wavelet.x,0.,wavelet.y));
      float facing=clamp(dot(normal,eye),0.,1.);
      vec3 reflected=reflect(-eye,normal);
      vec3 sky=mix(vec3(.16,.42,.49),vec3(.95,.94,.79),smoothstep(.13,.25,reflected.y+fleck.b*.06));
      sky=mix(sky,vec3(.14,.55,.9),smoothstep(.24,.9,reflected.y));
      float fresnel=.055+.62*pow(1.-facing,3.);
      vec3 sun=normalize(vec3(-.86,.42,.32));
      float light=max(0.,dot(sun,reflected));
      float flash=pow(light,128.)*.16+smoothstep(.997,.9999,light)*1.16;
      float shallow=1.-smoothstep(.04,1.75,depth+.22*fleck.b);
      vec3 deep=mix(vec3(.008,.21,.33),vec3(.006,.079,.19),smoothstep(1.5,3.6,depth));
      vec3 water=mix(deep,vec3(.015,.53,.44),shallow);
      float glow=smoothstep(-.09,.32,elev+.08*fleck.b);
      water+=vec3(.014,.27,.25)*glow;
      water*=.79+.24*dot(normal,sun)+.26*fleck.b+.12*detail.b;
      water=mix(water,sky,fresnel)+flash*vec3(1.,.91,.69);

      // Broken, curling paint shapes. The coarse mask is transported by
      // the actual wash, finer edges undulate and dissolve independently.
      vec2 eddy=texture2D(grain,p*.31+clock*.03).rg-.5;
      vec2 wash=p-drift*.33+.17*normal.xz;
      float broad=texture2D(grain,wash*.62+eddy*.045).b;
      float grainy=texture2D(grain,p*1.75-vec2(clock*.14,0.)+eddy*.08).b;
      float paint=.68*broad+.32*grainy;
      float fringe=(1.-smoothstep(.0,.25,depth))*(.12+min(.42,breeze));
      float whitecap=smoothstep(.125,.34,elev+breeze*.07)*(.47+.25*breeze)*(.63+.6*broad);
      float coverage=max(f.b+fringe,whitecap)+.09*fleck.b;
      float shape=min(coverage,.74)+paint*1.07-.94;
      float lace=smoothstep(.0,.045,shape);
      float foam=max(lace,.5*smoothstep(-.21,.04,shape))*smoothstep(.0,.13,coverage);
      vec3 froth=mix(vec3(.39,.8,.82),vec3(.98,1.,.97),smoothstep(-.18,.15,shape)+.15*detail.b);
      water=mix(water,froth,foam);
      water=mix(water,vec3(.36,.64,.65),smoothstep(19.,61.,dist)*.66);
      float alpha=max(max(foam,.94*fresnel),mix(.29,1.,smoothstep(.0,.95,depth)));
      gl_FragColor=vec4(water,alpha);
      #include <colorspace_fragment>
    }`,
  });
  const lake = new T.Mesh(geo, material);
  lake.renderOrder = -2;
  scene.add(lake);
  const updateSpray = spray(scene, material.uniforms.grain);
  const update = (sim) => {
    const { waves, foam, wet } = sim.surf;
    material.uniforms.clock.value = sim.time;
    material.uniforms.wind.value.set(waves.breeze.x, waves.breeze.z);
    material.uniforms.drift.value.set(waves.drift.x, waves.drift.z);
    for (let i = 0; i < bed.length; i++) {
      bytes[i * 4] = Math.round(127.5 + (waves.height[i] - SEA) * 159.375);
      bytes[i * 4 + 2] = foam[i] * 255;
      bytes[i * 4 + 3] = Math.round(127.5 + (wet[i] - SEA) * 159.375);
    }
    map.needsUpdate = true;
    updateSpray(sim.surf.drops);
  };
  update.wet = (mat) => wetShore(mat, material.uniforms);
  return update;
}
