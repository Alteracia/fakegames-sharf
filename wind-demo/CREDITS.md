# Motion and character credits

**Motion capture** comes from the [Open Motion Project by ACCAD, The Ohio State University](https://accad.osu.edu/research/motion-lab/mocap-system-and-data). The original recordings are available in the [Male 1 BVH collection](https://accad.osu.edu/sites/accad.osu.edu/files/Male1_bvh.zip) under the [Creative Commons Attribution 3.0 Unported license](https://creativecommons.org/licenses/by/3.0/).

The adapted clips in `motion/accad.json` and the movement in `preview.mp4` use the following recordings. The exact filenames and source frame numbers are stored alongside each clip.

| Use | Recording IDs |
| --- | --- |
| Stand, walk, run | A1, B3, C03 |
| Start and stop | B1, B2, C01, C02 |
| Change pace | C04, C05 |
| Turn | B9, B12 |
| Quick side steps | C24, C25 |
| Push up from the ground and stand from crouching | A10, A7 |

**Adaptations** include trimming, resampling, loop closure, aligning the step cycle, removing planar travel from gait clips, and mapping rotations to a character with different proportions. The demo blends these clips with changes to posture, arm motion, step timing, boot contact and balance. The fall is simulated. The recovery blends the resulting pose with procedural weight transfer and the actor's push-up and stand-up motion.

**Physics** uses the [Ammo.js port of Bullet](https://github.com/kripken/ammo.js) under the zlib license. The unmodified JavaScript loader and WASM binary come from the installed Three.js examples.

**Character** uses the supplied `boy-updated/boy character 3d model.glb` in place. The motion license applies to the ACCAD material. It does not grant rights to the supplied character.

**Rendering** uses the repository’s installed [Three.js](https://threejs.org/) package under its [MIT license](https://github.com/mrdoob/three.js/blob/r180/LICENSE).
