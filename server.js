import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const publicFiles = new Map([
  ['/', 'index.html'], ['/index.html', 'index.html'], ['/main.js', 'main.js'],
  ['/boy.js', 'boy.js'], ['/scarf.js', 'scarf.js'], ['/movement.js', 'movement.js'],
  ['/stage.js', 'stage.js'],
  ['/boy.glb', 'boy.glb'],
  ['/addons/loaders/GLTFLoader.js', 'node_modules/three/examples/jsm/loaders/GLTFLoader.js'],
  ['/addons/utils/BufferGeometryUtils.js', 'node_modules/three/examples/jsm/utils/BufferGeometryUtils.js'],
  ['/three.module.js', 'node_modules/three/build/three.module.js'],
  ['/three.core.js', 'node_modules/three/build/three.core.js']
]);
const port = Number(process.env.PORT || 5173);
createServer(async (req, res) => {
  const file = publicFiles.get(new URL(req.url, 'http://localhost').pathname);
  if (!file) return res.writeHead(404).end();
  try {
    const data = await readFile(fileURLToPath(new URL(file, import.meta.url)));
    res.writeHead(200, {
      'Content-Type': file.endsWith('.glb') ? 'model/gltf-binary' :
        file.endsWith('.html') ? 'text/html; charset=utf-8' : 'text/javascript; charset=utf-8',
      'Cache-Control': 'no-cache'
    }).end(data);
  } catch {
    res.writeHead(500).end('Could not read the requested file.');
  }
}).listen(port, '127.0.0.1', () => console.log('Sharf is running at http://127.0.0.1:' + port));
