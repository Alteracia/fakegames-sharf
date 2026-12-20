import * as T from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { Simulation, STEP, scenarios, clamp, dir, vector, script } from './simulation.js';
import { Rig } from './rig.js';
import { withTerrain } from './motion.js';
import { surfaceAt, up } from './terrain.js';
import { createWorld } from './world.js';
import { gustSpeed } from './forces.js';

const $ = (id) => document.getElementById(id);
const icons = {
  inspect:
    '<path d="M8 3H3v5m13-5h5v5M3 16v5h5m8 0h5v-5M8 14l4-5 4 5m-8 0h8"/><circle cx="12" cy="8" r="2"/>',
  help: '<circle cx="12" cy="12" r="9"/><path d="M9 9a3 3 0 1 1 4.5 2.6C12 12.5 12 13 12 14m0 3h.01"/>',
  hide: '<path d="M4 4l16 16M2 12Q5 7 7 7m3-1q7-2 12 6l-3 4m-3 2Q8 21 2 12m8-2a3 3 0 0 0 4 4"/>',
  show: '<path d="M2 12q10-15 20 0-10 15-20 0Z"/><circle cx="12" cy="12" r="3"/>',
  wind: '<path d="M3 8h9a3 3 0 1 0-3-3M1 12h18a3 3 0 1 0-3-3M5 16h9a3 3 0 1 1-3 3"/>',
  gust: '<path d="M4 6h12l-3-3m3 3-3 3M2 12h19l-3-3m3 3-3 3M6 18h10l-3-3m3 3-3 3"/>',
  down: '<path d="m6 9 6 6 6-6"/>',
  pause: '<path d="M8 5v14m8-14v14" stroke-width="4"/>',
  play: '<path d="M7 4v16l13-8Z" fill="currentColor"/>',
  reset: '<path d="M4 11a8 8 0 1 1 2 6M4 4v7h7"/>',
  close: '<path d="m6 6 12 12M6 18 18 6"/>',
  mouse: '<rect x="5" y="2" width="14" height="20" rx="7"/><path d="M12 7v3"/>',
  save: '<path d="M12 3v12m-5-5 5 5 5-5M4 16v5h16v-5"/>',
};
const icon = (n) =>
  '<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">' +
  icons[n] +
  '</svg>';
document.querySelectorAll('[data-icon]').forEach((el) => (el.innerHTML = icon(el.dataset.icon)));
const TAU = Math.PI * 2;
const canvas = $('view');
const scene = new T.Scene();
const cam = new T.PerspectiveCamera(36, 1, 0.04, 260);
const keys = new Set();
let sim,
  rig,
  render,
  world,
  inspect,
  accumulator = 0,
  playing = true,
  debug = false,
  rate = 1,
  trace = [];
let camYaw = -0.86,
  camPitch = 0.072,
  dist = 3.78,
  framing = 1,
  prior = 0;
let dirty = true;
let handView = null,
  savedView;
let stick = vector(),
  touchRun = false;
const compact = matchMedia('(max-width:650px),(max-height:515px)');
const touch = matchMedia('(pointer:coarse)');
const manualInput = () => {
  const moveX = Number(keys.has('KeyD')) - Number(keys.has('KeyA')) + stick.x;
  const moveZ = Number(keys.has('KeyW')) - Number(keys.has('KeyS')) - stick.z;
  const pace = moveX || moveZ ? (touchRun || keys.has('ShiftLeft') || keys.has('ShiftRight') ? 2 : 1) : 0;
  return { pace, yaw: camYaw + Math.atan2(moveX, -moveZ), angle: sim.baseAngle, speed: sim.baseSpeed };
};

function setPlay(p) {
  playing = p;
  $('play').innerHTML = icon(p ? 'pause' : 'play');
  $('play').setAttribute('aria-label', p ? 'Pause' : 'Play');
}
function cycleSpeed() {
  rate = rate === 1 ? 0.5 : rate === 0.5 ? 0.25 : 1;
  $('rate').textContent = rate + '×';
}
function focusHand(side) {
  if (!handView) savedView = { camYaw, camPitch, dist };
  handView = side;
  if (side) {
    camYaw = sim.yaw + (side === 'Right' ? -1 : 1) * 1.12;
    camPitch = 0.2;
    dist = 3.78;
  } else {
    ({ camYaw, camPitch, dist } = savedView);
  }
  dirty = true;
}
function selectUI() {
  const item = scenarios[sim.mode],
    manual = sim.mode === 'manual';
  const demos = Object.keys(scenarios).filter((key) => scenarios[key].length);
  const number = (n) => String(n).padStart(2, '0');
  $('index').textContent = manual
    ? 'Free movement'
    : 'Scenario ' + number(demos.indexOf(sim.mode) + 1) + ' / ' + number(demos.length);
  $('title').textContent = item.name;
  $('time').max = item.length;
  $('time').parentElement.hidden = manual;
  for (const entry of $('menu').children)
    entry.setAttribute('aria-current', String(entry.dataset.key === sim.mode));
  $('menu').hidden = true;
  $('choose').setAttribute('aria-expanded', 'false');
  $('joystick').hidden = $('touchRun').hidden = !touch.matches;
  $('restore').hidden = !sim.override || manual;
}

function reset(name, keepWind = false) {
  const wind = keepWind ? sim?.override : null;
  if (!keepWind && !handView) {
    camYaw = scenarios[name]?.spawn ? 0.98 : -0.86;
    camPitch = scenarios[name]?.spawn ? 0.22 : 0.072;
  }
  sim = new Simulation(name, name === 'manual' && sim?.terrain ? sim.course : name);
  if (wind) sim.setWind(wind.speed, wind.angle);
  accumulator = 0;
  rig.reset();
  trace = [];
  selectUI();
  advance();
  rig.interpolate(1);
  updateUI();
}
function takeControl() {
  if (sim.mode !== 'manual') {
    sim.mode = 'manual';
    sim.setWind(sim.baseSpeed, sim.baseAngle);
    selectUI();
  }
  setPlay(true);
}
function reflexLabel() {
  if (sim.savedStep) return sim.savedStep.side + ' catch';
  return rig.ground.doll ? sim.fall.reflex : '';
}
function advance() {
  sim.advance(manualInput());
  rig.evaluate(sim);
  const record = {
    course: sim.course,
    y: sim.position.y,
    verticalSpeed: sim.verticalSpeed,
    surfaceL: sim.support[0] ? (rig.feet[0].patch?.id ?? 'flat') : '',
    surfaceR: sim.support[1] ? (rig.feet[1].patch?.id ?? 'flat') : '',
    braking: sim.braking,
    time: sim.time,
    mode: sim.mode,
    state: sim.gait,
    x: sim.position.x,
    z: sim.position.z,
    facing: sim.yaw,
    speed: sim.speed,
    airX: sim.wind.x,
    airZ: sim.wind.z,
    steadySpeed: sim.baseSpeed,
    gustSpeed: sim.burst,
    dragNewtons: sim.windForce,
    pressureHeight: sim.pressureHeight,
    captureDistance: sim.capture,
    stepReach: sim.reach,
    fallAngle: sim.fall?.angle ?? 0,
    reflex: reflexLabel(),
    stepMargin: sim.fall?.saveMargin ?? sim.savedStep?.margin ?? '',
    headTimeToFloor: sim.fall?.headTime ?? '',
    firstBrace: sim.fall?.firstBrace ?? '',
    braceTime: sim.fall?.braceTime ?? '',
    coreContactTime: sim.fall?.coreTime ?? '',
    headContactTime: sim.fall?.headContactTime ?? '',
    contacts: sim.fall?.rise ? '' : (sim.fall?.contacts.join('|') ?? ''),
    landing: sim.fall?.landing ?? '',
    ragdollSpeed: rig.ground.doll ? sim.fall.rmsSpeed : 0,
    rise: sim.fall?.rise ?? 0,
    left: sim.support[0],
    right: sim.support[1],
    phase: sim.phase,
    clip: sim.fall
      ? (sim.fall.clip ?? 'ragdoll')
      : sim.terrainClip ||
        sim.transition?.key ||
        (sim.run > 0.5 ? 'run' : sim.active > 0.1 ? 'walk' : 'idle'),
    recovery: sim.recovery,
    steering: sim.steering,
  };
  trace.push(record);
  if (trace.length > 1800) trace.shift();
}
function saveTrace() {
  const rows = [
    Object.keys(trace[0]).join(','),
    ...trace.map((line) =>
      Object.values(line)
        .map((v) => (typeof v === 'number' ? v.toFixed(5) : v))
        .join(',')
    ),
  ];
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob([rows.join('\n')], { type: 'text/csv' }));
  link.download = 'windborne-' + sim.mode + '.csv';
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}
function drawCompass() {
  let marks = '';
  for (let i = 0; i < 60; i++) {
    const a = (TAU * i) / 60;
    const r = i % 5 ? 45 : 42;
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
    const a = (i * TAU) / 4;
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
}
function updateUI() {
  dirty = true;
  const angle = ((Math.round(sim.baseAngle) % 360) + 360) % 360;
  $('degrees').textContent = angle + '°';
  $('direction').textContent = [
    'North',
    'North east',
    'East',
    'South east',
    'South',
    'South west',
    'West',
    'North west',
  ][Math.round(angle / 45) % 8];
  $('needle').setAttribute('transform', 'rotate(' + angle + ' 68 68)');
  $('dial').setAttribute('aria-valuenow', angle);
  const speed = sim.baseSpeed;
  $('speed').textContent = speed.toFixed(1);
  $('gustLabel').textContent = sim.burst ? 'Wind now' : 'Gust adds';
  $('gustSpeed').textContent =
    (sim.burst ? sim.windSpeed.toFixed(1) : '+' + gustSpeed(speed).toFixed(1)) + ' m/s';
  $('strength').value = speed;
  $('strength').style.setProperty('--fill', speed * 4 + '%');
  $('restore').hidden = !sim.override || sim.mode === 'manual';
  const duration = scenarios[sim.mode].length;
  if (duration) {
    const timeLabel = (t) => '0:' + String(Math.floor(t)).padStart(2, '0');
    $('time').value = sim.time;
    $('time').style.setProperty('--fill', (sim.time * 100) / duration + '%');
    $('clock').textContent = timeLabel(sim.time) + ' / ' + timeLabel(duration);
  }
  if (debug) {
    const from = sim.velocity.clone().sub(sim.wind);
    const relative = (Math.atan2(from.dot(sim.left), from.dot(sim.forward)) * 360) / TAU;
    const bearing =
      from.length() < 0.05
        ? 'Still'
        : Math.abs(relative) < 0.5
          ? 'Ahead'
          : Math.abs(relative) > 179.5
            ? 'Behind'
            : Math.round(Math.abs(relative)) + '° ' + (relative > 0 ? 'left' : 'right');
    const fields = [
      ['State', sim.gait],
      ...(sim.terrain
        ? [
            [
              'Footing',
              sim.fall
                ? sim.fall.rise
                  ? 'Rising'
                  : sim.fall.contacts.length
                    ? 'Contact'
                    : 'Airborne'
                : sim.braking > 0.5
                  ? 'Braking'
                  : sim.narrow > 0.5
                    ? 'Balancing'
                    : sim.transfer
                      ? 'High step'
                      : sim.rough > 0.4
                        ? 'Uneven'
                        : 'Level',
            ],
            ['Elevation', sim.position.y.toFixed(2) + ' m'],
          ]
        : []),
      ['Speed', sim.speed.toFixed(2) + ' m/s'],
      ['Wind', sim.windSpeed.toFixed(1) + ' m/s'],
      ['Drag', Math.round(sim.windForce) + ' N'],
      ['Air from', bearing],
      [
        'Support',
        sim.fall
          ? sim.fall.rise
            ? 'Ground'
            : sim.fall.contacts.length === 1
              ? '1 contact'
              : sim.fall.contacts.length + ' contacts'
          : ['Flight', 'Left', 'Right', 'Both'][Number(sim.support[0]) + 2 * Number(sim.support[1])],
      ],
      ['Steering', Math.round(sim.steering * 100) + '%'],
      reflexLabel() && sim.fall?.reflex !== 'Settling'
        ? ['Reflex', reflexLabel()]
        : sim.fall
          ? sim.fall.landing
            ? ['Landing', sim.fall.landing]
            : ['Body speed', sim.fall.rmsSpeed.toFixed(2) + ' m/s']
          : ['Step phase', sim.phase.toFixed(2)],
    ];
    $('values').innerHTML = fields
      .map(([k, v]) => '<div class="row"><span>' + k + '</span><b>' + v + '</b></div>')
      .join('');
  }
}
function adjustWind(speed, angle) {
  sim.setWind(speed, ((angle % 360) + 360) % 360);
  updateUI();
}
function togglePanel(open) {
  $('sliders').hidden = !open;
  $('collapse').setAttribute('aria-expanded', String(open));
  if (open && compact.matches && debug) toggleDebug();
}
function toggleDebug() {
  debug = !debug;
  $('stats').hidden = !debug;
  $('inspect').setAttribute('aria-pressed', String(debug));
  if (compact.matches && debug) togglePanel(false);
  updateUI();
}
function toggleClean() {
  dirty = true;
  $('show').hidden = !document.body.classList.toggle('clean');
  resize();
}
function gust() {
  sim.gust();
  setPlay(true);
  $('gust').animate([{ transform: 'scale(.96)' }, { transform: 'scale(1)' }], { duration: 220 });
}
function restart() {
  reset(sim.mode, true);
  setPlay(true);
}
function advanceFrame() {
  setPlay(false);
  advance();
  rig.interpolate(1);
  updateUI();
}
function input() {
  drawCompass();
  togglePanel(!compact.matches);
  compact.onchange = () => togglePanel(!compact.matches);
  $('collapse').onclick = () => togglePanel($('sliders').hidden);
  $('play').onclick = () => setPlay(!playing);
  $('rate').onclick = cycleSpeed;
  $('restart').onclick = restart;
  $('gust').onclick = gust;
  $('inspect').onclick = toggleDebug;
  $('hide').onclick = $('show').onclick = toggleClean;
  $('export').onclick = saveTrace;
  $('calm').onclick = () => {
    sim.gusts = [];
    adjustWind(0, sim.baseAngle);
  };
  $('restore').onclick = () => {
    const { speed, angle } = script(sim.mode, sim.time);
    sim.override = null;
    sim.baseSpeed = speed;
    sim.baseAngle = angle;
    updateUI();
  };
  $('strength').oninput = (e) => adjustWind(+e.target.value, sim.baseAngle);
  $('choose').onclick = () => {
    $('menu').hidden = !$('menu').hidden;
    $('choose').setAttribute('aria-expanded', String(!$('menu').hidden));
    if (!$('menu').hidden)
      $('menu').querySelector('[aria-current=true]')?.scrollIntoView({ block: 'nearest' });
  };
  Object.entries(scenarios).forEach(([key, scene], i) => {
    const entry = document.createElement('button');
    entry.dataset.key = key;
    entry.innerHTML =
      '<span>' + (key === 'manual' ? '↗' : String(i + 1).padStart(2, '0')) + '</span>' + scene.name;
    entry.onclick = () => {
      if (key === 'manual') takeControl();
      else {
        reset(key);
        setPlay(true);
      }
    };
    $('menu').appendChild(entry);
  });
  document.addEventListener('pointerdown', (e) => {
    if (!e.target.closest('#menu,#choose')) {
      $('menu').hidden = true;
      $('choose').setAttribute('aria-expanded', 'false');
    }
  });
  $('time').oninput = (e) => {
    const t = +e.target.value;
    setPlay(false);
    reset(sim.mode, true);
    while (sim.time + STEP / 2 < t) advance();
    rig.interpolate(1);
    updateUI();
  };
  const dial = $('dial');
  const dialMove = (e) => {
    const r = dial.getBoundingClientRect();
    const x = e.clientX - r.left - r.width / 2,
      y = e.clientY - r.top - r.height / 2;
    if (Math.hypot(x, y) > 6) adjustWind(sim.baseSpeed, Math.round((Math.atan2(x, -y) * 360) / TAU));
  };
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
      adjustWind(sim.baseSpeed, sim.baseAngle + delta * (e.shiftKey ? 15 : 1));
    }
  };
  let resume = false;
  $('help').onclick = () => {
    resume = playing;
    setPlay(false);
    $('guide').showModal();
  };
  $('guide').onclose = () => setPlay(resume);
  $('close').onclick = () => $('guide').close();
  const actions = {
    Space: () => setPlay(!playing),
    KeyR: restart,
    KeyG: gust,
    KeyT: cycleSpeed,
    KeyI: toggleDebug,
    KeyJ: () => focusHand(!handView ? 'Right' : handView === 'Right' ? 'Left' : null),
    KeyH: toggleClean,
    Period: advanceFrame,
    Slash: () => $('help').click(),
    Escape: () => {
      if (handView) focusHand(null);
      if (!$('menu').hidden) $('choose').click();
      if (!$('show').hidden) toggleClean();
    },
  };
  addEventListener('keydown', (e) => {
    if ($('guide').open || e.altKey || e.ctrlKey || e.metaKey || e.repeat) return;
    if (/^Key[WASD]$/.test(e.code) || e.code.startsWith('Shift')) {
      keys.add(e.code);
      if (!e.code.startsWith('Shift')) takeControl();
    }
    if (actions[e.code]) {
      if (e.code === 'Space' && document.activeElement?.matches('button:focus-visible')) return;
      e.preventDefault();
      actions[e.code]();
    }
  });
  addEventListener('keyup', (e) => keys.delete(e.code));
  addEventListener('blur', () => {
    keys.clear();
    stick.set(0, 0, 0);
    prior = 0;
  });
  document.addEventListener('visibilitychange', () => {
    prior = 0;
  });
  const joystick = $('joystick');
  const steer = (e) => {
    const r = joystick.getBoundingClientRect();
    stick.set(e.clientX - r.left - 48, 0, e.clientY - r.top - 48).clampLength(0, 34);
    joystick.firstElementChild.style.transform = 'translate(' + stick.x + 'px,' + stick.z + 'px)';
    if (stick.length() < 6) stick.set(0, 0, 0);
  };
  joystick.onpointerdown = (e) => {
    joystick.setPointerCapture(e.pointerId);
    takeControl();
    steer(e);
  };
  joystick.onpointermove = (e) => {
    if (joystick.hasPointerCapture(e.pointerId)) steer(e);
  };
  joystick.onlostpointercapture = () => {
    stick.set(0, 0, 0);
    joystick.firstElementChild.style.transform = '';
  };
  $('touchRun').onclick = () => {
    touchRun = !touchRun;
    $('touchRun').setAttribute('aria-pressed', String(touchRun));
  };
  const pointers = new Map();
  const span = () => {
    const [a, b] = pointers.values();
    return Math.hypot(a.x - b.x, a.y - b.y);
  };
  canvas.onpointerdown = (e) => {
    canvas.setPointerCapture(e.pointerId);
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  };
  canvas.onpointermove = (e) => {
    const loc = pointers.get(e.pointerId);
    if (!loc) return;
    const oldSpan = pointers.size === 2 ? span() : 0;
    if (pointers.size === 1) {
      camYaw -= (e.clientX - loc.x) * 0.007;
      camPitch = clamp(camPitch + (e.clientY - loc.y) * 0.006, -0.075, 1.3);
    }
    loc.x = e.clientX;
    loc.y = e.clientY;
    if (oldSpan) dist = clamp((dist * oldSpan) / Math.max(1, span()), 1.75, 8.5);
    dirty = true;
  };
  canvas.onlostpointercapture = (e) => pointers.delete(e.pointerId);
  canvas.onwheel = (e) => {
    e.preventDefault();
    dist = clamp(dist * Math.exp(e.deltaY * 0.0009), 1.75, 8.5);
    dirty = true;
  };
}

function inspector() {
  const group = new T.Group();
  scene.add(group);
  const joints = rig.ground.parts.map((part) => {
    const marker = new T.Mesh(
      new T.SphereGeometry(0.018, 10, 8),
      new T.MeshBasicMaterial({ depthTest: false, transparent: true, opacity: 0.87 })
    );
    marker.renderOrder = 5;
    group.add(marker);
    return { marker, part };
  });
  const arrows = [0xffffff, 0x66f4d0, 0xffda8b].map((color) => {
    const a = new T.ArrowHelper(dir(0), vector(), 1, color);
    group.add(a);
    return a;
  });
  const targets = rig.feet.map(() => {
    const mat = new T.MeshBasicMaterial({ color: 0x66f4d0, side: T.DoubleSide });
    const ring = new T.Mesh(new T.RingGeometry(0.117, 0.126, 44).rotateX(-Math.PI * 0.5), mat);
    const cross = new T.Group();
    for (const angle of [0, Math.PI / 2]) {
      const arm = new T.Mesh(new T.BoxGeometry(0.14, 0.009, 0.012), mat);
      arm.rotation.y = angle;
      cross.add(arm);
    }
    group.add(ring, cross);
    return { ring, cross };
  });
  return () => {
    group.visible = debug && $('show').hidden;
    if (!group.visible) return;
    for (const { marker, part } of joints) {
      marker.visible = !!rig.ground.doll;
      if (!marker.visible) continue;
      const touching = sim.fall.contacts.includes(part.key);
      part.bone.getWorldPosition(marker.position);
      marker.material.color.setHex(touching ? 0xffda8b : 0x66f4d0);
      marker.scale.setScalar(touching ? 1.35 : 0.85);
    }
    [sim.desired, sim.velocity, sim.wind].forEach((v, i) => {
      const a = arrows[i];
      a.position.copy(sim.position);
      a.position.y += i === 2 ? (sim.fall ? Math.max(...sim.body.heights) + 0.38 : 1.77) : 0.05 + i * 0.02;
      a.visible = v.lengthSq() > 0.001;
      if (a.visible) {
        a.setDirection(v.clone().normalize());
        a.setLength(
          i === 0
            ? 0.73
            : i === 1
              ? Math.min(1.6, 0.46 + v.length() * 0.31)
              : Math.min(1.7, 0.5 + v.length() * 0.045),
          0.1,
          0.07
        );
      }
    });
    rig.feet.forEach((f, i) => {
      const { ring, cross } = targets[i];
      if (sim.fall || !f.anchor) {
        ring.visible = cross.visible = false;
        return;
      }
      ring.visible = f.planted;
      ring.position.copy(f.anchor);
      ring.position.y += 0.019;
      ring.quaternion.setFromUnitVectors(up, f.patch?.normal ?? up);
      cross.visible = !f.planted;
      cross.position.copy(f.landing);
      cross.position.y += 0.021;
      cross.quaternion.setFromUnitVectors(up, f.targetPatch?.normal ?? up);
    });
  };
}
function resize() {
  render.setPixelRatio(Math.min(devicePixelRatio, 1.65));
  render.setSize(innerWidth, innerHeight);
  frameCamera();
}
function frameCamera() {
  dirty = true;
  cam.aspect = innerWidth / innerHeight;
  const x = compact.matches || !$('show').hidden ? 0 : Math.min(innerWidth * 0.08, 128);
  let y = 0;
  const portrait = compact.matches && cam.aspect < 1;
  framing = portrait ? 1.2 : 1;
  if (portrait && $('show').hidden && !$('sliders').hidden) {
    // Keep the entire stride in the space between the wind controls and timeline.
    const top = $('windPanel').getBoundingClientRect().bottom;
    const bottom = $('transport').getBoundingClientRect().top;
    y = (innerHeight - top - bottom) / 2;
    framing = Math.max(framing, (0.84 * innerHeight) / Math.max(100, bottom - top));
  }
  cam.setViewOffset(innerWidth, innerHeight, x, y, innerWidth, innerHeight);
  cam.updateProjectionMatrix();
}
function frame(ms) {
  const elapsed = prior ? Math.min(0.1, (ms - prior) * 0.001) : 0;
  prior = ms;
  if (!playing && !dirty) return;
  let changed = false;
  const dt = playing ? elapsed * rate : 0;
  if (playing) {
    accumulator += dt;
    while (accumulator >= STEP) {
      accumulator -= STEP;
      if (sim.time >= scenarios[sim.mode].length && sim.mode !== 'manual') reset(sim.mode, true);
      else advance();
      changed = true;
    }
    rig.interpolate(accumulator / STEP);
  }
  if (changed) updateUI();
  const focus = rig.group.position.clone();
  const fall = sim.fall;
  const upright = sim.terrain && fall ? T.MathUtils.smoothstep(fall.rise, 0.74, 1) : 0;
  const down = (fall?.framing ?? 0) * (1 - upright);
  if (sim.terrain && fall) {
    const chest = rig.bones.Spine2.getWorldPosition(new T.Vector3());
    // Match the walking camera before the recovery state is released.
    focus.y = T.MathUtils.lerp(chest.y - 0.21, focus.y + 0.805, upright) + 0.42 * down;
  } else focus.y += 0.805 - 0.32 * down;
  // Keep the full length of a fallen character visible on a portrait screen.
  const horizontalFit = 0.93 / cam.aspect;
  let distance = dist * T.MathUtils.lerp(framing, Math.max(framing, horizontalFit), down);
  if (handView) {
    const key = handView + 'Hand';
    rig.bones[key].getWorldPosition(focus);
    focus.lerp(rig.bones[key + 'Middle1'].getWorldPosition(new T.Vector3()), 0.76);
    distance = 0.19 * dist * framing;
  }
  cam.position.copy(focus).addScaledVector(dir(camYaw), Math.cos(camPitch) * distance);
  cam.position.y += Math.sin(camPitch) * distance + (handView ? 0.18 * distance : 0.62) * down;
  if (sim.terrain) {
    for (let i = 1; i <= 12; i++) {
      const t = i / 12,
        p = focus.clone().lerp(cam.position, t);
      const h = surfaceAt(p.x, p.z).y;
      const clearance = handView ? t * 0.095 : 0.18;
      cam.position.y += Math.min(Math.max(0, h + clearance - p.y) / t, distance * 0.4);
    }
  }
  cam.lookAt(focus);
  world(sim, rig, cam);
  inspect();
  render.render(scene, cam);
  dirty = false;
}
async function start() {
  render = new T.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
  render.shadowMap.enabled = true;
  render.shadowMap.type = T.PCFSoftShadowMap;
  const [asset, bank, extra, physics] = await Promise.all([
    new GLTFLoader().loadAsync('boy.glb'),
    fetch('motion/accad.json').then((r) => r.json()),
    fetch('motion/terrain.json').then((r) => r.json()),
    window.Ammo({ locateFile: (name) => '/addons/libs/' + name }),
  ]);
  rig = new Rig(asset.scene, withTerrain(bank, extra), physics);
  scene.add(rig.group);
  world = createWorld(scene);
  inspect = inspector();
  input();
  resize();
  addEventListener('resize', resize);
  new ResizeObserver(frameCamera).observe($('windPanel'));
  const scenario = new URLSearchParams(location.search).get('scenario');
  reset(Object.hasOwn(scenarios, scenario) ? scenario : 'traverse');
  frame(0);
  $('loading').hidden = true;
  render.setAnimationLoop(frame);
}
start().catch((e) => {
  $('loading').textContent = 'Could not load the demo. ' + e.message;
  console.error(e);
});
