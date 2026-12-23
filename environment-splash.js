import * as T from 'three';
import { MAX_SPLASHES } from './environment-surf.js';

// Draw the coloured faces of a fan once. Keep the gaps between fingers open
// so the rock and the returning water show through as the mesh bends.
function splashInk() {
  const page = document.createElement('canvas');
  page.width = 2048;
  page.height = 896;
  const brush = page.getContext('2d');
  brush.scale(2, 2);
  function paint(color, path) {
    brush.fillStyle = color;
    brush.fill(new Path2D(path));
  }
  const white = '#f2fdff', glass = '#92ecff', blue = '#2086bc', teal = '#22c3dc';

  // Swept silhouette, with a hooked crown and a broken leading edge.
  paint(white, `M34 437 Q61 429 91 417 C146 402 113 384 127 371 Q147 369 145 352
    C140 321 102 303 92 273 Q95 294 83 283 C60 265 78 231 43 219
    C16 210 23 189 42 195 Q59 198 72 216 C90 251 114 225 142 273
    Q146 252 157 262 C177 286 168 315 199 323
    C220 335 207 286 205 273 C191 238 160 216 160 169
    Q156 147 142 134 C117 116 156 112 173 136
    Q202 184 196 161 C194 145 190 135 200 119
    C212 95 212 57 184 51 Q155 46 176 25
    C189 12 213 28 222 45 Q236 76 234 109 Q240 73 250 88
    C272 132 225 180 250 208 C269 229 268 189 288 168
    Q306 148 306 129 C319 130 307 166 321 154 Q357 119 365 86
    C372 62 399 63 394 81 C392 100 367 107 365 131
    Q347 195 320 217 C336 208 339 216 337 228
    C329 251 303 291 333 295 Q351 297 369 261
    C376 242 392 247 401 228 Q426 180 461 183
    C480 185 481 203 459 207 Q425 212 421 242
    Q413 267 397 277 C442 249 435 277 415 293
    Q363 328 364 367 C369 349 398 332 412 335
    C453 344 373 375 398 405 Q409 422 481 433
    Q359 445 275 439 L209 446 Q149 432 34 437 Z`);
  paint(glass, `M85 431 Q199 398 127 316 C149 327 152 344 163 339
    Q160 321 122 285 Q155 299 166 319 Q164 264 222 374
    Q235 318 215 266 C236 275 225 237 207 209
    Q183 167 181 156 Q213 198 212 161 Q218 144 227 131
    C198 217 287 250 265 290 Q268 255 302 197 Q292 239 327 178
    Q277 273 300 311 C325 371 345 298 387 278
    Q394 275 403 251 Q397 294 361 322 Q387 300 388 316
    C341 370 348 416 441 431 Q290 436 224 422 Z`);
  paint(teal, `M146 425 C219 399 157 376 174 344 Q193 375 195 353
    Q215 386 219 414 C238 382 238 336 213 294
    Q252 333 241 274 Q227 233 229 223 Q271 287 263 327
    Q281 278 304 245 Q276 310 308 339 Q307 327 312 316
    C304 401 355 314 375 308 Q340 346 342 386 Q341 409 391 425
    L296 419 Q282 417 256 425 Z`);
  paint(blue, `M176 423 Q211 406 182 357 Q217 398 211 416 Z
    M222 420 Q247 391 238 347 Q251 365 249 300
    C287 397 238 378 243 417 Z M272 417 Q280 386 275 352
    Q296 392 290 322 Q323 376 297 408 Q314 388 325 386
    Q297 413 356 423 Z M343 335 L363 317 L338 361 Z`);
  paint(white, `M151 413 Q187 412 181 394 Q203 414 151 413 Z
    M202 440 Q239 430 226 380 Q246 419 262 402 Q253 419 269 426 Z
    M306 430 Q344 428 327 397 Q356 421 389 421 Q353 432 306 430 Z
    M254 340 Q274 311 243 242 Q285 304 254 340 Z
    M311 374 Q315 352 364 325 Q334 345 311 374 Z
    M208 376 Q192 354 192 342 Q209 365 208 376 Z
    M134 366 Q125 350 115 347 Q137 344 134 366 Z
    M368 227 Q346 234 364 199 Q381 183 378 202 Z
    M140 175 Q134 155 116 157 Q103 172 140 175 Z
    M438 311 C477 286 473 307 460 312 Q446 314 438 322 Z`);
  brush.globalCompositeOperation = 'destination-out';
  paint(white, `M217 65 C241 107 203 111 211 152 Q195 147 217 65 Z
    M274 257 Q277 223 318 178 Q287 227 274 257 Z
    M363 309 Q369 289 392 277 Q379 301 363 309 Z
    M136 288 Q104 278 95 248 Q123 253 136 288 Z
    M157 343 Q187 372 166 381 Q172 360 157 343 Z`);
  // A second, lower breaking fan. Two lobes roll outwards, tearing a
  // window in the falling sheet and leaving a thin fork in the centre.
  brush.translate(512, 0);
  brush.globalCompositeOperation = 'source-over';
  paint(white, `M14 428 Q112 421 120 400 Q128 394 114 382 C92 364 42 345 38 314
    C23 282 63 328 84 323 C112 324 110 294 79 261 Q18 193 35 159
    Q54 120 105 165 Q72 150 66 172 C61 212 137 177 144 258 Q156 217 178 269
    Q191 296 205 268 Q212 253 205 218 C200 175 163 162 169 141
    C175 127 202 154 213 181 Q229 201 231 167 C233 134 220 79 240 86
    C258 101 245 134 249 164 Q255 192 286 148 Q297 131 293 154
    C287 183 239 223 275 263 Q291 276 304 239 Q321 178 356 155
    Q332 166 340 142 C351 120 366 121 366 97 Q368 39 424 37
    Q464 41 456 63 Q454 76 435 72 C393 69 389 91 399 123 Q409 153 379 180
    Q345 213 351 261 Q358 236 411 214 Q447 204 459 176 Q465 156 478 177
    C496 205 382 260 400 302 Q420 274 447 278 C473 283 463 308 434 305
    C393 303 365 367 374 384 Q381 411 459 425 Q399 450 346 437
    L269 445 Q202 438 165 444 Q94 431 14 428 Z`);
  paint(glass, `M55 428 C211 410 81 363 71 332 Q113 359 128 321
    C141 256 34 232 56 169 Q57 218 100 220 Q133 229 144 286 Q156 253 184 292
    Q234 334 218 210 Q250 237 239 133 Q265 205 246 215
    C245 242 267 290 287 289 Q313 280 328 227 Q321 249 316 230
    Q319 193 373 155 Q401 124 378 84 Q415 137 345 196 Q326 243 340 300
    Q373 235 416 229 Q373 266 383 325 Q398 293 436 290
    Q361 317 356 392 Q382 424 413 429 L281 418 L209 438 Z`);
  paint(teal, `M118 427 Q166 414 130 346 Q156 371 145 315
    Q103 196 80 220 Q120 200 146 283 Q166 313 190 326 Q205 306 237 315
    Q233 234 236 201 Q279 369 308 288 C314 313 306 332 323 341
    Q331 326 371 266 Q358 313 351 361 Q311 384 376 426 L293 405 L261 428 Z`);
  paint(blue, `M157 422 Q143 393 179 395 Q184 378 147 310 Q228 362 199 417 Z
    M202 418 Q238 384 222 342 Q256 354 242 279 Q271 323 259 394 Q277 361 290 350
    Q279 369 284 402 Q325 353 345 326 Q304 391 348 415 L269 404 Z`);
  paint(white, `M51 280 Q22 267 20 244 Q38 236 51 280 Z M295 126 Q281 88 298 103 Z
    M394 196 Q415 163 419 182 Z M209 433 Q204 407 234 359 L218 417 L273 422 Z
    M260 396 Q252 369 284 344 Z M180 391 Q146 371 154 340 Z
    M336 357 Q355 329 372 315 Z M47 390 Q64 385 93 406 Z`);
  brush.globalCompositeOperation = 'destination-out';
  paint(white, `M96 241 C127 249 135 268 135 303 Q124 273 96 241 Z
    M134 359 Q113 361 83 344 Q124 352 131 321 Z M256 317 Q265 281 236 244 Z
    M357 175 Q382 151 375 123 Q356 152 357 175 Z M333 298 Q338 261 323 262 Z
    M367 324 Q390 297 383 278 Z`);
  const ink = new T.CanvasTexture(page);
  ink.colorSpace = T.SRGBColorSpace;
  ink.anisotropy = 4;
  return ink;
}

const common = `
  attribute vec4 hit, motion, face;
  uniform sampler2D surface;
  uniform float sea, cell, count;
  varying vec2 coord;
  varying float age;
  float level(vec2 p) {
    return sea+texture2D(surface,.5+p/(count*cell)).r*1.6-.8;
  }
`;

// One curved sheet and one surface-following wake per rock impact. The
// geometry is in the contact frame, so it remains attached during an orbit.
export function createSplashes(group, uniforms) {
  function buffer() {
    return new T.InstancedBufferAttribute(new Float32Array(4 * MAX_SPLASHES), 4).setUsage(T.DynamicDrawUsage);
  }
  const hit = buffer(), motion = buffer(), face = buffer();
  function layer(cols, rows, vertexShader, fragmentShader) {
    const grid = new T.PlaneGeometry(1, 1, cols, rows);
    const geo = new T.InstancedBufferGeometry();
    geo.index = grid.index;
    geo.setAttribute('position', grid.attributes.position);
    geo.setAttribute('uv', grid.attributes.uv);
    geo.setAttribute('hit', hit);
    geo.setAttribute('face', face);
    geo.setAttribute('motion', motion);
    const mat = new T.ShaderMaterial({
      uniforms,
      side: T.DoubleSide,
      transparent: true,
      forceSinglePass: true,
      depthWrite: false,
      vertexShader: common + vertexShader,
      fragmentShader,
    });
    const mesh = new T.Mesh(geo, mat);
    mesh.frustumCulled = false;
    mesh.renderOrder = 0;
    group.add(mesh);
    return geo;
  }
  const wake = layer(20, 20, `
    void main() {
      coord=uv*2.-1.;
      age=hit.w;
      vec2 p=hit.xz+coord*motion.w*(.42+.92*age)-.1*face.xy;
      gl_Position=projectionMatrix*viewMatrix*vec4(p.x,level(p)+.019,p.y,1.);
    }`, `
    varying vec2 coord;
    varying float age;
    uniform sampler2D foamMap;
    uniform vec3 sunLight,skyLight;
    void main() {
      float r=length(coord);
      vec3 pores=texture2D(foamMap,coord*.39).rgb;
      float ring=abs(r-.73-.04*sin(8.*coord.x+age*10.)-.06*pores.r);
      float rim=1.-smoothstep(.0,.071,ring+.046*pores.g);
      float wash=(1.-smoothstep(.22,.74,r))*max(pores.r,.57*pores.g);
      float a=max(rim,wash)*(1.-smoothstep(.22,1.,age));
      vec3 washTint=mix(vec3(.09,.69,.78),vec3(.87,.99,1.),rim);
      gl_FragColor=vec4(washTint*(.4*skyLight+.77*sunLight),a);
      #include <colorspace_fragment>
    }`);
  uniforms.ink = { value: splashInk() };
  const sheet = layer(22, 16, `
    void main() {
      age=hit.w;
      coord=uv;
      if(face.z>.5) coord.x=1.-coord.x;
      coord.x=(coord.x+step(.5,fract(2.*face.z)))*.5;
      float u=uv.x*2.-1., v=uv.y;
      float t=min(1.,age/.87);
      float peak=4.*t*(1.-t);
      float height=motion.z*peak;
      float open=smoothstep(.0,.58,t);
      vec2 side=vec2(face.y,-face.x);
      float arc=u*(1.87-.42*v)+.19*sin(t*4.+face.w);
      float spread=motion.w*(.27+.68*open+.2*v);
      float splay=sin(arc)*spread+v*height*.085*sin(v*5.+face.w+t*4.);
      float fold=sin(u*9.+face.w+v*2.-t*3.);
      float reach=.065+spread*(.26+.26*v+.34*open*v)*cos(arc)+spread*.19*fold*v;
      vec2 p=hit.xz+side*splay-face.xy*reach+motion.xy*v*v;
      float base=level(p);
      float y=mix(base,hit.y,v)+v*height*(1.+.15*sin(u*7.+face.w+t*4.))-.034;
      gl_Position=projectionMatrix*viewMatrix*vec4(p.x,y,p.y,1.);
    }`, `
    varying vec2 coord;
    varying float age;
    uniform sampler2D ink,foamMap;
    uniform vec3 sunLight,skyLight;
    void main() {
      vec4 paint=texture2D(ink,coord);
      if(paint.a<.02) discard;
      float web=texture2D(foamMap,coord*.64+vec2(.0,age*.22)).r;
      float tear=smoothstep(.44,.84,age);
      float a=paint.a*smoothstep(.0,.08,age)*(1.-smoothstep(.45,.83,age));
      a*=smoothstep(tear-.1,tear+.13,.45+web*.55-.28*coord.y);
      vec3 col=paint.rgb*(vec3(.35,.47,.59)*skyLight+sunLight*.65);
      a*=smoothstep(.0,.085,coord.y);
      gl_FragColor=vec4(col,a*.95);
      #include <colorspace_fragment>
    }`);
  return (list) => {
    sheet.instanceCount = wake.instanceCount = list.length;
    for (let i = 0; i < list.length; i++) {
      const s = list[i];
      const height = Math.min(1.86, 0.017 * s.jet * s.jet);
      const width = 0.19 + s.jet * 0.069;
      hit.setXYZW(i, s.x, s.y, s.z, s.age / s.duration);
      motion.setXYZW(i, s.drift.x, s.drift.z, height, width);
      face.setXYZW(i, s.nx, s.nz, s.seed, s.seed * Math.PI * 2);
    }
    hit.needsUpdate = motion.needsUpdate = face.needsUpdate = true;
  };
}
