// Write the parity data that the Rust port is compared with. tests/parity.test.mjs checks
// that the committed files match the JavaScript.
//
// Run it with: node tools/make-parity.mjs

import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';

import { validateManifest } from '../www/tiles.mjs';
import { buildParity } from './parity.mjs';

const read = (path) => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8'));
const WORLDS = '../www/worlds/';
const worldFiles = Object.fromEntries(
  readdirSync(new URL(WORLDS, import.meta.url)).map((file) => [
    file.replace(/\.json$/, ''), read(WORLDS + file),
  ]),
);

const out = new URL('../crates/core/tests/data/', import.meta.url);
mkdirSync(out, { recursive: true });
const data = buildParity(validateManifest(read('../www/assets/basic/basic.json')), worldFiles);
let total = 0;
for (const [name, contents] of Object.entries(data)) {
  const text = `${JSON.stringify(contents)}\n`;
  writeFileSync(new URL(`${name}.json`, out), text);
  total += text.length;
  console.log(`${name}.json: ${text.length} bytes`);
}
console.log(`${total} bytes in all`);
