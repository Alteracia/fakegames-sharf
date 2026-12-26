import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname } from 'node:path';

const routes = new Map([
  ['/', 'index.html'],
  ['/boy.glb', 'boy-updated/boy character 3d model.glb'],
  ['/three.module.js', 'node_modules/three/build/three.module.js'],
  ['/three.core.js', 'node_modules/three/build/three.core.js'],
  ['/addons/libs/ammo.wasm.js', 'node_modules/three/examples/jsm/libs/ammo.wasm.js'],
  ['/addons/libs/ammo.wasm.wasm', 'node_modules/three/examples/jsm/libs/ammo.wasm.wasm'],
  ['/addons/loaders/GLTFLoader.js', 'node_modules/three/examples/jsm/loaders/GLTFLoader.js'],
  ['/addons/libs/meshopt_decoder.module.js', 'node_modules/three/examples/jsm/libs/meshopt_decoder.module.js'],
  ['/addons/utils/BufferGeometryUtils.js', 'node_modules/three/examples/jsm/utils/BufferGeometryUtils.js'],
  ['/addons/controls/OrbitControls.js', 'node_modules/three/examples/jsm/controls/OrbitControls.js'],
  ['/addons/objects/Reflector.js', 'node_modules/three/examples/jsm/objects/Reflector.js'],
]);
for (const name of [
  'index.html',
  'app.js',
  'environment-app.js',
  'environment-wind.js',
  'environment-model.js',
  'environment-trees.js',
  'environment-foliage.js',
  'environment-grass.js',
  'environment-physics.js',
  'environment-scene.js',
  'environment-landscape.js',
  'environment-water.js',
  'environment-water-maps.js',
  'environment-splash.js',
  'environment-surf.js',
  'environment-coast.js',
  'environment.css',
  'style.css',
  'rig.js',
  'hands.js',
  'motion.js',
  'simulation.js',
  'forces.js',
  'ground.js',
  'ragdoll.js',
  'reflexes.js',
  'world.js',
  'motion/accad.json',
  'motion/terrain.json',
  'terrain.js',
  'traversal.js',
  'README.md',
  'CREDITS.md',
])
  routes.set('/' + name, name);
for (const species of ['shore-pine', 'mountain-pine', 'fir', 'birch', 'oak', 'bush']) {
  const path = 'vegetation/' + species + '.glb';
  routes.set('/' + path, path);
}
const types = {
  '.glb': 'model/gltf-binary',
  '.wasm': 'application/wasm',
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.json': 'application/json',
  '.css': 'text/css',
  '.md': 'text/plain',
};
const port = Number(process.env.WIND_PORT || 5174);
createServer(async (req, res) => {
  const path = routes.get(req.url.split('?')[0]);
  if (!path) return res.writeHead(404).end();
  try {
    const data = await readFile(new URL(path, import.meta.url));
    res.writeHead(200, { 'Content-Type': types[extname(path)], 'Cache-Control': 'no-cache' });
    res.end(data);
  } catch {
    res.writeHead(404).end('Missing demo asset: ' + path);
  }
}).listen(port, '127.0.0.1', () => console.log('Wind study at http://127.0.0.1:' + port));
