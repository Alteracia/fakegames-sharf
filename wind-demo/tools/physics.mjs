import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

// Use the very same classic-script Bullet build as the browser. Feeding the
// WASM bytes directly lets the deterministic tests run without a web server.
const library = new URL(import.meta.resolve('three/addons/libs/ammo.wasm.js'));
const module = { exports: {} };
runInNewContext(readFileSync(library, 'utf8'), {
  module,
  exports: module.exports,
  WebAssembly,
  console,
  setTimeout,
  clearTimeout,
  performance,
  TextDecoder,
  TextEncoder,
});
export default await module.exports({ wasmBinary: readFileSync(new URL('ammo.wasm.wasm', library)) });
