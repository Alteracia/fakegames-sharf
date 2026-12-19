# Windborne

A separate Three.js study of a character walking, running and recovering balance in changing wind. All playback assets are local. The original project and its launch command remain available.

## Launch

Run `node wind-demo/server.js` from the repository root and open [the demo](http://127.0.0.1:5174/). Use Node.js 22 or later with the repository’s `three` dependency installed. On a fresh checkout, install the locked package with `npm ci` in the root. The supplied `boy-updated/boy character 3d model.glb` must be present.

For a different port in PowerShell, set `$env:WIND_PORT = '5175'` before launching. The server binds to loopback only. Use Ctrl+C to stop it. A browser with hardware accelerated WebGL 2 is recommended.

## Try it

1. Watch **Ridge walk**. The first side gust arrives about seven seconds in. Orbit with the mouse and watch the boy catch his weight, then return to a run.
2. Open the scenario menu at the bottom left. Choose **Into the wind** and compare the run before the headwind and the shorter steps at peak wind. Try **Changing course** for a continuous sweep through all angles.
3. Choose **Side gusts** and pause just before the three second mark. Use the period key to step forward. Turn on the inspector to see when each foot is bearing weight. The gust reverses before the first recovery finishes.
4. Choose **Manual control**, or press a movement key at any time. Stand still, drag the compass to choose the wind source, then trigger a gust. Steer against the push and watch the steering percentage recover.

| Action | Control |
| --- | --- |
| Move relative to the camera | WASD or the touch stick |
| Run | Hold Shift or toggle Run on a touch screen |
| Set wind | Drag the source dot on the compass and adjust the speed slider. The arrow points downwind. |
| Trigger a gust | G or Trigger gust |
| Orbit and zoom | Drag the scene and scroll |
| Play or pause | Space or the round playback button |
| Change speed | T cycles through full, half and quarter speed |
| Advance one simulation update | Period |
| Restart | R |
| Seek in a scenario | Drag the timeline. Playback pauses at the selected point. |
| Inspect motion | I |
| Hide or show controls | H |
| Help | ? |

Wind direction is a bearing in the world. North is positive Z and east is negative X. Orbiting never rotates the wind. The Wind panel shows the steady setting. The inspector shows the combined flow during gusts. Changing the slider or compass overrides scripted weather until you select **Resume scenario wind** or choose a scenario again.

**Replay** reconstructs the scenario inputs from the start. Restarting keeps a manual wind override. Scrubbing does not reproduce extra gusts you triggered yourself. Choose a scenario again to restore its original conditions. The inspector exports up to 30 seconds of recent motion as CSV, including foot contacts, steering and the world velocity of the air.

## How movement works

- `simulation.js` advances the world at 60 fixed updates per simulated second. The direction the boy wants to face is separate from his velocity. Wind adds the difference between relative airflow drag and the drag already implicit in his calm gait. The controller applies steering and braking while a boot is supporting him.
- `motion.js` samples the prepared clips into an independent pose and blends them by foot phase, speed, turning and transitions. The controller owns horizontal travel. The clips supply rhythm, sway, bounce and joint motion.
- `rig.js` adds recoil and a slower counterlean through the hips, spine, head and arms. Two leg solves keep contact points fixed during support, including heel and toe roll. The next footfall adapts to velocity, reach, phase and the direction of a stumble.
- `world.js` builds the environment and moves the grass, seeds and wind streaks with the same wind vector. `app.js` handles playback, interpolation, input, camera and inspection.

This is a tuned balance model on level ground. The character is scaled to 1.62 scene metres for the simulation. The coefficients, thresholds and posture limits are design choices. The model approximates air drag and weight transfer. Strong gusts can cause a stumble and recovery. No ragdoll or collision system is involved. The landscape is decorative.

## Verify

Run `node wind-demo/tools/verify.mjs` from the root. This checks the actual skinned boot geometry, contact anchors, direction of drift and lean, running flight, gust reversal, reduced steering, return to rest and the order of events at simulated render rates of 30, 60 and 120 Hz. These are deterministic motion checks. Rendering speed depends on the GPU.

## Rebuild the motion bank

The prepared file is included. This optional step needs Python with NumPy and SciPy. It was tested with Python 3.13, NumPy 2.4 and SciPy 1.18.

1. Put the [original ACCAD Male 1 archive](https://accad.osu.edu/sites/accad.osu.edu/files/Male1_bvh.zip) in `wind-demo/.work/Male1_bvh.zip`. Create the directory if needed. Leave the archive zipped.
2. Run `python wind-demo/tools/prepare.py --walk-only` for the single walk sample or `python wind-demo/tools/prepare.py` for the full bank. The converter verifies the archive hash before using the inspected frame ranges.
3. Repeat the verification and compare the calm reference from the front and side.

See [motion credits and license](CREDITS.md) for recording IDs and adaptations.
