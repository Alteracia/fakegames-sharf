# Motion and character credits

**Base motion capture** comes from the [Open Motion Project by ACCAD, The Ohio State University](https://accad.osu.edu/research/motion-lab/mocap-system-and-data). The original recordings are available in the [Male 1 BVH collection](https://accad.osu.edu/sites/accad.osu.edu/files/Male1_bvh.zip) under the [Creative Commons Attribution 3.0 Unported license](https://creativecommons.org/licenses/by/3.0/).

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

**Terrain motion capture** in `motion/terrain.json` comes from the [Carnegie Mellon University Graphics Lab Motion Capture Database](https://mocap.cs.cmu.edu/), funded by NSF EIA-0196217. See [CMU's usage terms](https://mocap.cs.cmu.edu/faqs.php). Bruce Hahne converted the data to BVH. The [BVH mirror](https://github.com/una-dinosauria/cmu-mocap) supplies the source files.

| Clip | Recording | Source frames, counted from zero |
| --- | --- | --- |
| Balancing on a log | [89_06, balance beam](https://github.com/una-dinosauria/cmu-mocap/blob/master/data/089/89_06.bvh) | 2806, 2827, 2862 |
| Uneven walk | [36_01, uneven terrain](https://github.com/una-dinosauria/cmu-mocap/blob/master/data/036/36_01.bvh) | 397, 466, 539 |
| High step | 36_01, original and mirrored | 100, 195, 323 |

These extracts use the same character skeleton as the base clips. The conversion retains hip sway, removes travel, aligns footfalls and closes the two looping strides. The demo adapts the step to each landing surface and animates the fingers independently.

**Physics** uses the [Ammo.js port of Bullet](https://github.com/kripken/ammo.js) under the zlib license. The unmodified JavaScript loader and WASM binary come from the installed Three.js examples.

**Character** uses the supplied `boy-updated/boy character 3d model.glb` in place. The motion license applies to the ACCAD material. It does not grant rights to the supplied character.

**Rendering** uses the repository’s installed [Three.js](https://threejs.org/) package under its [MIT license](https://github.com/mrdoob/three.js/blob/r180/LICENSE).

## Island ground materials

[Leafy Grass](https://polyhaven.com/a/leafy_grass) by Charlotte Baglioni and [Gravelly Sand](https://polyhaven.com/a/gravelly_sand) by Dario Barresi come from [Poly Haven under CC0](https://polyhaven.com/license). The files in `terrain/` use 2K diffuse maps converted to WebP, 1K OpenGL normals and 1K lossless WebP data maps. The red and green channels of each `-arh.webp` are ambient occlusion and roughness from the ARM map. The blue channel is the displacement map.
