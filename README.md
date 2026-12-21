# Windborne

Explore one meadow with a free camera. Change the wind, follow a gust over the walls, listen to the chime, and watch a moving gate change the shelter behind it. The environment demo lives on `demo-wind-environment`. The earlier wind demo stays on `v2`, and the character work stays on `main`.

## Start the demo

Use Node.js 22 or later. Run `npm ci` once, then `npm start` and open [the local demo](http://127.0.0.1:5174/) in a browser with WebGL 2. All assets and the physics library load locally. Set `$env:WIND_PORT = '5186'` in PowerShell before starting to use a different port.

## Try a gust

1. **Compare the walls.** Start with wind from 0° at 12 m/s. Choose **Low wall** in the camera menu. The red ribbon at 1.6 m streams over the wall while the yellow one at 0.5 m hangs in shelter. Select **High wall** to see a calm region that extends about 2.5 m behind the wall. Switch the wind field between heights to inspect the edges. Turn the wind to 180° and watch the shelter change sides.
2. **Spread a fire.** Select **Hearth**. Set 90° at 12 m/s. Hold the wind steady for several seconds to dry both crates, ignite the first and spread fire to the second. Return to 0° and give the spray time to put both fires out. Select either crate to inspect its wetness.
3. **Hear the chime.** Select **Chime** and turn the dial. Each metal tube plays a different note when the clapper touches it. Click or press a key to allow sound. Try Calm and let the pendulums settle.
4. **Break the gate and trees.** Set 0° and 12 m/s again. Select **Overview**, slow time and press **G**. The gate can tear loose, the old tree can snap and the oak can uproot. Pause and orbit the pieces to inspect their shadows in the wind field. Reset before trying different strengths or directions. A broadside gust puts more load on the gate than one blowing along its edge.

## Controls

| Action | Input |
| --- | --- |
| Wind direction | Drag the compass, or focus it and use the arrow keys. Hold Shift for 15° steps. The bearing is where the wind comes from and stays fixed in the world. |
| Speed and gust | Slide between 0 and 25 m/s. **G** starts a fresh 1.65 second gust at the current bearing. At its peak it adds 26 m/s plus the steady speed. **Calm** clears both. |
| Fly | WASD moves the camera. Q/E moves down/up. Hold Shift to speed up. Drag to look and scroll to move closer. |
| Focus and orbit | Select an object in the scene or camera menu. Drag to orbit and scroll to zoom. Esc releases focus. Home restores the overview. |
| Wind field | **I** or **V** shows local wind arrows and blue shelter markers. Longer arrows mean stronger wind. Use the height selector to isolate a layer. |
| Playback | Space pauses. **T** cycles 1×, 0.5× and 0.25×. A period advances one step. Camera controls stay active while paused. |
| Reset | **R** restores all props, temperatures, moisture, sound and particles. The camera mode and steady wind settings remain. |
| Interface | **H** hides or restores the interface. **?** opens the guide. The wind icon toggles the controls on small screens. |

## Model and limits

- `environment-wind.js` combines the steady wind and gust as vectors. A ray toward the wind source tests oriented boxes. A wall shelters roughly 1.25 times its height, with a short return to full speed. Flow bends near the sides and top. Low debris and small rocks provide no shelter, but still stop particles.
- `environment-model.js` advances the scene at 60 fixed steps per second. It samples forces across the gate and tree crowns. Particles test their paths against the previous and current poses of obstacles. The first contact applies water or heat. Wet surfaces resist ignition and heat dries them. The chime uses coupled pendulums.
- `environment-physics.js` uses Ammo/Bullet for loose panels, trunks and crowns. The wind, overlay and contact tests follow the pieces. `environment-scene.js` and `environment-landscape.js` draw the scene. The camera, playback and synthesized chime sound live in `environment-app.js`.
- This is a stylized demonstration. The model approximates deflection, collisions, material temperatures and structural loads. The background hills and distant trees are scenery. The fabric uses a flexible mesh and a simplified contact surface. There is no pressure solver or fuel depletion.

## Verification

Run `npm run test:environment` for the environment tests, or `npm test` to include the inherited character checks. The environment scenarios compare event order and body positions at 30, 60 and 120 display updates per second. These are repeatability checks, not rendering benchmarks. Use the experiments above to review visuals, controls and sound in the browser.
