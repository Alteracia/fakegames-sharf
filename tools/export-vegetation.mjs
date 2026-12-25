// Usage: node tools/export-vegetation.mjs <empty directory>
// Export one editable tree per species, without running a browser or Ammo.
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Mesh, MeshStandardMaterial, DoubleSide, Vector3, BufferAttribute } from 'three';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import { randomStream } from '../environment-model.js';
import { plantTrees } from '../environment-trees.js';
import { obstacle } from '../environment-wind.js';
import { treeGeometry, artistMesh } from '../environment-vegetation.js';
import assert from 'node:assert/strict';

const dest = process.argv[2];
if (!dest) throw Error('Specify an empty directory for the GLB examples.');
await mkdir(dest, { recursive: true });

// Three's binary exporter needs only this subset of the browser File API.
globalThis.FileReader ??= class {
  async readAsArrayBuffer(blob) {
    this.result = await blob.arrayBuffer();
    this.onloadend();
  }
};
globalThis.ProgressEvent ??= class {};
const trees = plantTrees((id, x, y, z, w, h, d) => Object.assign(
  obstacle(new Vector3(x,y,z), new Vector3(w,h,d)), { id }
), randomStream);
const ids = ['Oak', 'Birch', 'Shore pine', 'Aspen', 'Spruce'];
const manifest = [];
for (const id of ids) {
  const tree = trees.find(t => t.id === id);
  const original = treeGeometry(tree);
  const geometry = original.clone().translate(0, tree.trunk.half.y, 0);
  // Keep the full-detail surface only. Exporting both index ranges would
  // duplicate the canopy and overlap bark triangles in the artist file.
  geometry.setIndex(new BufferAttribute(geometry.index.array.slice(original.drawRange.start), 1));
  geometry.setDrawRange(0, Infinity);
  geometry.userData = {};
  const mesh = new Mesh(geometry, new MeshStandardMaterial({ vertexColors: true, side: DoubleSide }));
  mesh.name = id;
  mesh.userData = {
    species: tree.species, cutHeight: tree.cut, units: 'm',
    structuralCount: tree.rig.structuralCount, shoots: original.userData.shoots,
  };
  const binary = await new GLTFExporter().parseAsync(mesh, { binary: true });
  const url = URL.createObjectURL(new Blob([binary], { type: 'model/gltf-binary' }));
  try {
    const loaded = await artistMesh(url, tree);
    assert.equal(loaded.geometry.index.count, original.index.count - original.drawRange.start);
    assert.deepEqual(loaded.geometry.userData.shoots, original.userData.shoots);
    for (const key of ['position','plant','branch','uv','color']) {
      const expected = original.getAttribute(key).array;
      const actual = loaded.geometry.getAttribute(key).array;
      assert.equal(actual.length, expected.length);
      assert.ok(actual.every((x, i) => Math.abs(x - expected[i]) < 0.00001), id + ' round trip ' + key);
    }
  } finally {
    URL.revokeObjectURL(url);
  }
  const file = tree.species + '.glb';
  await writeFile(join(dest, file), new Uint8Array(binary), { flag: 'wx' });
  manifest.push({ id, file, cutHeight: tree.cut, leaderHeight: tree.height - tree.cut,
    wood: tree.wood.map(p => ({
      id: p.id, center: p.offset.clone().add(new Vector3(0, tree.trunk.half.y, 0)).toArray(),
      halfExtents: p.half.toArray(), rotationXYZW: p.orientation.toArray(),
    })),
  });
  console.log(id, file, geometry.attributes.position.count, 'vertices verified');
}
await writeFile(join(dest, 'wood.json'), JSON.stringify(manifest, null, 2), { flag: 'wx' });
