# Windborne

A Three.js demo of a character walking, running and recovering balance in changing wind. All playback assets are local.

## Launch

Run `npm start` from the repository root and open [the demo](http://127.0.0.1:5174/). Use Node.js 22 or later. On a fresh checkout, install the locked dependency with `npm ci` first. The supplied `boy-updated/boy character 3d model.glb` must be present.

For a different port in PowerShell, set `$env:WIND_PORT = '5176'` before launching. The server binds to loopback only. Use Ctrl+C to stop it. The browser needs WebAssembly and WebGL 2. Ammo.js and its Bullet WASM binary are served locally from the installed Three.js package.

## Try it

The five terrain scenarios share a meadow. Choose one in the scenario menu, then use WASD or the touch stick to take control without changing the course. Restart returns to that route’s starting point. The seven original scenarios keep their level ground. The earlier video preview shows the flat scenarios.

| Route | What to try |
| --- | --- |
| [Rolling meadow](http://127.0.0.1:5174/?scenario=meadow) | Watch the knees, ankles and hip height as the boy crosses a slope. |
| [Rock steps](http://127.0.0.1:5174/?scenario=steps) | Follow the toe past the second rock and watch the descent from the shelf. |
| [Log crossing](http://127.0.0.1:5174/?scenario=log) | Pause halfway across. Orbit to the front to see the narrow stance and counterbalancing arms. |
| [Log crosswind](http://127.0.0.1:5174/?scenario=logwind) | A lateral gust at 5.5 seconds can knock the boy into the hollow. Try the same crossing with Calm selected. |
| [Cliff edge](http://127.0.0.1:5174/?scenario=edge) | Watch the run slow to a stop before a tail gust at 4.6 seconds. |

## Terrain and footing

`terrain.js` defines the surfaces for rendering, foot placement and Bullet collision. A short vertical search can find either the crown of the log or the meadow underneath. `traversal.js` fits each landing across the heel, ball and toe, prefers the flat tops of stones and checks clearance against the shape of the boot. On the log the controller slows down, brings the feet closer together and adds small steering corrections.

`rig.js` corrects the calf weights on the boot soles at load time. The source GLB stays intact. During stance the ankle rolls around the heel or toe and holds a fixed position while the tread is flat. The legs solve against the same world positions between simulation ticks. As one leg unloads, the pelvis shifts toward the other leg and the spine counterbalances. On a step up the toe lifts before moving forward. On a step down the heel clears the edge before descending.

On the course, `forces.js` checks balance every tick. The loaded area of each sole limits how far the body can lean. Momentum, wind loading, the remaining swing time and reachable footholds determine whether a step can arrest a fall. The course never redirects or shields the wind. The motion trace includes the course, elevation, vertical speed, supporting surfaces, braking and active motion clip.

## Flat ground

Open [Fall reflexes](http://127.0.0.1:5174/?scenario=reflexes) on the default port or watch the [recorded preview](preview.mp4). The first gust arrives at 2.9 seconds. Watch the left boot plant and the boy regain his footing. The wind reverses, then a stronger gust at 7.5 seconds pitches him forward. Press **T** twice for quarter speed and **I** to see how he reaches, bends his elbows and lands. Both gusts use the same controller as manual play.

To check the hands, pause **Fall reflexes** near 10.2 seconds. Press **J** to see the right hand, again for the left hand and once more to return to the original view. Drag to orbit and press the period key to step through lift-off. In **Calm reference**, watch the fingers curl as the walk becomes a run near 4 seconds and relax again after 9 seconds.

1. Watch **Ridge walk**. The first side gust arrives about seven seconds in. Orbit with the mouse and watch the boy catch his weight, then return to a run. At 25 seconds another gust knocks him down.
2. Open the scenario menu at the bottom left. Choose **Into the wind** and watch the high-wind knockdown at 8.5 seconds. Compare the backward fall with the forward fall in **Tailwind stop**. Use **I** to see the physical body parts during the fall. Gold dots identify parts touching the ground. Try **Changing course** for a continuous sweep through all angles.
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
| Cycle through right hand, left hand and full view | J · Esc restores the full view |
| Hide or show controls | H |
| Help | ? |

Wind direction is a bearing in the world. North is positive Z and east is negative X. Orbiting never rotates the wind. The Wind panel shows the steady setting and the extra speed of the next gust. During a gust the gold reading switches to the combined flow. Changing the slider or compass overrides scripted weather until you select **Resume scenario wind** or choose a scenario again.

## Gusts and balance

The button and the automatic scenarios use the same pulse. It rises over 0.13 seconds, holds until 0.49 seconds and fades out by 1.65 seconds. Its peak added speed in m/s is `26 + steady speed`. The two air velocities add as vectors, so a scripted gust from another direction can turn or reverse the wind.

| Steady wind | Added gust | Peak when aligned |
| ---: | ---: | ---: |
| 0 m/s | 26 m/s | 26 m/s |
| 5 m/s | 31 m/s | 36 m/s |
| 15 m/s | 41 m/s | 56 m/s |
| 25 m/s | 51 m/s | 76 m/s |

`forces.js` calculates drag from air velocity relative to the character using `F = ½ ρ Cd A |u| u`. The head, torso, arms and legs contribute to the effective area and centre of pressure. Body orientation, arm spread and height come from the solved pose. The inspector shows drag in newtons. The CSV also records the added gust, pressure height, predicted capture distance, step reach and fall angle.

During the reaction delay the simulation integrates the additional tipping moment relative to the steady wind. The downwind edge of the supporting boots supplies a restoring lever. The swing height and scheduled landing constrain how soon the next foot can help. A linearized inverted pendulum estimates the distance needed to arrest the motion from displacement and velocity. Exceeding reachable distance or sliding too far after planting hands control to the active ragdoll. The same light gust can be recoverable near touchdown and overpower a mid-swing step.

## Active ragdoll and getting up

When the next step cannot catch the character, `ragdoll.js` creates a Bullet dynamics world. The final two fixed animation samples supply the initial positions, rotations, linear velocities and angular velocities. The balance model contributes the unresolved tipping motion. The feet lose their animation anchors and all 16 rigid bodies are free to move. The pelvis, abdomen, chest, head, upper and lower arms, hands, thighs, shins and boots have separate masses and collision shapes. The 15 constraints include hinges for the knees and elbows and limited cone-twist joints elsewhere.

Bullet runs four substeps per 60 Hz simulation tick. Each segment receives drag based on its own velocity, orientation and height. Gravity, ground friction, contacts between unconnected parts and changing wind continue through impact, sliding and tumbling. The inspector records ground contacts, body speed and the final landing pose in the CSV trace. Restarting or seeking discards the old solver and rebuilds the trajectory from the scenario inputs.

At each substep, `reflexes.js` predicts the fall direction from the initial tip, air velocity, head motion and whole-body momentum. The force relative to body weight, speed and estimated time before the head reaches the floor determine the response. The controller applies bounded spring and damping torques in equal and opposite pairs across joints.

- When there is time to step, the torso counters the tip, the arms spread and a free leg reaches for support. A save needs a newly planted boot, a sufficiently upright body and 54 ms of continuous balance. The predicted centre of mass must lie within 35 mm of the supporting footprint, allowing for ankle correction. A successful catch blends into stumbling from the physical pose and boot positions.
- On a forward fall both arms reach out. On a side fall the nearer arm braces and the other moves toward the temple. A backward fall draws the chin in and spreads the hands. Each elbow yields after its hand or forearm contacts the ground. Head contact is still possible, especially under strong gusts.
- The joint effort fades over the first 0.34 seconds after the head, torso, pelvis or thigh hits the floor. The body can still slide, roll or bounce.

The inspector shows the current reflex and marks ground contacts in gold. In the CSV, `stepMargin` measures the signed distance inside the estimated support boundary in metres. `headTimeToFloor` estimates seconds remaining before contact under gravity. `firstBrace` identifies the first hand or forearm to touch. `braceTime`, `coreContactTime` and `headContactTime` are seconds since the start of that ragdoll episode. A blank field means the event has not occurred or the measurement is unavailable.

`ground.js` starts the get-up after 0.23 seconds of quiet ground contact. On terrain, if collisions keep the body moving, the controller accepts a supported pose 0.72 seconds after impact. A final timeout starts the rise 2.4 seconds after the fall even if contact flickers. These limits apply once the gust subsides. A new gust can interrupt the animation. Steering returns over 0.6 seconds after standing.

The controller chooses a pair of footholds once at the start of recovery. The pelvis moves from its actual landing position toward the stance in a single motion. The feet tuck in sequence and stay planted through the crouch. On terrain, back and seated landings rock forward into a 2.32-second rise. Front and side landings use a recorded push-up and crouch, taking 2.72 seconds to stand.

Open ground uses the skinned mesh to correct clearance. Between rocks, across a sharp edge or underneath the log, the controller limits how far a skin contact can move the pelvis during impact. It then relaxes collision corrections for the head and limbs during the rise. Temporary clipping is intentional. The final boot placements still follow the actual terrain.

### Hands and wrists

`hands.js` measures each palm from the wrist and four knuckles in the supplied model. During a fall, the leading arm rotates the palm toward the floor and opens the fingers. During recovery, a two-segment arm solve holds each wrist over a fixed spot while the torso moves. The forearm carries the twist. The hand rolls off the floor as weight transfers to the boots.

All five digits on each hand have three animated joints. Grip, finger spread and thumb opposition respond to stride, effort and the stage of a fall. The fingers have separate resting curls and small variations in timing. The thumb swings across the palm as the other fingers close. A supported palm straightens the fingers and moves the thumb out of the way. Bullet still uses one collision shape per hand. The individual fingers use procedural skeletal animation and the same floor correction as the rest of the skin.

**Replay** reconstructs the scenario inputs from the start. Restarting keeps a manual wind override. Scrubbing does not reproduce extra gusts you triggered yourself. Choose a scenario again to restore its original conditions. The inspector exports up to 30 seconds of recent motion as CSV, including foot contacts, steering and the world velocity of the air.

## How movement works

- `simulation.js` advances the world at 60 fixed updates per simulated second. The direction the boy wants to face is separate from his velocity. Wind adds the difference between relative airflow drag and the drag already implicit in his calm gait. The controller applies steering and braking while a boot is supporting him.
- `motion.js` samples the prepared clips into an independent pose and blends them by foot phase, speed, turning and transitions. The controller owns horizontal travel. The clips supply rhythm, sway, bounce and joint motion.
- `rig.js` adds recoil and a slower counterlean through the hips, spine, head and arms. Two leg solves keep contact points fixed during support, including heel and toe roll. The next footfall adapts to velocity, reach, phase and the direction of a stumble.
- `traversal.js` looks ahead on steep grassy banks and shortens the stride in both directions. The boot placement and walking controllers use the same slope limit, while the side of the log and the cliff remain separate obstacles.
- `world.js` builds the environment and moves the grass, seeds and wind streaks with the same wind vector. `app.js` handles playback, interpolation, input, camera and inspection.

The model assumes a 1.62 m character, 42 kg mass and air density of 1.225 kg/m³. Drag areas, reaction times, friction, joint limits and reach are animation tuning parameters. The character uses capsule, sphere and box proxies. The course uses static terrain triangles. Decorative grass, pebbles and distant scenery have no colliders. The get-up blends skeletal animation with procedural contact adjustments after the ragdoll settles.

## Verify

The hand checks compare the thumb and finger joints at rest and during a run. During recovery the tests reconstruct the palm normal from the knuckles, check the height of the palm mesh and measure movement along the supporting surface while the hand bears weight.

Recovery tests cover the hillside, the gap between stones, a cliff edge and landings beside and underneath the log. They check the time to stand, wrist and knee movement, pelvis speed, boot drift and the return of steering. On open ground they also check continuous skin and palm contact. Separate walking tests climb and descend both steep banks alongside the log.

The terrain checks track the deformed vertices of each planted boot separately, including halfway between simulation ticks on the log, meadow and stone routes. They check for less than 1 mm of contact error and drift during flat contact, and verify that the centre of mass shifts smoothly toward each supporting leg on the log. They also compare the same sideways gust on a log and on wide ground, verify unchanged drag at two elevations, and test a late stop with no wind, a manual takeover halfway across the log and a second gust during a hillside recovery.

Run `node tools/verify.mjs` from the root. This loads the same Bullet binary as the browser and checks skinned geometry, boot anchors, drift, lean, running flight, reversal, fall and recovery at simulated render rates of 30, 60 and 120 Hz. It checks a successful saving step, the order of hand and body contacts in four directions, quadratic drag, low-wind sensitivity to direction and foot timing, getting knocked over during recovery, and 36 maximum-wind cases spanning twelve bearings and three movement commands. The tests require recovery from front, back and both side landings. Rendering speed depends on the GPU.

## Rebuild the motion bank

Both prepared files are included. Rebuilding needs Python with NumPy and SciPy. It was tested with Python 3.13, NumPy 2.4 and SciPy 1.18.

To rebuild the terrain tracks, save [36_01.bvh](https://raw.githubusercontent.com/una-dinosauria/cmu-mocap/master/data/036/36_01.bvh) and [89_06.bvh](https://raw.githubusercontent.com/una-dinosauria/cmu-mocap/master/data/089/89_06.bvh) in `.work/`. Run `python tools/prepare.py --terrain` and then `npm test`. The conversion checks both hashes and keeps the existing ACCAD tracks intact.

To rebuild the base tracks, follow these steps.

1. Put the [original ACCAD Male 1 archive](https://accad.osu.edu/sites/accad.osu.edu/files/Male1_bvh.zip) in `.work/Male1_bvh.zip`. Create the directory if needed. Leave the archive zipped.
2. Run `python tools/prepare.py` to rebuild the motion bank. The converter verifies the archive hash before using the inspected frame ranges.
3. Repeat the verification and compare the calm reference from the front and side.

See [motion credits and license](CREDITS.md) for recording IDs and adaptations.
