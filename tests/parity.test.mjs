// Checks the data that the Rust port is compared with. The comparison itself is in
// crates/core/tests/parity.rs.

import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import test from 'node:test';

import { validateManifest } from '../www/tiles.mjs';
import { buildParity } from '../tools/parity.mjs';
import { worldFiles } from './worldFiles.mjs';

const DATA = new URL('../crates/core/tests/data/', import.meta.url);
const manifest = validateManifest(JSON.parse(
  readFileSync(new URL('../www/assets/basic/basic.json', import.meta.url), 'utf8'),
));

test('the committed parity data matches the JavaScript', () => {
  const data = buildParity(manifest, worldFiles);
  assert.deepEqual(
    readdirSync(DATA).sort(), Object.keys(data).map((name) => `${name}.json`).sort(),
  );
  for (const [name, contents] of Object.entries(data)) {
    const committed = readFileSync(new URL(`${name}.json`, DATA), 'utf8');
    // Not assert.equal: a difference would print the whole file.
    assert.ok(
      committed === `${JSON.stringify(contents)}\n`,
      `${name}.json is out of date: run node tools/make-parity.mjs`,
    );
  }
});
