import { createServer } from 'node:http';
import { watch } from 'node:fs';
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
  'environment-field.js',
  'environment-fire.js',
  'environment-sections.js',
  'environment-smoke.js',
  'environment-flames.js',
  'environment-trees.js',
  'environment-branches.js',
  'environment-vegetation.js',
  'environment-undergrowth.js',
  'environment-physics.js',
  'environment-boat.js',
  'environment-boat-view.js',
  'environment-scene.js',
  'environment-landscape.js',
  'environment-ground.js',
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
for (const name of ['leafy_grass', 'gravelly_sand']) {
  for (const map of ['base.webp', 'normal.jpg', 'arh.webp']) {
    const file = 'terrain/' + name + '-' + map;
    routes.set('/' + file, file);
  }
}
const types = {
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.glb': 'model/gltf-binary',
  '.wasm': 'application/wasm',
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.json': 'application/json',
  '.css': 'text/css',
  '.md': 'text/plain',
};
const port = Number(process.env.WIND_PORT || 5174);
const clients = new Set();
let revision = Date.now();
let pending;
// Watch directories so editors that replace files on save keep working.
const files = new Set([...routes.values()].filter(file => !file.startsWith('node_modules/')));
for (const dir of new Set([...files].map(file => file.slice(0, file.lastIndexOf('/') + 1)))) {
  watch(new URL('./' + dir, import.meta.url), (_, name) => {
    if (!files.has(dir + name)) return;
    clearTimeout(pending);
    pending = setTimeout(() => {
      revision++;
      for (const client of clients) client.write(`data: ${revision}\n\n`);
    }, 150);
  });
}

createServer(async (req, res) => {
  if (req.url === '/__reload') {
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store' });
    res.write(`data: ${revision}\n\n`);
    clients.add(res);
    res.on('close', () => clients.delete(res));
    return;
  }
  const path = routes.get(req.url.split('?')[0]);
  if (!path) return res.writeHead(404).end();
  try {
    const version = revision;
    let data = await readFile(new URL(path, import.meta.url));
    if (path === 'index.html') {
      data = data.toString().replace('</body>', `<script>
      const updates = new EventSource('/__reload');
      updates.onmessage = event => {
        if (event.data !== '${version}') location.reload();
      };
    </script></body>`);
    }
    res.writeHead(200, { 'Content-Type': types[extname(path)], 'Cache-Control': 'no-cache' });
    res.end(data);
  } catch {
    res.writeHead(404).end('Missing demo asset: ' + path);
  }
}).listen(port, '127.0.0.1', () => console.log('Wind study at http://127.0.0.1:' + port));
