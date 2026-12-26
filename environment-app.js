import * as T from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { Environment, STEP } from './environment-model.js';
import { gustSpeed } from './environment-wind.js';
import { createScene } from './environment-scene.js';
import { SEA } from './environment-coast.js';

const $ = (id) => document.getElementById(id);
const canvas = $('view');
const icons = {
  play: 'M7 4L20 12 7 20Z',
  pause: 'M8 5V19M16 5V19',
  step: 'M6 5L16 12 6 19ZM19 5V19',
  reset: 'M4 10a8.3 8.3 0 1 1 1.8 8M4 4v6h6',
  focus: 'M3 9V4h5m8 0h5v5M3 15v5h5m8 0h5v-5M8 12a4 4 0 1 0 8 0 4 4 0 1 0-8 0',
  audio: 'M3 9H7L12 5V19L7 15H3ZM15 9Q18 12 15 15M18 5Q25 12 18 19',
  mute: 'M3 9H7L12 5V19L7 15H3ZM16 9L22 15M22 9L16 15',
  down: 'M5 9L12 16 19 9',
  home: 'M3 11L12 3 21 11M5 10V21H19V10M10 21V14H14V21',
  day: 'M17 12a5 5 0 1 1-10 0a5 5 0 1 1 10 0M12 1v2m0 18v2M1 12h2m18 0h2M4 4l2 2m12 12 2 2M4 20l2-2M18 6l2-2',
  dusk: 'M2 17h20M6 21h12M6 14a6 6 0 0 1 12 0M12 2v3M3 6l2 2M19 8l2-2',
  moon: 'M20.5 14A9 9 0 0 1 10 3.5a9.1 9.1 0 1 0 10.5 10.5ZM18 3v6m-3-3h6',
  wind: 'M2 8H13C21 8 14 -1 11 4 M5 12H20C25 12 22 5 20 8M2 16H13C20 16 14 24 11 20',
  leaf: 'M20 3C10 3 3 5 3 13a7 7 0 0 0 8 7c7-1 9-9 9-17ZM2 22 15 9M9 15h6M9 15V9',
  layers: 'M2 8L12 3 22 8 12 13ZM2 12L12 17 22 12M2 16L12 21 22 16',
};
function icon(element, name) {
  element.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="' + icons[name] + '"/></svg>';
}
for (const el of document.querySelectorAll('[data-icon]')) icon(el, el.dataset.icon);
const renderer = new T.WebGLRenderer({ canvas, antialias: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 1.65));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = T.PCFSoftShadowMap;
renderer.toneMapping = T.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.01;

const Ammo = await window.Ammo({ locateFile: (name) => '/addons/libs/' + name });
let sim = new Environment(Ammo);
// Optional artist overrides keyed by stable tree ID. See README for the GLB layout.
const artistModels = {};
const { scene, picks, clickTargets, draw, setLighting } = await createScene(sim, artistModels);
for (const tree of sim.trees.slice(2)) $('focus').add(new Option(tree.id, tree.id));
$('season').onchange = () => sim.setSeason($('season').value);
const lighting = [['day', 'Daylight'], ['dusk', 'Sunset'], ['moon', 'Moonlight']];
let lightIndex = 0;
function changeLighting(next) {
  lightIndex = next;
  const [id, label] = lighting[next];
  icon($('lightIcon'), id);
  $('lightName').textContent = label;
  $('lighting').setAttribute('aria-label', 'Change lighting, currently ' + label);
  setLighting(id);
}
changeLighting(0);
$('lighting').onclick = () => changeLighting((lightIndex + 1) % lighting.length);
const camera = new T.PerspectiveCamera(43, 1, 0.045, 240);
camera.rotation.order = 'YXZ';
const controls = new OrbitControls(camera, canvas);
controls.minDistance = 0.72;
controls.maxDistance = 42;
controls.maxPolarAngle = Math.PI * 0.495;
controls.enablePan = false;
controls.enabled = false;
const keys = new Set(),
  ray = new T.Raycaster(),
  mouse = new T.Vector2();
let focus = '',
  automaticView = true,
  playing = true,
  rate = 1,
  accumulator = 0;
let dragging,
  audio,
  sound = true,
  lastStatus,
  pointerMoved = false;
const oscillators = new Set();
function status(text) {
  $('status').textContent = text;
  $('status').hidden = false;
  clearTimeout(lastStatus);
  lastStatus = setTimeout(() => ($('status').hidden = true), 3500);
}
function hints() {
  $('hints').innerHTML = focus
    ? '<span>Drag to orbit</span><span>Scroll to zoom</span><span><kbd>Esc</kbd> Free flight</span>'
    : '<span><kbd>W A S D</kbd> Fly</span><span>Drag to look</span><span>Click to focus</span>';
}
let selectedFuel = null, selectedPoint;
function setMode(id) {
  const wasSailing = focus === 'Sailboat';
  selectedFuel = null;
  focus = id;
  $('focus').value = id;
  $('reading').hidden = !focus;
  $('boatBearing').setAttribute('visibility', id === 'Sailboat' ? 'visible' : 'hidden');
  $('recover').hidden = true;
  controls.enabled = !!focus;
  automaticView = false;
  $('hud').classList.toggle('sailing', id === 'Sailboat');
  if (wasSailing !== (id === 'Sailboat')) layout();
  $('hover').hidden = true;
  hints();
}
const vec = (x, y, z) => new T.Vector3(x, y, z);
const northShore = vec(-6.76, -0.77, 19.2);
const breakers = vec(-8.1, -0.82, 21.08);
const grove = vec(-7.3, 2.76, -6.63);
const shrubs = vec(6.4, 0.39, 5.6);
const trail = vec(1.04, 0, -6.05);
function layout() {
  camera.aspect = innerWidth / innerHeight;
  camera.fov = T.MathUtils.clamp(43 / camera.aspect, 43, 64);
  const panel = $('windPanel');
  const reserve = panel.hidden || innerWidth < 740 || $('hud').hidden ? 0 : panel.offsetWidth;
  const docked = focus === 'Sailboat' && innerWidth <= 620 && innerHeight > 460 && !panel.hidden && !$('hud').hidden;
  camera.setViewOffset(innerWidth, innerHeight, reserve * 0.49, docked ? 48 : 0, innerWidth, innerHeight);
  camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight, false);
  if (automaticView) overview();
}
function overview() {
  setMode('');
  automaticView = true;
  const usable =
    innerWidth -
    ($('windPanel').hidden || $('hud').hidden || innerWidth < 740 ? 0 : $('windPanel').offsetWidth);
  const factor =
    (Math.max(1, (1.18 * innerHeight) / usable) * Math.tan((43 * Math.PI) / 360)) /
    Math.tan((camera.fov * Math.PI) / 360);
  camera.position.set(-8.5, 14.4, 18.3).multiplyScalar(factor);
  camera.lookAt(-0.25, 1.1, 0.56);
}
function target() {
  if (focus === 'Sailboat') {
    const b = sim.boat;
    const aim = b.center.clone();
    aim.y += 0.38 + 1.32 * T.MathUtils.smoothstep(b.up.y, 0.05, 0.92);
    return aim;
  }
  if (focus === 'Grove') return grove;
  if (focus === 'Shrubs') return shrubs;
  if (focus === 'Trail') return trail;
  if (focus === 'North Shore') return northShore;
  if (focus === 'Breakers') return breakers;
  if (focus === 'Chime') return sim.chime.center;
  const b = sim.byId.get(focus);
  if (!b.owner) return b.center;
  const { cut, height } = b.owner;
  // Include the stump in the frame and keep tracking the moving crown.
  return b.center.clone().addScaledVector(b.axes[1], (0.1 * height - cut) / (height - cut));
}
function select(id) {
  if (id === 'home') return overview();
  if (id === 'Sailboat' && !sim.boat) {
    sim.launchBoat();
    if (innerWidth <= 620 && innerHeight > 460) {
      $('windPanel').hidden = false;
      $('panelSwitch').setAttribute('aria-expanded', 'true');
    }
  }
  setMode(id);
  if (!id) return;
  const offset = {
    Sailboat: [5.55, 2.95, 5.55],
    Grove: [8.48, -1.16, -4.44],
    Shrubs: [-1.76, 0.29, -0.45],
    Trail: [0.18, 1.65, 1.16],
    'Shore pine': [10.7, 3.21, -2.8],
    Spruce: [3.8, 1.4, 11.6],
    Birch: [3.7, 1.15, 9.54],
    'North Shore': [5.75, 4.4, -6.15],
    Breakers: [3.6, 1.53, -2.62],
    Brazier: [3.1, 1.6, -2.6],
    'Pier post': [3.3, 1.73, -2.1],
    Mooring: [3.3, 1.73, -2.1],
    'High wall': [7, 5.2, -4.75],
    'Low wall': [-5, 2.85, -1.62],
    Rock: [1.65, 1.84, 1.1],
    'Old tree': [-5.5, 0.8, 6.7],
    Oak: [-7.4, 1.42, 4.35],
    Banner: [2, 1.2, 4.7],
    Gate: [3.25, 2.1, 5],
    Chime: [1.23, 0.42, 3.95],
    Fountain: [4.8, 3.75, 3.9],
    Hearth: [-1.4, 4.55, 7.4],
    'West crate': [1.45, 3.2, 5.6],
    'East crate': [1.45, 3.2, 5.6],
  }[id] ?? [4, 1.64, Math.max(7.5, sim.byId.get(id).owner.height * 1.51)];
  controls.target.copy(target());
  camera.position
    .copy(target())
    .add(
      vec(...offset).multiplyScalar(
        Math.max(
          1,
          ((0.96 / camera.aspect) * Math.tan((43 * Math.PI) / 360)) / Math.tan((camera.fov * Math.PI) / 360)
        )
      )
    );
  controls.update();
}
function updateCamera(dt) {
  const dir = vec(0, 0, 0);
  camera.getWorldDirection(dir);
  const x = Number(keys.has('KeyD')) - Number(keys.has('KeyA'));
  const z = Number(keys.has('KeyW')) - Number(keys.has('KeyS'));
  const y = Number(keys.has('KeyE')) - Number(keys.has('KeyQ'));
  if (x || y || z) {
    if (focus) setMode('');
    automaticView = false;
    const movement = dir.clone().multiplyScalar(z).addScaledVector(dir.cross(camera.up).normalize(), x);
    movement.y += y;
    camera.position.addScaledVector(movement.normalize(), dt * (keys.has('ShiftLeft') ? 11 : 4.6));
  }
  if (focus) {
    const object = target();
    camera.position.add(object).sub(controls.target);
    controls.target.copy(object);
    controls.update();
    const part = sim.byId.get(focus);
    const speed = sim
      .local(object, part?.owner || part)
      .length()
      .toFixed(1);
    let readout = speed + ' m/s local wind';
    if (focus === 'Sailboat') {
      const b = sim.boat;
      const heading = (Math.round(Math.atan2(-b.forward.x, b.forward.z) * 180 / Math.PI) + 360) % 360;
      $('boatBearing').setAttribute('transform', 'rotate(' + heading + ' 68 68)');
      $('recover').hidden = !b.capsized || !!b.recovery;
      const state = b.recovery ? 'Righting boat' : b.capsized ? 'Capsized' :
        b.grounded ? 'Aground' : b.speed < 0.1 ? 'Afloat' : 'Sailing';
      readout = state + ' · ' + b.speed.toFixed(1) + ' m/s';
      if (b.grounded && !b.capsized) readout += '\nBlow offshore and press G';
      else if (!b.capsized) readout += '\nBow ' + heading + '° · ' +
        (wind.speed ? 'Wind to ' + ((wind.bearing + 180) % 360) + '°' : 'Calm');
    }
    if (focus === 'North Shore') {
      const wet = Math.round((sim.posts.reduce((sum, p) => sum + p.wetness, 0) * 100) / sim.posts.length);
      readout =
        'Brazier · ' + (sim.brazier.burning ? 'Burning' : 'Extinguished') + '\nPosts · ' + wet + '% wet';
    }
    if (focus === 'Breakers') {
      const elevation = Math.round((sim.surf.waves.at(object.x, object.z + 2) - SEA) * 100);
      readout += '\nWater level · ' + (elevation > 0 ? '+' : '') + elevation + ' cm';
    }
    if (focus.endsWith('wall')) {
      const downwind = wind.velocity.clone().normalize();
      const depth = Math.min(part.half.x / Math.abs(downwind.x), part.half.z / Math.abs(downwind.z));
      const behind = part.center.clone().addScaledVector(downwind, Number.isFinite(depth) ? depth + 0.62 : 0);
      readout = 'Behind the wall';
      for (const height of [0.5, 1.6]) {
        behind.y = height;
        readout += '\n' + height.toFixed(1) + ' m   ·   ' + sim.local(behind).length().toFixed(1) + ' m/s';
      }
    }
    if (focus === 'Chime' && sim.chime.last !== undefined)
      readout += '\nLast strike · ' + ['B5', 'A5', 'G5', 'E5', 'D5'][sim.chime.last];
    if (part?.fuel)
      readout +=
        '\n' +
        (!part.remaining
          ? 'Burned out'
          : part.burning || part.owner?.crown.burning
            ? 'Burning'
            : part.wetness > 0.08
              ? 'Wet'
              : 'Dry') +
        '  ·  ' +
        Math.round(part.wetness * 100) +
        '% wet';
    if (part?.fuel && Number.isFinite(part.duration) && part.remaining > 0 && part.remaining < 1)
      readout += '  ·  ' + Math.ceil(part.remaining * 100) + '% fuel';
    if (focus === 'Gate')
      readout +=
        '\n' + (part.detached ? 'Detached' : Math.round((Math.abs(part.theta) * 180) / Math.PI) + '° open');
    if (part?.owner) {
      const tree = part.owner;
      readout += '\n' + tree.species + ' · ' + (tree.immersed > 0.4 ? 'floating' : tree.state);
    }
    const ignite = $('ignite');
    const fuel = selectedFuel;
    ignite.hidden = !part?.owner;
    ignite.disabled = !fuel || !fuel.remaining || fuel.burning || fuel.wetness >= 0.08;
    const label = !fuel
      ? 'Click a spot on the tree'
      : !fuel.remaining
        ? 'Burned out'
        : fuel.burning
          ? 'Burning'
          : fuel.wetness >= 0.08
            ? 'Spot is wet'
            : 'Ignite tree';
    if (fuel)
      readout +=
        '\nSelected · ' +
        (fuel.thin ? 'Twigs and foliage' : 'Wood') +
        ' · ' +
        Math.round(fuel.remaining * 100) +
        '% fuel';
    if (ignite.textContent !== label) ignite.textContent = label;
    if ($('measure').textContent !== readout) $('measure').textContent = readout;
  }
  camera.position.y = T.MathUtils.clamp(camera.position.y, 0.26, 58);
  camera.position.x = T.MathUtils.clamp(camera.position.x, -47, 47);
  camera.position.z = T.MathUtils.clamp(camera.position.z, -72, 72);
}
function pick(click = false) {
  ray.setFromCamera(mouse, camera);
  const hit = ray.intersectObjects(click ? clickTargets : picks, true).find(({ object, face }) => {
    if (!object.visible) return false;
    if (object.userData.crown && !sim.byId.get(object.userData.crown).remaining) return false;
    const fuel = object.userData.fuelAt?.(face.a);
    if (!fuel?.thin) return true;
    const plant = object.geometry.attributes.plant;
    const cutoff = sim.season === 'Autumn' ? 0.22 : sim.season === 'First snowfall' ? 0.973 : 0;
    const broadLeaf = plant.getY(face.a) === 1;
    return fuel.remaining && (!broadLeaf || plant.getZ(face.a) >= cutoff);
  });
  if (!hit) return '';
  let g = hit.object;
  while (!g.userData.id) g = g.parent;
  const id = g.userData.id
    .replace(' canopy', '')
    .replace('Chime post', 'Chime')
    .replace(/^Post .*/, 'Gate')
    .replace('Stump', 'Old tree');
  if (click) {
    if (focus !== id) select(id);
    selectedFuel = hit.object.userData.fuelAt?.(hit.face.a) ?? null;
    if (selectedFuel) {
      // Keep the point in joint coordinates so swaying and falling move it.
      const origin = hit.object.worldToLocal(hit.point.clone());
      const joint = hit.object.geometry.attributes.branch.getX(hit.face.a);
      if (joint) {
        const pose = selectedFuel.box.owner.rig.joints[joint];
        origin.sub(pose.offset).applyQuaternion(pose.rotation.clone().invert());
      }
      selectedPoint = { origin, joint, point: hit.point.clone() };
    }
  }
  return id;
}
function point(e) {
  mouse.set((e.clientX / innerWidth) * 2 - 1, 1 - (e.clientY / innerHeight) * 2);
}
canvas.addEventListener('pointerdown', (e) => {
  if (!e.isPrimary) return;
  canvas.setPointerCapture(e.pointerId);
  dragging = { x: e.clientX, y: e.clientY, yaw: camera.rotation.y, pitch: camera.rotation.x };
  $('hover').hidden = true;
  pointerMoved = false;
});
canvas.addEventListener('pointermove', (e) => {
  if (!e.isPrimary) return;
  point(e);
  if (!dragging) {
    const name = pick();
    $('hover').hidden = !name;
    $('hover').textContent = name;
    $('hover').style.left = Math.min(e.clientX + 13, innerWidth - 110) + 'px';
    $('hover').style.top = Math.max(e.clientY - 36, 4) + 'px';
    canvas.style.cursor = name ? 'pointer' : 'grab';
    return;
  }
  const dx = e.clientX - dragging.x,
    dy = e.clientY - dragging.y;
  if (Math.hypot(dx, dy) > 4) pointerMoved = true;
  if (!focus && pointerMoved) {
    automaticView = false;
    camera.rotation.set(
      T.MathUtils.clamp(dragging.pitch - dy * 0.004, -1.51, 1.51),
      dragging.yaw - dx * 0.004,
      0,
      'YXZ'
    );
  }
});
canvas.addEventListener('pointerup', (e) => {
  if (!e.isPrimary) return;
  if (dragging && !pointerMoved && e.button === 0) {
    point(e);
    pick(true);
  }
  dragging = null;
});
canvas.addEventListener('pointercancel', () => (dragging = null));
canvas.addEventListener('pointerleave', () => ($('hover').hidden = true));
canvas.addEventListener(
  'wheel',
  (e) => {
    if (!focus) {
      automaticView = false;
      camera.position.addScaledVector(camera.getWorldDirection(vec()), -Math.sign(e.deltaY) * 1.12);
    }
  },
  { passive: true }
);
$('focus').onchange = (e) => {
  select(e.target.value);
  e.target.blur();
};
$('home').onclick = overview;
$('panelSwitch').onclick = () => {
  const panel = $('windPanel');
  panel.hidden = !panel.hidden;
  $('panelSwitch').setAttribute('aria-expanded', !panel.hidden);
  layout();
};

function unlockAudio() {
  if (!sound) return;
  try {
    audio ??= new AudioContext();
    if (audio.state === 'suspended') audio.resume();
  } catch {}
}
function silence() {
  for (const node of oscillators) node.stop();
  oscillators.clear();
}
function ring(i, strength) {
  if (!sound || !audio || audio.state !== 'running') return;
  const time = audio.currentTime,
    notes = [987.77, 880, 783.99, 659.25, 587.33];
  for (const [multiple, amount] of [
    [1, 1],
    [2.76, 0.2],
    [5.4, 0.08],
  ]) {
    const osc = audio.createOscillator(),
      gain = audio.createGain();
    osc.type = 'sine';
    osc.frequency.value = notes[i] * multiple;
    gain.gain.setValueAtTime(0.0001, time);
    gain.gain.exponentialRampToValueAtTime(Math.min(0.07, 0.025 + strength * 0.025) * amount, time + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.0001, time + 1.6);
    osc.connect(gain);
    gain.connect(audio.destination);
    oscillators.add(osc);
    osc.onended = () => oscillators.delete(osc);
    osc.start(time);
    osc.stop(time + 1.65);
  }
}

$('audio').onclick = () => {
  sound = !sound;
  $('audio').setAttribute('aria-pressed', String(sound));
  icon($('audio'), sound ? 'audio' : 'mute');
  if (sound) unlockAudio();
  else silence();
};
let wind = sim.wind;
function updateUI() {
  const deg = wind.bearing;
  $('degrees').textContent = deg + '°';
  $('needle').setAttribute('transform', 'rotate(' + deg + ' 68 68)');
  $('direction').textContent = [
    'North',
    'North east',
    'East',
    'South east',
    'South',
    'South west',
    'West',
    'North west',
  ][Math.round(deg / 45) % 8];
  $('dial').setAttribute('aria-valuenow', deg);
  $('speed').textContent = wind.speed.toFixed(1);
  const gusting = wind.age < Infinity;
  $('gustLabel').textContent = gusting ? 'Wind now' : 'Gust adds';
  $('gustSpeed').textContent =
    (gusting ? wind.velocity.length().toFixed(1) : '+' + gustSpeed(wind.speed).toFixed(1)) + ' m/s';
}
function setPlaying(value) {
  playing = value;
  icon($('play'), playing ? 'pause' : 'play');
  $('play').setAttribute('aria-label', playing ? 'Pause' : 'Play');
}
function changeWind(value) {
  wind.bearing = (value + 360) % 360;
  wind.advance(0);
  updateUI();
}
function reset() {
  selectedFuel = null;
  const id = focus,
    oldTarget = id && target().clone();
  const shoots = new Map(sim.trees.map(t => [t.id, t.rig.shoots]));
  const shrubs = sim.shrubs;
  sim.dispose();
  silence();
  sim = new Environment(Ammo, wind.speed, wind.bearing);
  if (id === 'Sailboat') sim.launchBoat();
  for (const tree of sim.trees) tree.rig.bind(shoots.get(tree.id));
  sim.shrubs = shrubs;
  for (const shrub of shrubs) shrub.reset();
  sim.fireSections.updatePositions();
  sim.setSeason($('season').value);
  wind = sim.wind;
  if (id) {
    camera.position.add(target()).sub(oldTarget);
    controls.target.copy(target());
  }
  accumulator = 0;
  setPlaying(true);
  updateUI();
  status('Island restored');
}
let marks = '';
for (let i = 0; i < 60; i++) {
  const a = (i * Math.PI * 2) / 60,
    r = i % 5 ? 45 : 42;
  marks +=
    '<path d="M' +
    (68 + r * Math.sin(a)) +
    ' ' +
    (68 - r * Math.cos(a)) +
    'L' +
    (68 + 49 * Math.sin(a)) +
    ' ' +
    (68 - 49 * Math.cos(a)) +
    '" stroke="currentColor" opacity="' +
    (i % 5 ? 0.44 : 0.96) +
    '"/>';
}
['N', 'E', 'S', 'W'].forEach((t, i) => {
  const a = (i * Math.PI) / 2;
  marks +=
    '<text x="' +
    (68 + 60 * Math.sin(a)) +
    '" y="' +
    (72 - 60 * Math.cos(a)) +
    '" font-size="12" text-anchor="middle" fill="currentColor">' +
    t +
    '</text>';
});
$('ticks').innerHTML = marks;

const dial = $('dial');
function dialMove(e) {
  const r = dial.getBoundingClientRect(),
    x = e.clientX - r.left - r.width / 2,
    y = e.clientY - r.top - r.height / 2;
  if (Math.hypot(x, y) > 6) changeWind(Math.round((Math.atan2(x, -y) * 180) / Math.PI));
}
dial.onpointerdown = (e) => {
  dial.setPointerCapture(e.pointerId);
  dialMove(e);
};
dial.onpointermove = (e) => {
  if (dial.hasPointerCapture(e.pointerId)) dialMove(e);
};
dial.onkeydown = (e) => {
  const delta = { ArrowUp: 1, ArrowRight: 1, ArrowDown: -1, ArrowLeft: -1 }[e.code];
  if (delta) {
    e.preventDefault();
    changeWind(wind.bearing + delta * (e.shiftKey ? 15 : 1));
  }
};
$('strength').oninput = (e) => {
  wind.speed = +e.target.value;
  changeWind(wind.bearing);
};
$('calm').onclick = () => {
  wind.speed = 0;
  wind.age = Infinity;
  $('strength').value = 0;
  changeWind(wind.bearing);
};
$('gust').onclick = () => {
  wind.trigger();
  setPlaying(true);
  updateUI();
};
$('ignite').onclick = () => {
  const fuel = selectedFuel;
  if (!fuel?.remaining || fuel.burning || fuel.wetness >= .08) return;
  fuel.ignition = selectedPoint;
  fuel.fire += 1;
  setPlaying(true);
};
$('reset').onclick = reset;
$('recover').onclick = () => {
  if (sim.boat?.recover()) setPlaying(true);
  else status('No clearance yet. Let the boat drift and try again.');
};
$('play').onclick = () => setPlaying(!playing);
$('step').onclick = () => {
  setPlaying(false);
  advance();
  updateUI();
};
$('rate').onclick = () => {
  rate = rate === 1 ? 0.5 : rate === 0.5 ? 0.25 : 1;
  $('rate').textContent = rate + '×';
};
$('overlay').onchange = () => ($('legend').hidden = !$('overlay').checked);
$('help').onclick = () => {
  $('guide').showModal();
  keys.clear();
};
$('close').onclick = () => $('guide').close();
const actions = {
  Space: 'play',
  KeyG: 'gust',
  KeyR: 'reset',
  Period: 'step',
  KeyT: 'rate',
  KeyL: 'lighting',
  KeyI: 'overlay',
  KeyV: 'overlay',
  Home: 'home',
  Slash: 'help',
};
window.addEventListener('keydown', (e) => {
  if (e.ctrlKey || e.altKey || e.metaKey || $('guide').open) return;
  unlockAudio();
  if (e.code === 'Escape') {
    if ($('hud').hidden) {
      $('hud').hidden = false;
      layout();
    } else if (focus) setMode('');
    return;
  }
  if (
    e.code === 'Space' &&
    e.target.matches('button:focus-visible,select,input[type=checkbox]:focus-visible')
  )
    return;
  if (['KeyW', 'KeyS', 'KeyA', 'KeyD', 'KeyE', 'KeyQ', 'ShiftLeft'].includes(e.code)) {
    keys.add(e.code);
    e.preventDefault();
  }
  if (e.repeat) return;
  if (e.code === 'KeyH') {
    $('hud').hidden = !$('hud').hidden;
    layout();
  } else if (actions[e.code]) {
    e.preventDefault();
    $(actions[e.code]).click();
  }
});
window.addEventListener('keyup', (e) => keys.delete(e.code));
window.addEventListener('blur', () => keys.clear());
window.addEventListener('pointerdown', unlockAudio);
window.addEventListener('resize', layout);
function advance() {
  for (const event of sim.step()) {
    if (event.type === 'strike') ring(event.index, event.impact * 4);
    else if (event.type !== 'wet' || (event.id.endsWith('crate') && sim.time > 2))
      status(event.id + ' · ' + event.type);
  }
}
let last = performance.now(),
  prevAge = Infinity;
const lastPosition = vec(),
  lastRotation = new T.Quaternion();
// Reduce fine foliage only after sustained missed frames. The wind, wood
// and contact tests always run at the same fixed rate.
let slowFrames = 0, lowDetail = false;
let renderedModel,
  renderedState = '';
function frame(now) {
  const delta = Math.min(0.1, (now - last) / 1000);
  last = now;
  if (playing) {
    accumulator += delta * rate;
    while (accumulator >= STEP) {
      advance();
      accumulator -= STEP;
    }
    if (wind.age !== prevAge) {
      updateUI();
      prevAge = wind.age;
    }
  }
  updateCamera(delta);
  // Keep the camera live while paused, without re-drawing a stationary scene.
  const state = [
    sim.tick,
    lightIndex,
    sim.season,
    wind.bearing,
    wind.speed,
    $('overlay').checked,
    $('height').value,
    camera.aspect,
    camera.view.offsetX,
    camera.view.offsetY,
    canvas.width,
    canvas.height,
  ].join('/');
  if (
    !playing &&
    renderedModel === sim &&
    renderedState === state &&
    lastPosition.equals(camera.position) &&
    lastRotation.equals(camera.quaternion)
  ) {
    requestAnimationFrame(frame);
    return;
  }
  renderedModel = sim;
  renderedState = state;
  lastPosition.copy(camera.position);
  lastRotation.copy(camera.quaternion);
  if (playing && delta > 0) {
    slowFrames = T.MathUtils.clamp(slowFrames + (delta > 0.022 ? 2 : -1), 0, 180);
    if (slowFrames >= 120) lowDetail = true;
    if (slowFrames === 0) lowDetail = false;
  }
  draw(sim, $('overlay').checked, $('height').value, camera, lowDetail);
  scene.fog.density = 0.0135 * Math.min(1, 29 / camera.position.length());
  renderer.render(scene, camera);
  requestAnimationFrame(frame);
}
$('windPanel').hidden = innerWidth < 740 || innerHeight < 480;
$('panelSwitch').setAttribute('aria-expanded', !$('windPanel').hidden);
layout();
select('Grove');
setPlaying(true);
updateUI();
frame(last);
$('loading').hidden = true;
