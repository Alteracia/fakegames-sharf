import * as T from 'three';
import { SHEET_COLUMNS, MAX_SPLASHES } from './environment-surf.js';

// A shared grid runs along the entire rock contour. The cross section goes
// up the back, rolls over the lip and returns down the front, enclosing water
// between the two skins. Adjacent columns share every vertex along the seam.
export function createSplashes(group, uniforms) {
  const geo = new T.InstancedBufferGeometry();
  const rows = 22;
  const vertices = [], indices = [];
  for (let j = 0; j <= rows * 2; j++) {
    const angle = j * Math.PI / rows;
    for (let i = 0; i < SHEET_COLUMNS; i++) {
      vertices.push(i, (1 - Math.cos(angle)) / 2, Math.sin(angle));
      if (!j || !i) continue;
      const b = j * SHEET_COLUMNS + i, a = b - SHEET_COLUMNS;
      indices.push(a - 1, a, b, a - 1, b, b - 1);
    }
  }
  geo.setIndex(indices);
  geo.setAttribute('position', new T.Float32BufferAttribute(vertices, 3));

  // Three texels per waterline sample. Rendering uses the same edge that
  // releases physical droplets, including during pause and frame stepping.
  const data = new Float32Array(SHEET_COLUMNS * 12 * MAX_SPLASHES);
  const curves = new T.DataTexture(data, SHEET_COLUMNS * 3, MAX_SPLASHES, T.RGBAFormat, T.FloatType);
  const material = new T.ShaderMaterial({
    uniforms: { ...uniforms, curves: { value: curves } },
    transparent: true,
    side: T.DoubleSide,
    forceSinglePass: true,
    vertexShader: `
      uniform highp sampler2D curves;
      varying vec3 worldPos, facing;
      varying vec4 layer;
      varying vec2 uvSheet;

      void main() {
        ivec2 at=ivec2(int(position.x)*3,gl_InstanceID);
        vec4 root=texelFetch(curves,at,0);
        vec4 tip=texelFetch(curves,at+ivec2(1,0),0);
        vec4 shape=texelFetch(curves,at+ivec2(2,0),0);
        float t=root.w, h=tip.w, split=shape.z, seed=shape.w;
        float u=position.x/float(textureSize(curves,0).x/3-1);
        float v=position.y, f=1.-v;
        float turn=smoothstep(.13,.63,t);
        float arch=4.*t*(1.-t)*h;
        vec3 outDir=vec3(shape.x,0.,shape.y);
        vec3 up=vec3(0.,1.,0.);
        vec3 delta=tip.xyz-root.xyz;
        vec3 lateral=vec3(delta.x,0.,delta.z);

        // A near-vertical run-up feeds a rolling overhang. Its leading edge
        // bends back under the crest, then both faces pour down together.
        vec3 a=root.xyz+up*arch*.96+lateral*.04-outDir*arch*.12;
        vec3 b=root.xyz+lateral*(.79+.56*turn)+up*arch*(1.17+.28*turn);
        b+=outDir*arch*(.53*turn-.105);
        vec3 spine=f*f*f*root.xyz+3.*f*v*(f*a+v*b)+v*v*v*tip.xyz;
        vec3 tangent=normalize(f*f*(a-root.xyz)+2.*v*f*(b-a)+v*v*(tip.xyz-b)+up*.0001);
        vec3 axis=vec3(-shape.y,0.,shape.x);
        vec3 n=normalize(cross(tangent,axis));
        float folds=sin(u*32.+seed*21.+t*4.+v*2.)+.56*sin(u*68.-t*8.+v*5.);
        float lip=smoothstep(.68,.95,v);
        float thickness=(.054+.024*folds+.037*lip)*min(1.,arch*2.7);
        float depth=position.z*thickness;
        worldPos=spine+n*(depth+arch*folds*.035*sin(v*3.14159));
        facing=n*position.z+tangent*(v*v*v*.49);
        layer=vec4(v,t,split,h);
        uvSheet=vec2(u*1.15+seed*3.,v*.49-t*.38);
        gl_Position=projectionMatrix*viewMatrix*vec4(worldPos,1.);
      }`,
    fragmentShader: `
      uniform vec3 sunDir, sunLight, skyLight;
      uniform sampler2D foamMap,ripples,grain;
      varying vec3 worldPos, facing;
      varying vec4 layer;
      varying vec2 uvSheet;

      void main() {
        float v=layer.x, t=layer.y, split=layer.z, h=layer.w;
        vec3 ripple=texture2D(ripples,uvSheet*.82).rgb-.5;
        vec2 p=uvSheet+.055*ripple.rg;
        vec3 pools=texture2D(foamMap,p*.85).rgb;
        vec3 fine=texture2D(foamMap,p*1.8).rgb;
        float grainy=texture2D(grain,p*1.45).b;
        vec3 geom=normalize(cross(dFdx(worldPos),dFdy(worldPos)));
        vec3 eye=normalize(cameraPosition-worldPos);
        vec3 N=normalize(facing);
        if(dot(N,eye)<.0) N=-N;
        N=normalize(mix(N,geom,.45)+ripple*.34);

        // Small perforations first open near the rolling edge. Grow them
        // through a warped cellular web while the thick foot stays intact.
        float splitTime=smoothstep(split-.19,split+.46,t);
        float stress=splitTime*(.44+1.03*pow(v,1.36))+.27*v*v;
        float film=.23+.37*grainy+.28*pools.r+.17*fine.g+.4*ripple.b-stress;
        float alpha=smoothstep(.0,.08,t)*(1.-smoothstep(.72,.97,t))*smoothstep(.015,.13,h);
        alpha*=smoothstep(-.032,.012,film);
        if(alpha<.025) discard;

        float rim=pow(1.-clamp(dot(N,eye),0.,1.),2.);
        float glint=pow(max(0.,dot(reflect(-eye,N),sunDir)),52.);
        float light=dot(N,sunDir)*.5+.5;
        float glow=clamp(.19+.28*N.y+.41*light+.32*v+.29*ripple.b,.0,1.);
        vec3 tint=mix(vec3(.004,.116,.24),vec3(.008,.66,.68),glow);
        tint=mix(tint,vec3(.27,.9,.99),smoothstep(.65,.76,glow)*.72+.24*rim);
        tint*=skyLight*.59+sunLight*(.28+.32*light);
        float cap=.52*smoothstep(.73,.98,v)+.48*rim+.43*pools.r+.19*fine.g+.59*ripple.b;
        cap+=.46*(1.-smoothstep(.05,.35,v))+.19*splitTime;
        float white=max(smoothstep(.65,.75,cap),1.-smoothstep(.005,.072,film));
        white=max(white,pools.r*fine.g*smoothstep(.15,.55,v)*.82);
        white=max(white,fine.b*.82);
        vec3 froth=vec3(.86,.985,1.)*(skyLight*.47+sunLight*(.23+.32*light));
        froth*=.79+.21*pools.r+.17*fine.g;
        vec3 col=mix(tint,froth,white)+sunLight*(glint*.63+.1*rim);
        gl_FragColor=vec4(col,alpha*(.71+.27*white));
        #include <colorspace_fragment>
      }`,
  });
  const mesh = new T.Mesh(geo, material);
  mesh.frustumCulled = false;
  group.add(mesh);
  return (list) => {
    let i = 0;
    for (const s of list) {
      for (const p of s.edge) {
        p.root.toArray(data, i);
        data[i + 3] = p.t;
        p.tip.toArray(data, i + 4);
        data[i + 7] = p.h;
        data[i + 8] = p.dx;
        data[i + 9] = p.dz;
        data[i + 10] = p.split;
        data[i + 11] = s.seed;
        i += 12;
      }
    }
    geo.instanceCount = list.length;
    curves.needsUpdate = true;
  };
}
