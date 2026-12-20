# Sharf character core

The `main` branch contains the Three.js character, motion banks, wind response, foot placement and active Bullet ragdoll. The playable demo, camera, inspector and web server live on [v2](https://github.com/Alteracia/fakegames-sharf/tree/v2). This branch has no browser entry page.

Use Node 22.13 or later and run `npm ci` followed by `npm test`. The tests load the real GLB and WASM, exercise the game API and replay recorded input sequences at 30, 60 and 120 Hz. The scenario driver lives only in `tools/scenarios.mjs`.

## Integrate with a game

The host owns the scene, camera, player input, AI policy and game clock. Import the ES module from [index.js](index.js). Use a bundler that resolves `three` and `three/addons`. Serve these files under the indicated URLs or change the example paths.

| Source | Example public URL |
| --- | --- |
| `boy-updated/boy character 3d model.glb` | `/character/boy.glb` |
| `motion/accad.json`, `motion/terrain.json` | `/character/accad.json`, `/character/terrain.json` |
| `node_modules/three/examples/jsm/libs/ammo.wasm.js` and `ammo.wasm.wasm` | `/physics/` with both filenames unchanged |

Load `<script src="/physics/ammo.wasm.js"></script>` before the game module. Serve WASM as `application/wasm`. The example assumes an existing Three.js scene.

```js
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { WindCharacter, STEP } from './index.js';

async function json(url) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(url + ' returned ' + response.status);
  return response.json();
}

const [asset, motion, terrainMotion, physics] = await Promise.all([
  new GLTFLoader().loadAsync('/character/boy.glb'),
  json('/character/accad.json'),
  json('/character/terrain.json'),
  window.Ammo({ locateFile: name => '/physics/' + name }),
]);
const boy = new WindCharacter({
  model: asset.scene, motion, terrainMotion, physics, spawn: [-5, -7],
});
scene.add(boy.group);
```

Give each actor a separate skeleton and mesh geometry. The rig adjusts skin weights at the boots. Share the motion data and initialized Ammo module. Keep the parent transform at identity because contacts use world coordinates. Call `boy.dispose()` on removal to release active Bullet objects and detach the group. The host manages GPU resources.

## Player wind and AI intent

A useful starting policy is to let the AI walk toward a waypoint and let the player influence its path through wind. This sample pursues one target without pathfinding. Queue a gust on the button press so a render frame with zero or several physics steps still delivers exactly one request.

```js
const wind = { speed: 5, angle: 90 };
const goal = { x: -5, z: 2 };
let pendingGust = false;
let accumulator = 0;

export function onGustPressed() {
  pendingGust = true;
}

// Call once per render frame before rendering. Supply elapsed seconds.
export function update(seconds) {
  accumulator += Math.min(seconds, 0.1);
  while (accumulator >= STEP) {
    const { position, fall } = boy.state;
    const dx = goal.x - position.x;
    const dz = goal.z - position.z;
    const intent = fall || Math.hypot(dx, dz) < 0.25
      ? { pace: 0 }
      : { pace: 1, yaw: Math.atan2(dx, dz) };
    boy.step({ intent, wind, gust: pendingGust });
    pendingGust = false;
    accumulator -= STEP;
  }
  boy.interpolate(accumulator / STEP);
}
```

- **AI** supplies `pace` each tick, with 0 for idle, 1 for walking and 2 for running. Yaw is in radians from +Z toward +X. Omitted intent means idle. The body turns gradually toward the requested heading. Calm targets are 1.08 and 3.48 m/s before terrain and turning limits.
- **Player** sets air speed in m/s and the wind source angle in degrees. At 0° air moves toward −Z, at 90° toward +X, at 180° toward +Z and at 270° toward −X. Omit wind to retain the last setting. Send zero speed for calm. A gust uses the current source and replaces any previous pulse.
- **Feedback** comes from the live state returned by `step`. Read `position`, `velocity`, `gait`, `support` (left, right), `steering` (0–1), `braking` and `fall`. Clone vectors before retaining history. During a fall the ragdoll owns movement. Replan from the actual landing position when control returns. An AI repeatedly pressing toward a cliff may need a new waypoint.
- **Timing** uses one idle initialization tick and one fixed 1/60 s update per step. Interpolation only changes the rendered pose. Keep simulation inputs independent of the display rate.

## How wind changes motion

[forces.js](forces.js) computes relative air velocity by subtracting body velocity from wind. Drag scales with air density, exposed area and relative speed squared. Facing and arm spread change the area. Height and crouch change exposure and the pressure lever. [simulation.js](simulation.js) subtracts the drag already represented in still-air locomotion. A headwind slows forward progress and leans the body into the load. A tailwind assists it. Crosswinds create lateral drift and a balancing lean. The player can influence travel while the AI keeps its intended heading.

A gust adds a peak of `26 + steady speed` m/s. It ramps up for 0.13 s, holds through 0.49 s and fades by 1.65 s. The steady wind is still present. A wider stance gives the body more leverage. A raised foot leaves less support until touchdown. The balance model compares projected momentum with available contact points and reachable steps. A stumble reduces steering. If a corrective step fails, the rig hands its current pose and velocity to Bullet.

[ragdoll.js](ragdoll.js) simulates 16 bodies and 15 joints at 240 Hz. [reflexes.js](reflexes.js) drives protective reaches, knee flexion and head protection. [ground.js](ground.js) chooses a stance once and blends into a seated or prone get-up. After a gust subsides, terrain recovery starts after 0.23 s of quiet contact, after 0.72 s of supported settling following impact, or at a 2.4 s fall timeout. The rise lasts 2.32 or 2.72 s. Near obstacles, temporary limb and head intersections keep the movement smooth. A fresh gust can interrupt it. Steering returns over 0.6 s.

## Terrain and level integration

Omit `spawn` for the flat reference plane at the origin. Pass `[x, z]` in metres to use the included terrain. Y is up. Example starts are `[-5, -7]` for hills, `[-5, 5.25]` for stones, `[0, -1.15]` for the log and `[7.4, -1.6]` for the cliff.

[traversal.js](traversal.js) previews momentum and intended travel to brake near drops, shorten steps on steep grass and center steps along the log. [rig.js](rig.js) blends recorded gait with terrain motion, shifts weight between legs, locks planted soles and adjusts pelvis height and knee bend. Narrow support reduces tolerance to sideways gusts. Terrain affects contact and balance. Wind does not flow around obstacles.

The included terrain is a shared static level. A Three.js mesh added to your scene does not automatically participate in collision. For a new level, adapt [terrain.js](terrain.js) together with the log-specific assumptions in traversal. Keep `surfaces` (triangle lists consumed by Bullet), `surfaceAt(x,z,ceiling,low)` (highest eligible surface), `below(point)` and the sole samples consistent. Preserve layered queries so a body below a bridge can reach the lower floor. Re-run the bank, ledge, rock and under-log tests against the new geometry.

## Assets

The prepared JSON files are ready to load. [tools/prepare.py](tools/prepare.py) is an offline conversion tool. See [CREDITS.md](CREDITS.md) for recording sources, adaptations and licensing notes. Confirm rights to the supplied character separately before distributing the game.
