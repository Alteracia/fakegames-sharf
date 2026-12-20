import * as T from 'three';
import { clamp, lerp, dir } from './simulation.js';
import { surfaces, meadowAt, below, up, trunk } from './terrain.js';

const TAU = Math.PI * 2;
const V = T.Vector3;
function seeded(seed) {
  return () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
}
const colour = (hex) => new T.Color(hex);
const noiseGLSL = `
uniform sampler2D noiseMap;
float noise(vec2 p){return texture2D(noiseMap,p/256.).r;}
float fbm(vec2 p){
  float n=.5*noise(p);
  n+=.25*noise(p*2.08+32.32);
  n+=.14*noise(p*4.05-57.42);
  n+=.07*noise(p*8.15+11.17);
  n+=.04*noise(p*16.8);
  return n;
}
`;

function textureNoise(random) {
  const pixels = Uint8Array.from({ length: 256 * 256 }, () => random() * 256);
  const t = new T.DataTexture(pixels, 256, 256, T.RedFormat);
  t.wrapS = t.wrapT = T.RepeatWrapping;
  t.magFilter = T.LinearFilter;
  t.minFilter = T.LinearMipMapLinearFilter;
  t.generateMipmaps = true;
  t.needsUpdate = true;
  return t;
}

function sky(scene, uniforms) {
  const mat = new T.ShaderMaterial({
    uniforms,
    side: T.BackSide,
    depthWrite: false,
    vertexShader: `
      varying vec3 v;
      void main(){
        v=position;
        gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
      }`,
    fragmentShader:
      noiseGLSL +
      `
    varying vec3 v;
    uniform vec2 scroll;
    void main(){
      vec3 d=normalize(v);
      float y=max(.0,d.y);
      float sun=clamp(dot(d,normalize(vec3(.62,.27,-.63))),0.,1.);
      vec2 uv=d.xz/(y+.095)*1.6-scroll*.00075;
      float air=fbm(uv);
      float mist=fbm(uv*1.65-air*1.38);
      vec3 blue=mix(vec3(.63,.775,.82),vec3(.105,.282,.421),smoothstep(.0,.54,y));
      vec3 cloud=mix(vec3(.46,.59,.65),vec3(1.,.96,.86),smoothstep(.28,.64,air+.37*y));
      vec3 c=mix(blue,cloud,.88*smoothstep(.35,.68,mist));
      c=mix(vec3(.78,.826,.8),c,smoothstep(.01,.21,y));
      c+=vec3(.33,.22,.11)*pow(sun,9.)+vec3(.64,.59,.44)*pow(sun,56.);
      gl_FragColor=vec4(c,1.);
      #include <colorspace_fragment>
    }`,
  });
  const mesh = new T.Mesh(new T.SphereGeometry(160, 48, 20), mat);
  mesh.renderOrder = -5;
  scene.add(mesh);
  return mesh;
}

// Irregular ridgelines with folded faces, scree and high snow fields.
function ridges(scene, random) {
  const group = new T.Group();
  scene.add(group);
  const vertices = [],
    colors = [];
  const point = (p, c) => {
    vertices.push(...p);
    colors.push(c.r, c.g, c.b);
  };
  const triangle = (a, b, c, shade) => {
    point(a, shade);
    point(b, shade);
    point(c, shade);
  };
  const faces = [
    [103, 4, 27, 0x547b95, 0x8eabbc],
    [77, 2, 14, 0x436f83, 0x61899e],
    [49, 0, 6, 0x294654, 0x395c68],
    [32, -1, 3, 0x273f3e, 0x3f5b5f],
  ];
  for (const [index, [radius, low, high, dark, bright]] of faces.entries()) {
    const n = 448,
      layers = 12;
    const steps = Array.from({ length: n }, () => random() - 0.5);
    const randAt = (i) => steps[(i + n) % n];
    const row = [];
    for (let i = 0; i < n; i++) {
      const a = (i * TAU) / n + index * 2;
      const shape =
        0.42 +
        0.195 * Math.sin(5 * a + 2) +
        0.152 * Math.sin(11 * a) +
        0.11 * Math.sin(19 * a + 0.6) +
        0.06 * Math.sin(37 * a) +
        0.026 * Math.cos(81 * a) +
        0.044 * randAt(i);
      const h = low + (high - low) * shape;
      const spine = 3 * Math.cos(a * 26) + 1.2 * Math.sin(a * 50) + 2.5 * randAt(i);
      row[i] = [];
      for (let j = 0; j <= layers; j++) {
        const t = j / layers;
        const phi = (i * TAU) / n + 0.046 * Math.sin(a * 9 + 2.2 * t) * t;
        const dist = radius + spine + Math.sin(8 * a) * 5 - 14 * t + (random() - 0.5) * t;
        const y = lerp(h, -6, t) + t * (1 - t) * 1.8 * randAt(i);
        row[i].push([Math.sin(phi) * dist, y, Math.cos(phi) * dist]);
      }
    }
    const base = colour(dark),
      lit = colour(bright),
      fog = colour(0xb7ccd2);
    const tint = (p, rock) => rock.clone().lerp(fog, 0.69 * smooth(0, 1, 1 - p[1] / (high * 0.88)));
    for (let i = 0; i < n; i++) {
      const next = row[(i + 1) % n];
      for (let j = 0; j < layers; j++) {
        const a = row[i][j],
          b = next[j],
          c = row[i][j + 1],
          d = next[j + 1];
        const shade = clamp(
          (a[1] - b[1]) * 0.26 + 0.45 + Math.sin(i * 0.1) * 0.18 + 0.16 * randAt(i + j),
          0,
          1
        );
        const rock = base.clone().lerp(lit, shade);
        if (!index) {
          const snow = clamp((a[1] - 11 + 2 * Math.cos(i * 0.32) - 2.4 * random() + shade * 4) / 2.3, 0, 1);
          rock.lerp(colour(0xfaf8f1), snow * (0.56 + 0.4 * shade));
        }
        point(a, tint(a, rock));
        point(b, tint(b, rock));
        point(c, tint(c, rock));
        rock.multiplyScalar(0.955 + random() * 0.08);
        point(c, tint(c, rock));
        point(b, tint(b, rock));
        point(d, tint(d, rock));
      }
    }
  }
  // Pine silhouettes break up the tree line.
  for (let i = 0; i < 3200; i++) {
    const a = TAU * random(),
      r = 17 + random() * 14;
    const x = r * Math.sin(a),
      z = r * Math.cos(a);
    const h = (0.53 + random() ** 3 * 2.35) * (0.73 + 0.34 * Math.sin(a * 12) + 0.24 * Math.sin(a * 7));
    const base = -0.12 - 0.13 * Math.cos(a * 14);
    const c = colour(0x1d3d41).lerp(colour(0x809291), 0.24 * random() + 0.036 * (r - 17));
    for (let j = 0; j < 6; j++) {
      const w = h * (0.155 - j * 0.021) * (0.85 + 0.28 * random());
      const y = base + h * (0.02 + j * 0.155);
      triangle(
        [x + w * Math.cos(a), y, z - w * Math.sin(a)],
        [x - w * Math.cos(a), y, z + w * Math.sin(a)],
        [x, y + h * (0.34 - 0.028 * j), z],
        c
      );
    }
  }
  const geo = new T.BufferGeometry();
  geo.setAttribute('position', new T.Float32BufferAttribute(vertices, 3));
  geo.setAttribute('color', new T.Float32BufferAttribute(colors, 3));
  group.add(new T.Mesh(geo, new T.MeshBasicMaterial({ side: T.DoubleSide, vertexColors: true })));
  return group;
}
function smooth(a, b, x) {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
}

function courseMeshes(scene, ground, uniforms) {
  const course = new T.Group();
  scene.add(course);
  const rock = new T.MeshStandardMaterial({ roughness: 1, flatShading: true });
  const bark = rock.clone(),
    cut = rock.clone();
  for (const mat of [rock, bark, cut]) {
    mat.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, uniforms);
      shader.vertexShader =
        'varying vec3 pWorld;\n' +
        shader.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\npWorld = position;');
      shader.fragmentShader =
        'varying vec3 pWorld;\n' +
        noiseGLSL +
        shader.fragmentShader.replace(
          '#include <color_fragment>',
          '#include <color_fragment>\n' +
            (mat === rock
              ? `
          vec2 strata=vec2(pWorld.x+pWorld.z*.81,pWorld.y*1.6+pWorld.z*.46);
          strata.y+=.23*fbm(strata*2.);
          float grain=fbm(strata*4.)+.18*noise(strata*136.);
          float seams=smoothstep(.43,.58,fbm(strata*vec2(4.,24.)));
          vec3 slate=mix(vec3(.061,.053,.041),vec3(.29,.26,.23),grain);
          diffuseColor.rgb=slate*(.68+.37*seams+.17*noise(strata*40.));
        `
              : mat === bark
                ? `
          vec2 uv=vec2(atan(pWorld.x,pWorld.y+${-trunk.y})*6.,pWorld.z*1.9);
          uv.x+=.45*noise(uv*.52);
          float wood=fbm(uv)+.19*noise(uv*vec2(8.,3.))+.09*noise(pWorld.xz*113.);
          float ridges=smoothstep(.37,.53,wood);
          vec3 bark=mix(vec3(.043,.021,.014),vec3(.29,.145,.063),wood*ridges);
          float moss=smoothstep(.63,.78,fbm(pWorld.xz*4.))*smoothstep(-.16,.045,pWorld.y);
          diffuseColor.rgb=mix(bark,vec3(.11,.12,.038),moss)*(.74+.4*noise(uv*25.));
        `
                : `
          vec2 wood=pWorld.xy+vec2(.014,${-trunk.y});
          float r=length(wood)+.006*fbm(wood*40.);
          float rings=sin(r*390.+.5*sin(r*90.));
          diffuseColor.rgb=mix(vec3(.5,.263,.105),vec3(.19,.084,.027),
            .18+.14*rings+.16*noise(wood*150.)+.5*smoothstep(.17,.198,r));
        `)
        );
    };
    mat.customProgramCacheKey = () => mat.uuid;
  }
  for (const [id, faces] of surfaces) {
    const material =
      id === 'meadow' || id === 'bluff' ? ground : id === 'log' ? bark : id === 'cut' ? cut : rock;
    const buffer = [];
    for (const { a, b, c } of faces) for (const p of [a, b, c]) buffer.push(p.x, p.y, p.z);
    const geometry = new T.BufferGeometry();
    geometry.setAttribute('position', new T.Float32BufferAttribute(buffer, 3));
    geometry.computeVertexNormals();
    const mesh = new T.Mesh(geometry, material);
    mesh.castShadow = id !== 'meadow';
    mesh.receiveShadow = true;
    course.add(mesh);
  }
  return course;
}

function meadow(scene, uniforms, random) {
  const ground = new T.MeshStandardMaterial({ roughness: 1 });
  ground.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader =
      'varying vec3 terrain;\n' +
      shader.vertexShader.replace(
        '#include <worldpos_vertex>',
        '#include <worldpos_vertex>\nterrain=(modelMatrix*vec4(transformed,1.)).xyz;'
      );
    shader.fragmentShader =
      'varying vec3 terrain;\n' +
      noiseGLSL +
      shader.fragmentShader.replace(
        '#include <color_fragment>',
        `
      vec2 p=terrain.xz;
      float soil=fbm(p*2.9);
      float fleck=noise(p*123.)-.5;
      float cover=smoothstep(.36,.67,fbm(p*.78)+.35*(soil-.5));
      vec3 dirt=mix(vec3(.065,.043,.028),vec3(.32,.23,.145),soil);
      vec3 moss=mix(vec3(.031,.064,.043),vec3(.163,.158,.048),soil);
      diffuseColor.rgb=mix(dirt,moss,cover)*(.79+.53*noise(p*35.)+.32*fleck);
    `
      );
  };
  const plane = new T.Mesh(new T.PlaneGeometry(50, 50).rotateX(-Math.PI * 0.5), ground);
  plane.receiveShadow = true;
  scene.add(plane);
  const course = courseMeshes(scene, ground, uniforms);
  const heights = new Float32Array(89 * 105);
  for (let j = 0; j <= 104; j++)
    for (let i = 0; i <= 88; i++) heights[j * 89 + i] = meadowAt(i / 4 - 11, j / 4 - 10).y;
  const heightMap = new T.DataTexture(heights, 89, 105, T.RedFormat, T.FloatType);
  heightMap.needsUpdate = true;
  // One instanced draw for all the bending blades. Positions wrap on a world
  // grid so texture, seed heads and grass move past at the same speed.
  const g = new T.InstancedBufferGeometry();
  const verts = [-1, 0, 0, 1, 0, 0, -0.7, 0.54, 0, 0.7, 0.54, 0, 0, 1, 0];
  g.setAttribute('position', new T.Float32BufferAttribute(verts, 3));
  g.setIndex([0, 1, 2, 2, 1, 3, 2, 3, 4]);
  const blades = [];
  for (let i = 0; i < 6700; i++) {
    const x = (random() - 0.5) * 21,
      z = (random() - 0.5) * 21;
    const height = 0.18 + random() * 0.31;
    for (let j = 0; j < 6; j++) {
      blades.push(
        x + (random() - 0.5) * 0.24,
        z + (random() - 0.5) * 0.24,
        height * (0.45 + random() * 0.67),
        random()
      );
    }
  }
  g.setAttribute('blade', new T.InstancedBufferAttribute(new Float32Array(blades), 4));
  const grass = new T.Mesh(
    g,
    new T.ShaderMaterial({
      uniforms: { ...uniforms, heightMap: { value: heightMap } },
      side: T.DoubleSide,
      vertexShader:
        noiseGLSL +
        `
      attribute vec4 blade;
      uniform sampler2D heightMap;
      uniform bool course;
      float surface(vec2 p){
        if(!course) return 0.;
        if(p.x>=4. && p.x<11. && p.y>=-8. && p.y<3.) {
          float edge=smoothstep(4.,6.375,p.x)*(1.-smoothstep(8.5,10.875,p.x));
          return edge*smoothstep(-8.,-2.,p.y)*(1.32+.12*(1.-edge)*sin(4.*p.x+p.y));
        }
        vec2 uv=clamp((p+vec2(11.,10.))*4.,vec2(0.),vec2(88.,104.));
        ivec2 ij=ivec2(min(uv,vec2(87.,103.)));
        vec2 f=uv-vec2(ij);
        float a=texelFetch(heightMap,ij,0).r;
        float b=texelFetch(heightMap,ij+ivec2(1),0).r;
        float c=texelFetch(heightMap,ij+(f.x>f.y?ivec2(1,0):ivec2(0,1)),0).r;
        return a*(1.-max(f.x,f.y))+b*min(f.x,f.y)+c*abs(f.x-f.y);
      }
      uniform vec2 center, wind,scroll;
      uniform float time;
      varying vec3 col;
      void main(){
        vec2 o=mod(blade.xy-center+10.5,21.)-10.5;
        vec2 p=center+o;
        float t=position.y;
        float d=length(o);
        float density=noise(p*.81)+.2*noise(p*2.1);
        float cover=course ? smoothstep(1.02,2.38,d) : smoothstep(.72,1.95,d);
        float h=blade.z*(.035+.965*cover)*(.24+.93*smoothstep(.28,.83,density));
        h*=1.-smoothstep(8.,10.4,d);
        float phi=blade.w*6.283;
        vec2 spin=vec2(sin(phi),cos(phi));
        float w=length(wind);
        float pulse=noise(p*.72-scroll*.12);
        vec2 bend=(wind/(10.+w))*(.8+pulse*.77)+.12*sin(2.*time+phi+p.x*4.);
        vec2 pos=p+(spin*(.025+blade.w*.045)+h*bend)*t*t;
        pos+=vec2(spin.y,-spin.x)*position.x*min(.014,h*.087);
        vec3 world=vec3(pos.x,surface(p)+h*t*(1.-.39*length(bend))-.006,pos.y);
        vec3 root=mix(vec3(.031,.043,.012),vec3(.092,.066,.013),blade.w);
        vec3 tip=mix(vec3(.34,.281,.036),vec3(1.,.61,.156),blade.w);
        col=mix(root,tip,t)*(.69+.40*pulse+.12*spin.x);
        col=mix(col,vec3(.37,.431,.402),smoothstep(2.,18.,d)*.78);
        gl_Position=projectionMatrix*viewMatrix*vec4(world,1.);
      }`,
      fragmentShader: `
      varying vec3 col;
      void main(){
        gl_FragColor=vec4(col,1.);
        #include <colorspace_fragment>
      }`,
    })
  );
  grass.frustumCulled = false;
  scene.add(grass);
  // Small outcrops and loose stones.
  const stones = new T.InstancedMesh(
    new T.DodecahedronGeometry(1, 0),
    new T.MeshStandardMaterial({ roughness: 1, flatShading: true }),
    660
  );
  const piece = new T.Object3D();
  const rocks = [];
  for (let i = 0; i < stones.count; i++) {
    const small = i < 460;
    const size = small ? 0.009 + random() ** 3 * 0.035 : 0.09 + random() ** 4 * 0.52;
    const range = small ? 8 : 33;
    rocks.push({ x: random() * range, z: random() * range, size, range, yaw: random() * TAU });
    stones.setColorAt(i, colour(0x394244).lerp(colour(0x998365), random()));
  }
  stones.frustumCulled = false;
  stones.receiveShadow = true;
  scene.add(stones);
  return (center) => {
    course.visible = uniforms.course.value;
    plane.visible = !course.visible;
    plane.position.copy(center).setY(0);
    for (let i = 0; i < rocks.length; i++) {
      const { x, z, size, range, yaw } = rocks[i];
      const px = x - Math.round((x - center.x) / range) * range;
      const pz = z - Math.round((z - center.z) / range) * range;
      const d = Math.hypot(center.x - px, center.z - pz);
      const f = size < 0.08 ? 1 : course.visible ? 0 : smooth(2, 5, d) * (1 - smooth(13, 16, d));
      piece.position.set(px, (course.visible ? meadowAt(px, pz).y : 0) - 0.1 * size, pz);
      piece.rotation.set(0.05 + yaw * 0.082, yaw, 0.12);
      piece.scale.set(size * 1.34, size * 0.69, size).multiplyScalar(f);
      piece.updateMatrix();
      stones.setMatrixAt(i, piece.matrix);
    }
    stones.instanceMatrix.needsUpdate = true;
  };
}

function windMarks(scene, uniforms, random) {
  const pts = [],
    leaves = [];
  for (let i = 0; i < 76; i++) {
    const x = random(),
      y = random(),
      z = random(),
      a = random();
    for (let j = 0; j < 12; j++) {
      for (const [k, side] of [
        [j, -1],
        [j + 1, -1],
        [j, 1],
        [j, 1],
        [j + 1, -1],
        [j + 1, 1],
      ])
        pts.push(x, y, z, a, k / 12, side);
    }
  }
  for (let i = 0; i < 230; i++) leaves.push(random(), random(), random(), random(), 0, 0);
  for (const [data, leaf] of [
    [pts, false],
    [leaves, true],
  ]) {
    const g = new T.BufferGeometry();
    const buf = new T.InterleavedBuffer(new Float32Array(data), 6);
    g.setAttribute('position', new T.InterleavedBufferAttribute(buf, 3, 0));
    g.setAttribute('param', new T.InterleavedBufferAttribute(buf, 3, 3));
    const mat = new T.ShaderMaterial({
      uniforms,
      transparent: true,
      side: T.DoubleSide,
      depthWrite: false,
      defines: leaf ? { SEED: 1 } : {},
      vertexShader: `
      attribute vec3 param;
      uniform vec2 center,scroll,wind;
      uniform float time;
      varying float opacity;
      varying float hue;
      void main(){
        float speed=length(wind),r=param.x;
        vec2 heading=wind/max(speed,.01);
        vec2 v=mod(position.xz*12.+scroll*(.22+.24*r)-center+6.,12.)-6.;
        float t=param.y;
        float y=.11+position.y*3.2;
        opacity=smoothstep(.4,6.,speed)*(1.-smoothstep(3.,6.,length(v)));
        hue=r;
        #ifdef SEED
          y+=.16*sin(time*3.+r*41.)+.08*cos(v.x*1.8);
          opacity*=.24+.64*r;
        #else
          v+=heading*(t-.5)*(.85+2.65*r);
          y+=.062*sin(t*4.+r*35.+time*1.8)+param.z*.0046*sin(3.14159*t);
          opacity*=sin(3.14159*t)*(.12+.26*r)*smoothstep(.72,1.55,length(v));
        #endif
        vec4 mv=viewMatrix*vec4(center.x+v.x,y,center.y+v.y,1.);
        gl_Position=projectionMatrix*mv;
        gl_PointSize=clamp((6.+19.*r)/-mv.z,1.,10.);
      }`,
      fragmentShader: `
      varying float opacity,hue;
      void main(){
        #ifdef SEED
          vec2 uv=gl_PointCoord-.5;
          uv.y+=uv.x*(hue-.5)*2.;
          if(dot(uv*vec2(1.,2.8),uv*vec2(1.,2.8))>.25)discard;
          gl_FragColor=vec4(mix(vec3(.43,.23,.033),vec3(1.,.86,.47),hue),opacity);
        #else
          gl_FragColor=vec4(1.,.98,.86,opacity);
        #endif
        #include <colorspace_fragment>
      }`,
    });
    const mesh = leaf ? new T.Points(g, mat) : new T.Mesh(g, mat);
    mesh.frustumCulled = false;
    scene.add(mesh);
  }
}

function blob(scene) {
  const mat = new T.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: { amount: { value: 0.65 } },
    vertexShader: `varying vec2 st; void main(){st=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
    fragmentShader: `varying vec2 st;uniform float amount;
      void main(){gl_FragColor=vec4(.036,.024,.016,amount*pow(max(0.,1.-length(st-.5)*2.),2.));}`,
  });
  const disk = new T.Mesh(new T.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), mat);
  scene.add(disk);
  return disk;
}

// The directional shadow map has a bias wider than a fingertip. Add local
// contact shading on the actual palm and digits as they meet the floor.
function handShade(scene) {
  const disks = Array.from({ length: 6 }, () => blob(scene));
  const a = new V(),
    b = new V();
  return (hand, terrain) => {
    hand.wrist.getWorldPosition(a);
    if (a.y - (terrain ? below(a).y : 0) > 0.34) {
      for (const disk of disks) disk.visible = false;
      return;
    }
    for (let i = 0; i < disks.length; i++) {
      const disk = disks[i];
      const digit = hand.chains[i - 1];
      const root = i ? digit[0].bone : hand.wrist;
      const end = i ? digit[2].end : hand.chains[1][0].bone;
      root.getWorldPosition(a);
      end.getWorldPosition(b);
      disk.position.lerpVectors(a, b, 0.56);
      const hit = terrain ? below(disk.position) : null;
      const height = (a.y + b.y) * 0.5 - (hit?.y ?? 0);
      disk.visible = height < 0.125;
      if (!disk.visible) continue;
      disk.position.y = (hit?.y ?? 0) + 0.0005;
      disk.quaternion.setFromUnitVectors(up, hit?.normal ?? up);
      disk.rotateY(Math.atan2(b.x - a.x, b.z - a.z));
      disk.scale.set((i ? 0.043 : 0.16) + height, 1, i ? 0.174 : 0.275);
      disk.material.uniforms.amount.value = (i ? 0.51 : 0.8) * clamp(1 - (height - 0.014) / 0.11, 0, 1);
    }
  };
}

export function createWorld(scene) {
  const random = seeded(497);
  const u = {
    course: { value: false },
    noiseMap: { value: textureNoise(random) },
    wind: { value: new T.Vector2() },
    scroll: { value: new T.Vector2() },
    center: { value: new T.Vector2() },
    time: { value: 0 },
  };
  scene.background = colour(0xc9dce1);
  scene.fog = new T.FogExp2(0xc3d4d7, 0.0117);
  const dome = sky(scene, u);
  const hills = ridges(scene, random);
  const updateMeadow = meadow(scene, u, random);
  windMarks(scene, u, random);
  const skyLight = new T.HemisphereLight(0xfff9f0, 0xd7bba2, 1.68);
  const key = new T.DirectionalLight(0xffe6c4, 2.4);
  key.castShadow = true;
  key.shadow.mapSize.set(1024, 1024);
  Object.assign(key.shadow.camera, { left: -2.7, right: 2.7, top: 2.7, bottom: -2.7, near: 0.1, far: 18 });
  key.shadow.normalBias = 0.012;
  key.shadow.bias = -0.0003;
  key.shadow.radius = 3;
  const rim = new T.DirectionalLight(0xffe4bc, 1.45);
  rim.position.set(1, 1, -1);
  scene.add(key, key.target, rim, skyLight);
  const shade = blob(scene);
  shade.scale.set(1.35, 1, 1.12);
  const feet = [blob(scene), blob(scene)];
  const hands = [handShade(scene), handShade(scene)];
  return (s, rig, camera) => {
    const focus = rig.group.position;
    dome.position.copy(camera.position);
    hills.position.set(focus.x - 3 * Math.sin(focus.x / 18), 0, focus.z - 3 * Math.sin(focus.z / 18));
    key.position.copy(focus).add(new V(-4.3, 6, 2.4));
    key.target.position.copy(focus);
    u.time.value = s.time;
    u.wind.value.set(s.wind.x, s.wind.z);
    u.scroll.value.set(s.windTravel.x, s.windTravel.z);
    u.center.value.set(focus.x, focus.z);
    u.course.value = s.terrain;
    updateMeadow(focus);
    shade.position.copy(focus);
    const base = s.terrain ? below(focus) : null;
    shade.position.y = (base?.y ?? 0) + 0.003;
    shade.quaternion.setFromUnitVectors(up, base?.normal ?? up);
    shade.visible = base?.id !== 'log' && !rig.ground.doll;
    shade.material.uniforms.amount.value = 0.52;
    hands.forEach((draw, i) => draw(rig.hands[i], s.terrain));
    feet.forEach((disk, i) => {
      const f = rig.feet[i];
      disk.position.copy(f.ankle.getWorldPosition(new V())).addScaledVector(dir(f.footYaw), 0.04);
      const hit = s.terrain ? below(disk.position) : null;
      const height = disk.position.y - (hit?.y ?? 0);
      disk.position.y = (hit?.y ?? 0) + 0.004;
      disk.scale.set(0.36, 1, 0.54);
      disk.quaternion.setFromUnitVectors(up, hit?.normal ?? up);
      disk.rotateY(f.footYaw ?? 0);
      disk.material.uniforms.amount.value = clamp(0.89 - (height - 0.11) * 4, 0, 0.89);
    });
  };
}
