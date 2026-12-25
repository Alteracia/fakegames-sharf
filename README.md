# Windborne

Explore a rocky northern island with a free camera. Steer the wind to build waves, throw spray over the rocks and put out a coastal fire. Press Home to visit the meadow with its shelter, chime, fire and breakage experiments. The environment demo lives on `demo-wind-environment`. The earlier wind demo stays on `v2`, and the character work stays on `main`.

## Start the demo

Use Node.js 22 or later. Run `npm ci` once, then `npm start` and open [the local demo](http://127.0.0.1:5174/) in a browser with WebGL 2. All assets and the physics library load locally. Set `$env:WIND_PORT = '5186'` in PowerShell before starting to use a different port.

## Explore the grove

The demo opens at **Grove** with a wind from 0° at 12 m/s. All 19 island trees can burn, snap or uproot. The distant tree line is scenery.

1. Choose **Autumn** beside the lighting button. Watch the grass ripple and loose leaves drift from the birches. Press **Space**, compare **Late summer** and **First snowfall**, and press **L** to change the light. The season changes the plants and snow cover without advancing the simulation.
2. Select **Oak** in the camera menu or click its trunk. Choose **Ignite tree**, then press **G**. The burning oak topples onto its trunk and larger forks. The lower twigs fold against the ground. Once the tree settles, change the bearing and trigger another gust. Wind alone leaves the log in place. Other falling trees can still hit it.
3. Press **R**, select **Shore pine**, and trigger a gust at 0° and 12 m/s. Watch the trunk bob in the surf. Depending on the wave and fall angle, one end can rest against the beach. Wet wood resists ignition. Water cools submerged wood. Use **Home** for the wider meadow and **North Shore** for the original opening view.

## Watch the surf

1. Select **North Shore** and set the wind to 0° at 12 m/s. Watch the water split around the rocks, leaving dark wet bands as the foam recedes. The readout shows the brazier and the average wetness of the two posts.
2. Press **G** as a crest approaches the rocks. Fine mist blows inland and larger drops fall sooner. Enough spray can extinguish the fire. A gust between breakers can miss. For a repeatable example, press **R** and trigger a gust about one second later at normal speed.
3. Choose **Breakers** and press **T** for half speed. Drag left to orbit out to sea and look back at the rock. Watch a sheet of water climb the face and wrap around both sides. The lip rolls over and tears into spray and mist. Pause with **Space** and press **.** to follow the droplets back down and watch foam collect around the rock. Press **T** twice more to return to normal speed.
4. While paused, press **L** or click **Daylight** to compare the same wave at sunset and in moonlight. Orbit down toward the water to see reflections stretch across the ripples. From above, look for moving bands of light on the sand and submerged rocks.
5. Resume, reset, turn the wind to **180°** and allow 3–5 seconds for the old swells to fade. Try another gust. The strongest surf now hits the south shore. Choose **Calm** to let the water settle.

## Explore the meadow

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
| Season | Select late summer, autumn or first snowfall beside the lighting control. The selection survives reset. |
| Lighting | **L** cycles through daylight, sunset and moonlight without advancing the simulation. |
| Playback | Space pauses. **T** cycles 1×, 0.5× and 0.25×. A period advances one step. Camera controls stay active while paused. |
| Reset | **R** restores all props, temperatures, moisture, sound and particles. The camera mode and steady wind settings remain. |
| Interface | **H** hides or restores the interface. **?** opens the guide. The wind icon toggles the controls on small screens. |

## Model and limits

- `environment-wind.js` combines the steady wind and gust as vectors. A ray toward the wind source tests oriented boxes. A wall shelters roughly 1.25 times its height, with a short return to full speed. Flow bends near the sides and top. Low debris and small rocks provide no shelter, but still stop particles.
- `environment-coast.js` stores the beach and the rock faces on a 20 cm grid. In `environment-surf.js`, incoming waves slow and steepen in shallower water. A steep face struck by a fast-rising wave throws a taller fan of spray. Airborne drops share the fountain’s wetting and cooling rules. Foam drifts with the wash until the water retreats, then fades on the exposed surface.
- `environment-water.js` follows each crest with a curved sheet that folds forward and drops into the shallows. The overhang is visual. Collisions use the underlying wave height and the current faces of obstacles, even outside the camera view. Buoyancy applies to fallen trees. The demo omits volumetric fluid flow and flooding.
- `environment-water-maps.js` generates seamless ripples, foam pools, fine bubbles and light patterns. The water refracts the visible scene and distorts a lower-resolution reflection taken at mean sea level. Depth controls how much of the seabed shows through.
- `environment-surf.js` traces the waterline in both directions from each rock impact. Nearby contacts share one sheet. `environment-splash.js` connects the samples into a continuous mesh that curls over and develops irregular holes as it falls. The sheet approximates the bulk water. At the breaking edge, individual drops and mist enter the wind and contact simulation. Falling water adds foam to the backwash.
- `environment-model.js` advances the scene at 60 fixed steps per second. It samples forces across the gate and tree crowns. Particles test their paths against the previous and current poses of obstacles. The first contact applies water or heat. Wet surfaces resist ignition and heat dries them. The chime uses coupled pendulums.
- `environment-trees.js` defines each species’ taper and curvature, then grows the same branches used for rendering, wood collisions and future traversal. `environment-vegetation.js` shapes the root flare, branch collars, scars and individual leaf and needle sprays. Distant trees reuse the same leaf positions with simpler outlines. `environment-undergrowth.js` groups ground cover into instanced meshes. The plants sample the local wind, including shelter, and motion follows simulation time. Seasonal changes are visual. Loose leaves use their own particle budget.
- `environment-physics.js` uses Ammo/Bullet for loose panels, trunks and major branches. Nine points along a released tree sample the wave height and apply buoyancy and drag. The ground follows the coastal height grid. Soft branches compress in the vertex shader. The wind, overlay and contact tests follow the pieces. `environment-scene.js` and `environment-landscape.js` draw the scene. The camera, playback and synthesized chime sound live in `environment-app.js`.
- This is a stylized demonstration. The model approximates deflection, collisions, material temperatures and structural loads. The background hills and distant trees are scenery. The fabric uses a flexible mesh and a simplified contact surface. There is no pressure solver or fuel depletion.

## Future character traversal

Call `sim.fallenObstacles()` for the moving oriented boxes of released wood. Each has a stable piece ID, center, half extents, rotation and scaled axes. `sim.woodSurfaceAt(x, z, ceiling, low)` returns the highest matching surface as `{ id, treeId, y, normal, velocity }` or `null`. Check the boxes for lateral clearance and combine the surface query with the character's terrain query for footing. The caller must handle moving or tilted supports. The character is still a separate demo.

## Editable tree models

The browser builds the trees locally. Use `node tools/export-vegetation.mjs <empty-directory>` to export one GLB per species. The exporter checks that each file loads back with its positions, UVs, colors and wind data intact. The accompanying `wood.json` lists the target tree IDs and oriented wood boxes in metres from the model origin. Box rotations are quaternions in XYZW order.

| GLB | Demo tree | Origin |
| --- | --- | --- |
| oak.glb | Oak | Ground |
| birch.glb | Birch | Ground |
| pine.glb | Shore pine | Ground |
| aspen.glb | Aspen | Cut at 0.65 m |
| spruce.glb | Spruce | Cut at 0.72 m |

Use SpeedTree to explore the branching pattern, or Tripo for shape studies. In Blender, refine a copy of the example while retaining its root or cut, scale and major forks. The demo supplies the stump separately for trees that snap. Replacing the mesh leaves the original physics and break thresholds in place. If you change a major fork, also adjust the skeleton in `environment-trees.js`.

1. Export one static mesh with a single lit glTF material, Y up, in metres. Include UVs, normals and preferably vertex colors. The samples contain summer colors. The browser adds bark marks, paper grain, motion, autumn tints and snow.
2. Preserve the custom vertex attribute `_PLANT` as a three-component float vector. X controls bend from 0 at the trunk to 1 at the leaf tips. Y is 0 for wood, 1 for broad leaves and 2 for needles. Z is a stable number in [0, 1] shared by all vertices of one leaf. It controls seasonal thinning. Enable custom attributes on export and confirm they survive the round trip.
3. Put the file in the project, add its relative path to the list served by `server.js`, and map its tree ID in `artistModels` in `environment-app.js`. For example, use `{ Oak: '/oak.glb' }` for a file at the project root. Restart the server. An invalid or missing model falls back to procedural geometry with a console warning.
4. Compare the cut, roots and fork positions with the reference. Try each season, then trigger a gust and check the resting pose. The browser checks basic format and scale. The artist checks alignment with the solid wood.

## Verification

Run `npm run test:environment` for the environment tests, or `npm test` to include the inherited character checks. The environment scenarios compare wave heights, impacts, wetting, event order and body positions at 30, 60 and 120 display updates per second. Use the experiments above to review visuals, performance, controls and sound in the browser.

The rendering target is 60 FPS at 1920 × 1080 on modern desktops and laptops. The renderer reduces fine foliage after sustained slow frames. Simulation fidelity stays fixed. In a headless Chrome check on a GeForce RTX 4070 SUPER at 1920 × 1080, the median frame interval was 16.7 ms and the 95th percentile was 16.8 ms in the grove, at the shore, in the meadow and during an autumn oak ignition and gust. These are short, display-paced browser samples on one desktop. Laptop performance remains unverified.
