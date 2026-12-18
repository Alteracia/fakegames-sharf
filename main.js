import * as T from './three.module.js';
import { createBoy } from './boy.js';
import { createScarf } from './scarf.js';
import { createStage } from './stage.js';
import { createWalker } from './movement.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

const canvas = document.querySelector('canvas');
const renderer = new T.WebGLRenderer({canvas, antialias:true, powerPreference:'high-performance'});
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = T.PCFSoftShadowMap;
const scene = new T.Scene();
const camera = new T.PerspectiveCamera(36,1,0.035,110);
const stage = createStage(T,scene);
const walker = createWalker(T);
const character = await new GLTFLoader().loadAsync('./boy.glb');
const boy = createBoy(T,scene,character);
const scarf = createScarf(T,scene,boy);
let azimuth = -0.49, elevation = 0.17, radius = 4.55;
let desiredAzimuth = azimuth, desiredElevation = elevation, spaceHeld = false;
let pointer = null, lastX = 0, lastY = 0;
const focus = new T.Vector3(0,0.96,0);
canvas.addEventListener('pointerdown', e => {
  if (pointer !== null || e.button !== 0) return;
  canvas.focus();
  pointer = e.pointerId;
  lastX = e.clientX;
  lastY = e.clientY;
  canvas.setPointerCapture(pointer);
});
canvas.addEventListener('pointermove', e => {
  if (e.pointerId !== pointer) return;
  desiredAzimuth -= (e.clientX-lastX)*0.007;
  desiredElevation = T.MathUtils.clamp(desiredElevation + (e.clientY-lastY)*0.004,0.065,0.98);
  lastX = e.clientX;
  lastY = e.clientY;
});
canvas.addEventListener('lostpointercapture', () => {pointer=null;});
canvas.addEventListener('wheel', e => {
  e.preventDefault();
  radius = T.MathUtils.clamp(radius*Math.exp(e.deltaY*0.001),2.65,8);
},{passive:false});
function key(e) {
  if (e.code === 'Space') {
    e.preventDefault();
    spaceHeld = e.type === 'keydown';
  }
}
window.addEventListener('keydown',key);
window.addEventListener('keyup',key);
window.addEventListener('blur',() => {spaceHeld=false;});
function resize() {
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1,2));
  renderer.setSize(innerWidth,innerHeight,false);
  camera.aspect = innerWidth/innerHeight;
  camera.updateProjectionMatrix();
}
window.addEventListener('resize',resize);
resize();
const fixedStep = 1/90;
let previous, accumulator = 0;
document.addEventListener('visibilitychange',() => {previous=undefined; accumulator=0; spaceHeld=false;});
renderer.setAnimationLoop(ms => {
  const dt = previous === undefined ? fixedStep : Math.min((ms-previous)*0.001,0.1);
  previous = ms;
  accumulator += dt;
  while (accumulator >= fixedStep) {
    const ease = 1-Math.exp(-fixedStep*16);
    azimuth += (desiredAzimuth-azimuth)*ease;
    elevation += (desiredElevation-elevation)*ease;
    const state = walker.step(fixedStep,spaceHeld,azimuth);
    boy.root.position.copy(state.position);
    boy.root.rotation.y = state.yaw;
    if (boy.update(fixedStep,state)) walker.footLanded();
    scarf.update(fixedStep,state);
    accumulator -= fixedStep;
  }
  stage.update(dt,walker.state);
  const follow = 1-Math.exp(-dt*5.5);
  focus.x += (walker.state.position.x-focus.x)*follow;
  focus.z += (walker.state.position.z-focus.z)*follow;
  const framing = radius*Math.max(1,0.76/camera.aspect);
  camera.position.set(Math.sin(azimuth)*Math.cos(elevation),Math.sin(elevation),Math.cos(azimuth)*Math.cos(elevation))
    .multiplyScalar(framing).add(focus);
  camera.lookAt(focus);
  renderer.render(scene,camera);
});
