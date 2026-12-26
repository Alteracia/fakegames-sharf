import * as T from 'three';
import { groundHeight, SEA } from './environment-coast.js';

function clump(rng, flowers) {
  const positions = [], colors = [], indices = [], seasons = [];
  let season = 0;
  function vertex(x, y, z, tint) {
    positions.push(x, y, z);
    colors.push(tint.r, tint.g, tint.b);
    seasons.push(season);
    return colors.length / 3 - 1;
  }
  const root = new T.Color(0x709247), tip = new T.Color(0xc3cf74);
  for (let i = 0; i < 13; i++) {
    const a = i * 2.4, dx = Math.cos(a), dz = Math.sin(a);
    const x = rng(-.11,.11), z = rng(-.11,.11), h = rng(.16,.42), w = rng(.009,.021);
    const bend = rng(.075,.19);
    const start = vertex(x-w*dz,0,z+w*dx,root);
    vertex(x+w*dz,0,z-w*dx,root);
    vertex(x+.32*bend*dx-w*.62*dz,h*.62,z+.32*bend*dz+w*.62*dx,tip);
    vertex(x+.32*bend*dx+w*.62*dz,h*.62,z+.32*bend*dz-w*.62*dx,tip);
    vertex(x+bend*dx,h,z+bend*dz,tip);
    indices.push(start,start+1,start+2,start+1,start+3,start+2,start+2,start+3,start+4);
  }
  if (flowers) {
    for (let i=0;i<3;i++) {
      const x=rng(-.1,.1), z=rng(-.1,.1), h=rng(.31,.46);
      season=0;
      const n=vertex(x-.008,0,z,root);
      vertex(x+.008,0,z,root); vertex(x+.03,h,z,tip); vertex(x+.017,h,z,tip);
      indices.push(n,n+1,n+2,n,n+2,n+3);
      season=1;
      const center=vertex(x+.024,h+.008,z,new T.Color(0xf6bc42));
      const petal=new T.Color(i%2 ? 0xf8efe0 : 0xf5c951);
      for (let k=0;k<6;k++) {
        const a=k*Math.PI/3;
        const l=vertex(x+.024+Math.cos(a-.25)*.033,h+.02,z+Math.sin(a-.25)*.033,petal);
        vertex(x+.024+Math.cos(a+.25)*.033,h+.02,z+Math.sin(a+.25)*.033,petal);
        indices.push(center,l,l+1);
      }
      season=2;
      const straw=new T.Color(0xc3ac6f);
      for (let k=0;k<5;k++) {
        const side=k%2 ? 1 : -1, y=h+.014*k;
        const n=vertex(x+.024,y,z,straw);
        vertex(x+.024+side*.029,y+.029,z+.013,straw);
        vertex(x+.024+side*.016,y+.036,z,straw);
        indices.push(n,n+1,n+2);
      }
    }
  }
  const g=new T.BufferGeometry();
  g.setAttribute('position',new T.Float32BufferAttribute(positions,3));
  g.setAttribute('color',new T.Float32BufferAttribute(colors,3)); g.setIndex(indices); g.computeVertexNormals();
  g.setAttribute('seasonPart',new T.Float32BufferAttribute(seasons,1));
  return g;
}

export function meadow(scene, rng, path) {
  const patches = [[], []], cells = new Map(), clock = {value:0}, autumn = {value:0};
  for (let i=0;i<9300;i++) {
    const x=rng(-18.5,18.5), z=rng(-18.5,18.5), r=Math.hypot(x,z);
    const y=groundHeight(x,z);
    if (r>18.5 || y<SEA+.72 || (r<14 && path(x,z)<rng(.26,.88))) continue;
    if (r>14 && Math.sin(2.4*x+z)+Math.cos(2*z-1.6*x)<.16) continue;
    const key=Math.floor(x*1.35)+','+Math.floor(z*1.35);
    if (!cells.has(key)) cells.set(key,{position:new T.Vector3(x,y+.21,z),wind:new T.Vector3()});
    const flower = r<14 && rng()<.145 && Math.sin(.73*x+z)+Math.cos(z*.67)>-.25;
    patches[Number(flower)].push({x,y,z,cell:cells.get(key),height:rng(.68,1.35),shade:rng(.65,1.12)});
  }
  const batches=patches.map((plants, type)=>{
    const geo=clump(rng,!!type);
    const flow=new T.InstancedBufferAttribute(new Float32Array(plants.length*2),2).setUsage(T.DynamicDrawUsage);
    geo.setAttribute('localWind',flow);
    const mat=new T.MeshLambertMaterial({vertexColors:true,side:T.DoubleSide});
    mat.onBeforeCompile=shader=>{
      Object.assign(shader.uniforms,{meadowTime:clock,autumn});
      shader.vertexShader='attribute vec2 localWind; attribute float seasonPart; varying float part; uniform float meadowTime, autumn;\n'+shader.vertexShader.replace(
        '#include <begin_vertex>', `#include <begin_vertex>
        part=seasonPart;
        vec2 dir=localWind/max(.001,length(localWind));
        float phase=dot(instanceMatrix[3].xz,dir)*1.12-meadowTime*3.1;
        float wave=.70+.30*cos(phase)+.10*sin(phase*1.7);
        float weight=position.y*position.y*2.7;
        transformed.xz+=localWind*weight*wave;
        transformed.y-=weight*.32*length(localWind)*wave;
        transformed.y*=1.-.13*autumn;`);
      shader.fragmentShader='uniform float autumn; varying float part;\n'+shader.fragmentShader.replace('#include <color_fragment>',
        `#include <color_fragment>
        if ((part > .5 && part < 1.5 && autumn > .5) || (part > 1.5 && autumn < .5)) discard;
        float l=dot(diffuseColor.rgb,vec3(.30,.58,.12));
        diffuseColor.rgb=mix(diffuseColor.rgb,vec3(1.48,.91,.38)*l,autumn);`);
    };
    const inst=new T.InstancedMesh(geo,mat,plants.length), obj=new T.Object3D();
    plants.forEach(({x,y,z,height,shade},i)=>{
      obj.position.set(x,y-.014,z);obj.scale.set(1,height,1);obj.updateMatrix();
      inst.setMatrixAt(i,obj.matrix);inst.setColorAt(i,new T.Color(shade,shade,shade));
    });
    inst.receiveShadow=true;scene.add(inst);
    return {plants,flow};
  });
  let lastSim, lastTick, lastBearing, lastSpeed;
  return sim=>{
    clock.value=sim.time;autumn.value=Number(sim.season==='autumn');
    if(sim===lastSim && sim.tick-lastTick<3 && lastBearing===sim.wind.bearing && lastSpeed===sim.wind.speed) return;
    lastSim=sim;lastTick=sim.tick;lastBearing=sim.wind.bearing;lastSpeed=sim.wind.speed;
    for(const cell of cells.values()) {
      sim.local(cell.position,null,cell.wind);
      cell.wind.multiplyScalar(1.18/(10+cell.wind.length()));
    }
    for(const {plants,flow} of batches) {
      plants.forEach(({cell},i)=>flow.setXY(i,cell.wind.x,cell.wind.z));
      flow.needsUpdate=true;
    }
  };
}
