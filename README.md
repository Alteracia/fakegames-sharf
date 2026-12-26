# Windborne

Explore a rocky northern island with a free camera. Steer the wind to build waves, throw spray over the rocks and put out a coastal fire. Press Home to visit the meadow with its shelter, chime, fire and breakage experiments. The environment demo lives on `demo-wind-environment`. The earlier wind demo stays on `v2`, and the character work stays on `main`.

## Start the demo

Use Node.js 22 or later. Run `npm ci` once, then `npm start` and open [the local demo](http://127.0.0.1:5174/) in a browser with WebGL 2. All assets and the physics library load locally. Set `$env:WIND_PORT = '5186'` in PowerShell before starting to use a different port.

Keep `npm start` running while you edit. Saving a served JavaScript, HTML, CSS or asset file reloads the browser and resets the scene. Restart the server after editing `server.js` itself.

## Sail around the island

Select **Sailboat** under **Camera focus** to launch in open water. Drag to orbit and scroll to zoom. The boat keeps sailing when you change views. Select it again to catch up with it.

- **Steer with the compass.** The dial sets the wind source. At 0° the wind blows south and the bow turns toward 180°. The small gold marker tracks the bow. At 12 m/s, turn the dial a little at a time to follow the channel. The sail trims itself.
- **Free a grounded boat.** Put the wind source on the side of the bank you hit and press **G**. A gust can slide the hull off either shore when the way back is clear.
- **Try a capsize.** While sailing steadily, change the wind by a quarter turn and immediately press **G**. The overturned boat drifts until you select **Recover boat**. Recovery rights it in place or moves it to the nearest clear water. Water in the cockpit is visual and clears as the boat rights itself.
- **Reset.** Press **R** to restore the whole island. With the boat selected, this launches a fresh boat. From another view, the boat waits for you to select it again.

## Explore the grove

The demo opens at **Grove** with a wind from 0° at 12 m/s. All 19 island trees can burn, snap or uproot. The distant tree line is scenery.

1. Choose **Autumn** beside the lighting button. Watch the grass ripple and loose leaves drift from the birches. Press **Space**, compare **Late summer** and **First snowfall**, and press **L** to change the light. The season changes the plants and snow cover without advancing the simulation.
2. Select **Oak** in the camera menu and click the trunk. Choose **Ignite tree**, then press **G**. The burning oak topples onto its trunk and larger forks. The lower twigs fold against the ground. Once the tree settles, change the bearing and trigger another gust. Wind alone leaves the log in place. Other falling trees can still hit it.
3. Press **R**, select **Shore pine**, and trigger a gust at 0° and 12 m/s. Watch the trunk bob in the surf. Depending on the wave and fall angle, one end can rest against the beach. Wet wood resists ignition. Water cools submerged wood. Use **Home** for the wider meadow and **North Shore** for the original opening view.

To inspect branch motion, zoom in on **Old tree** in autumn. Raise the wind briefly, then set it to zero. Follow a hanging twig as its parent branch bends and springs back. The leaves keep their shape as their faces turn into and out of the light. Try the same change on **Oak** and **Spruce**.

Select **Shrubs** for a close view of the low brush. Turn the wind through 180° and watch the canes bend from their fixed roots. Their side shoots twist independently and carry the leaves with them. Switch to **First snowfall** to see the stems more clearly.

Select **Trail** to inspect the transition between grass and sand. Orbit or zoom in to see the fine gravel between tufts. Press **L** to compare the surface relief at different times of day.

## Try the fire simulation

1. **Light a branch.** Choose **Late summer**, **Calm** and **Oak**. Click the trunk, a branch or its foliage and press **Ignite tree**. Watch the flame spread, then press **G** to bend the smoke. A bright flash sweeps across the dry crown, scattering sparks and tumbling leaf fragments. Leaves, needles and small forks disappear inside the flames, leaving the trunk and main branches. Wet patches can survive.
2. **Follow a grass fire.** Keep the wind calm, choose **Autumn**, press **R**, click the base of the oak and press **Ignite tree**. Raise the wind to see the fire spread faster downwind. Hot embers can cross a bare path. Press **L** to inspect the sparks, glowing bark and heat shimmer against a darker background.
3. **Check the burn scar.** Switch to **First snowfall** or **Late summer**. Grass fires go out immediately. Burning wood keeps its heat, and spent ground stays charred when you return to autumn. Only **Reset scene** or **R** restores consumed fuel.

Water cools the sections it touches. Surviving material can burn again after it dries. The hearth and brazier have a steady supply of fuel and still respond to water. Charred wood stays solid. Fire eats holes in the banner that let drops and embers through. The small ribbons and the wind chime’s sail burn away quickly, leaving the clapper less responsive to wind.

## Watch the surf

1. Select **North Shore** and set the wind to 0° at 12 m/s. Watch the water split around the rocks, leaving dark wet bands as the foam recedes. The readout shows the brazier and the average wetness of the two posts.
2. Press **G** as a crest approaches the rocks. Fine mist blows inland and larger drops fall sooner. Enough spray can extinguish the fire. A gust between breakers can miss. For a repeatable example, press **R** and trigger a gust about one second later at normal speed.
3. Choose **Breakers** and press **T** for half speed. Drag left to orbit out to sea and look back at the rock. Watch a sheet of water climb the face and wrap around both sides. The lip rolls over and tears into spray and mist. Pause with **Space** and press **.** to follow the droplets back down and watch foam collect around the rock. Press **T** twice more to return to normal speed.
4. While paused, press **L** or click **Daylight** to compare the same wave at sunset and in moonlight. Orbit down toward the water to see reflections stretch across the ripples. From above, look for moving bands of light on the sand and submerged rocks.
5. Resume, reset, turn the wind to **180°** and allow 3–5 seconds for the old swells to fade. Try another gust. The strongest surf now hits the south shore. Choose **Calm** to let the water settle.

## Explore the meadow

1. **Compare the walls.** Start with wind from 0° at 12 m/s. Choose **Low wall** in the camera menu. The red ribbon at 1.6 m streams over the wall while the yellow one at 0.5 m hangs in shelter. Select **High wall** to see a calm region that extends about 2.5 m behind the wall. Switch the wind field between heights to inspect the edges. Turn the wind to 180° and watch the shelter change sides.
2. **Spread a fire.** Select **Hearth**. Set 90° at 12 m/s. Hold the wind steady for several seconds to dry both crates, ignite the first and spread fire to the second. Return to 0° and watch the fountain cool the exposed side of each crate. Dry sections can keep burning. The wetness reading shows the wettest section.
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

- `environment-ground.js` combines two local PBR scans. Each patch samples three rotated and offset regions of a material, rotating the normals back into the ground frame. The path mask and the relative heights of the two scans determine where grass breaks through the sand. The same blend controls color, roughness, normals and ambient occlusion. Height affects the appearance of the surface only. See [CREDITS.md](CREDITS.md) for the map layout and sources.
- `environment-fire.js` uses heat, wetness, remaining fuel and local wind to calculate flame strength. The grass simulation tracks touched half-metre patches using the same coverage field as the landscape. Flames heat nearby fuel and airborne fragments can ignite distant fuel. Bare paths, green grass and snow cannot sustain ground fire.
- `environment-sections.js` tracks fuel, heat and moisture for connected wood sections, foliage clusters and cloth. Each section heats its neighbors in the next simulation step, favoring those downwind. Thin materials flare on contact. Autumn litter fills some gaps in the grass, and a burning leaf can ignite dry fuel before it burns out.
- `environment-smoke.js` follows local wind as puffs rise and fade. A separate pool holds up to 640 puffs. Nearby sources share emissions during large fires.
- `environment-scene.js` interpolates heat, moisture and charring between sections. A shared grain texture guides the burn edge along each board. Trees use the ridges and grooves of their bark, and the banner uses its printed pattern. These visual transitions leave the fuel and water in each section independent.
- `environment-flames.js` staggers flames across each face and bends them along the surface in a crosswind. Soft edges add light while bright cores obscure the surface behind them. A separate pass distorts the scene behind rising hot air. The crown flash reuses the flame and spark batches. Tumbling fragments follow the wind at ignition and cool to ash. These visual effects use a separate budget from particles that carry heat. Changing graphics detail leaves ignition and spread unchanged.
- Above 9 m the camera uses the simpler vegetation meshes. Grass still sways and receives shadows, but individual blades stop casting shadows at this distance.
- `environment-wind.js` combines the steady wind and gust as vectors. A ray toward the wind source tests oriented boxes. A wall shelters roughly 1.25 times its height, with a short return to full speed. Flow bends near the sides and top. Low debris and small rocks provide no shelter, but still stop particles.
- `environment-coast.js` stores the beach and the rock faces on a 20 cm grid. In `environment-surf.js`, incoming waves slow and steepen in shallower water. A steep face struck by a fast-rising wave throws a taller fan of spray. Airborne drops share the fountain’s wetting and cooling rules. Foam drifts with the wash until the water retreats, then fades on the exposed surface.
- `environment-water.js` follows each crest with a curved sheet that folds forward and drops into the shallows. The overhang is visual. Collisions use the underlying wave height and the current faces of obstacles, even outside the camera view. Buoyancy applies to fallen trees. The demo omits volumetric fluid flow and flooding.
- `environment-water-maps.js` generates seamless ripples, foam pools, fine bubbles and light patterns. The water refracts the visible scene and distorts a lower-resolution reflection taken at mean sea level. Depth controls how much of the seabed shows through.
- `environment-surf.js` traces the waterline in both directions from each rock impact. Nearby contacts share one sheet. `environment-splash.js` connects the samples into a continuous mesh that curls over and develops irregular holes as it falls. The sheet approximates the bulk water. At the breaking edge, individual drops and mist enter the wind and contact simulation. Falling water adds foam to the backwash.
- `environment-model.js` advances the scene at 60 fixed steps per second. It samples forces across the gate and tree crowns. Particles test their paths against the previous and current poses of obstacles. The first contact applies water or heat. Wet surfaces resist ignition and heat dries them. The chime uses coupled pendulums.
- `environment-trees.js` defines each species’ taper and curvature, then grows the same branches used for rendering, wood collisions and future traversal. `environment-vegetation.js` shapes the root flare, branch collars, scars and individual leaf and needle sprays. Distant trees reuse the same leaf positions with simpler outlines. `environment-undergrowth.js` groups ground cover into instanced meshes. The plants sample the local wind, including shelter, and motion follows simulation time. Grass and leaf litter burn in autumn. Shrubs can burn in any season. Loose leaves use their own particle budget.
- `environment-branches.js` steps damped angular springs at 60 Hz. Each bough samples local wind, including shelter. Its forks and shoots inherit that load and respond to their parent's acceleration. Each leaf or needle bundle moves rigidly with its twig. The renderer applies the resulting rotations and offsets to the surface, normals and shadows at both detail levels. A released tree stops taking branch wind loads and the springs settle toward their rest pose.
- Shrubs use the same solver with faster springs. Each instance has its own wind samples and joint poses. The shrubs share one mesh and pose texture. Both detail levels use the same attachment points.
- `environment-physics.js` uses Ammo/Bullet for loose panels, trunks and major branches. The branch springs affect appearance only. Nine points along a released tree sample the wave height and apply buoyancy and drag. The ground follows the coastal height grid. Soft branches compress in the vertex shader. The wind, overlay and contact tests follow the pieces. `environment-scene.js` and `environment-landscape.js` draw the scene. The camera, playback and synthesized chime sound live in `environment-app.js`.
- This is a stylized demonstration. The model approximates deflection, collisions, material temperatures and structural loads. The background hills and distant trees are scenery. The banner uses its moving mesh for fire and water contacts. Ribbons, the sail and foliage clusters use approximate contact volumes. The model uses approximate burn durations and has no pressure solver.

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
2. Preserve the custom vertex attribute `_PLANT` as a three-component float vector. X controls ground compression from 0 at the trunk to 1 at the leaf tips. Y is 0 for wood, 1 for broad leaves and 2 for needles. Z is a stable number in [0, 1] shared by all vertices of one leaf. It controls seasonal thinning.
3. Keep the scalar vertex attribute `_BRANCH` and the node extras `structuralCount` and `shoots`. Joint 0 follows the trunk. Main branches use the structural joints and stay as charred wood. Secondary forks and twigs use shoot joints and burn away with their local foliage. Give every corner of a leaf the same joint ID as its twig. Enable custom attributes and extras during export. The demo builds the animation at runtime, so the GLB opens in a static rest pose.
4. Put the file in the project, add its relative path to the list served by `server.js`, and map its tree ID in `artistModels` in `environment-app.js`. For example, use `{ Oak: '/oak.glb' }` for a file at the project root. Restart the server. An invalid or missing model falls back to procedural geometry with a console warning.
5. Compare the cut, roots and fork positions with the reference. Try each season, then trigger a gust and check the resting pose. The browser checks basic format and scale. The artist checks alignment with the solid wood.

The first `structuralCount` joints come from the corresponding demo tree. Each subsequent `shoots` entry contains `[parentId, pivotXYZ, tipXYZ, radius, order]` in parent-first order. Use order 3 for forks and 4 for terminal twigs. Coordinates are in metres relative to the upright trunk center, half the `leaderHeight` in `wood.json` above the GLB origin. Older files with only `_PLANT` recover the full hierarchy if their vertices still match the generated tree. Edited legacy files receive approximate bindings to the nearest main branches.

## Verification

Run `npm run test:environment` for the environment tests, or `npm test` to include the inherited character checks. The fire tests check wind and shelter, burning grass, local wetting and ignition, bare branches, cloth holes, airborne leaves and smoke drift. The environment scenarios compare wave heights, impacts, wetting, event order and body positions at 30, 60 and 120 display updates per second. Use the experiments above to review visuals, performance, controls and sound in the browser.

The rendering target is 60 FPS at 1920 × 1080 on modern desktops and laptops. The renderer reduces fine foliage after sustained slow frames. Simulation fidelity stays fixed. In a headless Chrome check on a GeForce RTX 4070 SUPER at 1920 × 1080, the median frame interval was 16.7 ms and the 95th percentile was 16.8 ms in the grove, at the shore, in the meadow and during an autumn oak ignition and gust. These are short, display-paced browser samples on one desktop. Laptop performance remains unverified.
