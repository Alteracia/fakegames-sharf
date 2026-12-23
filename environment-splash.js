import * as T from 'three';
import { LOBES, MAX_SPLASHES } from './environment-surf.js';

// Sweep a rounded cross section along each rising jet. Neighbouring bases
// overlap into a continuous mass, then thin and separate at the curled lip.
// Both the axis and the cross section are in world space, even when paused.
export function createSplashes(group, uniforms) {
  const geo = new T.InstancedBufferGeometry();
  const sides = 14, rows = 20;
  const rings = [], indices = [];
  for (let j = 0; j <= rows; j++) {
    for (let i = 0; i < sides; i++) {
      const a = i * 2 * Math.PI / sides;
      rings.push(Math.cos(a), Math.sin(a), j / rows);
      if (!j) continue;
      const p = j * sides + i, q = j * sides + (i + 1) % sides;
      indices.push(p - sides, p, q, p - sides, q, q - sides);
    }
  }
  geo.setIndex(indices);
  geo.setAttribute('position', new T.Float32BufferAttribute(rings, 3));
  function buffer(name, size = 4) {
    const attr = new T.InstancedBufferAttribute(new Float32Array(size * MAX_SPLASHES * LOBES), size);
    geo.setAttribute(name, attr.setUsage(T.DynamicDrawUsage));
    return attr;
  }
  const roots = buffer('root'), tips = buffer('tip'), axes = buffer('axis'), heights = buffer('lift', 1);
  const mat = new T.ShaderMaterial({
    uniforms,
    transparent: true,
    side: T.DoubleSide,
    forceSinglePass: true,
    vertexShader: `
      attribute vec4 root, tip, axis;
      attribute float lift;
      varying vec3 worldPos, facing;
      varying vec3 layer;
      varying vec2 uvFan;

      void main() {
        float t=root.w, w=tip.w, phase=axis.z, split=axis.w;
        float u=position.z;
        float release=smoothstep(split,split+.28,t);
        float rise=smoothstep(.0,.32,t);
        float land=smoothstep(.58,1.,t);
        vec3 outward=vec3(axis.x,0.,axis.y);
        vec3 along=vec3(-axis.y,0.,axis.x);
        vec3 up=vec3(.0,1.,.0);
        // The middle of the jet keeps rising after its lip turns over.
        // Pull the broken neck back as the free beads continue in flight.
        vec3 base=root.xyz;
        vec3 delta=tip.xyz-base;
        float bow=lift*rise*(1.-land);
        vec3 a=base+delta*.16+up*(delta.y*.37+bow*.09)-outward*bow*.14;
        vec3 b=base+delta*.56+up*(delta.y*.43+bow*(.05+.81*smoothstep(.17,.55,t)));
        b+=along*w*(.73*sin(phase+3.*t))*rise-outward*bow*.12;
        vec3 end=tip.xyz;
        float v=u*(1.-release*.5);
        float f=1.-v;
        vec3 spine=f*f*f*base+3.*f*v*(f*a+v*b)+v*v*v*end;
        vec3 tangent=normalize(f*f*(a-base)+2.*v*f*(b-a)+v*v*(end-b)+up*.0001);
        vec3 across=normalize(cross(tangent,along));
        vec3 side=cross(across,tangent);
        // Flatten at the seam, roll a thicker bead along the free edge.
        float ridge=sin(phase+u*11.-t*6.);
        float lip=smoothstep(.77,.94,u);
        float pinch=1.-smoothstep(.72,.93,u)*smoothstep(split-.12,split+.035,t);
        float taper=(1.-.86*u+.11*ridge+lip*.09)*sqrt(1.-smoothstep(.91,1.,u));
        taper*=sqrt(smoothstep(.0,.11,u));
        taper*=.68+.32*pinch;
        float radius=w*taper*smoothstep(.0,.09,t)*(1.-smoothstep(.56,1.,t)*.49);
        float thickness=.37+.23*lip+.12*cos(u*10.+phase-t*5.);
        float x=position.x, y=position.y;
        vec3 offset=side*x+across*(y*thickness+.36*x*x+.14*ridge);
        offset+=tangent*(.38*x*ridge+.14*sin(phase+5.*x))*rise*smoothstep(.08,.38,u);
        offset*=1.+.18*sin(5.*x+phase+u*8.-5.*t);
        worldPos=spine+offset*radius;
        facing=normalize(side*(x-.42*x*y/thickness)+across*y/thickness+
                         tangent*(.22+lip*.75+smoothstep(.91,1.,u)*3.));
        layer=vec3(u,t,release);
        uvFan=vec2(x*.26+phase,u*.33-t*.45);
        gl_Position=projectionMatrix*viewMatrix*vec4(worldPos,1.);
      }`,
    fragmentShader: `
      uniform vec3 sunDir, sunLight, skyLight;
      uniform sampler2D foamMap,ripples;
      varying vec3 worldPos, facing;
      varying vec3 layer;
      varying vec2 uvFan;

      void main() {
        float u=layer.x, t=layer.y, release=layer.z;
        vec3 web=texture2D(foamMap,uvFan).rgb;
        vec3 ripple=texture2D(ripples,uvFan*.87).rgb-.5;
        float tear=smoothstep(.01,.94,release)*smoothstep(.08,.81,u);
        tear+=.26*smoothstep(.38,.72,u)*smoothstep(.15,.43,t);
        if(tear>.21+.45*web.r+.16*web.g+.14*ripple.b) discard;
        vec3 N=normalize(facing+.26*ripple);
        vec3 eye=normalize(cameraPosition-worldPos);
        vec3 ray=reflect(-eye,N);
        float rim=pow(1.-min(1.,abs(dot(N,eye))),2.2);
        float sun=max(0.,dot(ray,sunDir));
        float light=dot(N,sunDir)*.5+.5;
        float glow=clamp(.24+.27*N.y+.38*light+.28*u+.25*ripple.b,.0,1.);
        vec3 tint=mix(vec3(.004,.133,.255),vec3(.008,.66,.68),glow);
        tint=mix(tint,vec3(.28,.92,.99),smoothstep(.64,.73,glow)*.72+.23*rim);
        tint*=skyLight*.59+sunLight*(.28+.32*light);
        float cap=smoothstep(.62,.95,u)+.72*rim+.34*web.r+.13*web.g+.21*ripple.b;
        cap+=.23*smoothstep(.06,.32,ripple.r)+.19*pow(abs(N.y),5.);
        cap+=.42*(1.-smoothstep(.04,.39,u))+.28*release;
        float white=max(smoothstep(.58,.68,cap),web.b*.72);
        vec3 froth=vec3(.86,.985,1.)*(skyLight*.47+sunLight*(.23+.32*light));
        vec3 col=mix(tint,froth,white)+sunLight*(pow(sun,48.)*.66+.1*rim);
        float alpha=(.76+.22*white)*(1.-smoothstep(.68,.96,t));
        if(alpha<.04) discard;
        gl_FragColor=vec4(col,alpha);
        #include <colorspace_fragment>
      }`,
  });
  const mesh = new T.Mesh(geo, mat);
  mesh.frustumCulled = false;
  mesh.renderOrder = 0;
  group.add(mesh);
  return (list) => {
    let n = 0;
    for (const s of list) {
      for (const l of s.lobes) {
        if (l.t <= 0 || l.t >= 1) continue;
        roots.setXYZW(n, l.root.x, l.root.y, l.root.z, l.t);
        tips.setXYZW(n, l.tip.x, l.tip.y, l.tip.z, l.width);
        axes.setXYZW(n, l.dx, l.dz, l.phase, l.split);
        heights.setX(n++, l.h);
      }
    }
    geo.instanceCount = n;
    for (const attr of [roots, tips, axes, heights]) {
      attr.clearUpdateRanges();
      if (n) attr.addUpdateRange(0, n * attr.itemSize);
      attr.needsUpdate = true;
    }
  };
}
