// Tests for the write-up's pictures. Run with: node --test tests/pictures.test.mjs

import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';

import { buildPictures, seamsFrames } from '../tools/pictures.mjs';
import { SPRITES } from '../tools/spriteArt.mjs';
import {
  PATTERNS, ROOF_PATTERNS, WALL_PATTERNS, buildTileset,
} from '../tools/tileset.mjs';
import { diffRgb, summarise } from '../www/snapshotPixels.mjs';
import { COMPASS_VIEWS } from '../www/tiles.mjs';
import { decodePng } from '../tools/png.mjs';
import { worldFiles } from './worldFiles.mjs';

const tileset = buildTileset('basic', PATTERNS, WALL_PATTERNS, SPRITES, ROOF_PATTERNS);
const pictures = buildPictures(tileset, worldFiles);
const DIRECTORY = new URL('../notes/pictures/', import.meta.url);

const stillName = (viewName) => `village-${viewName.toLowerCase()}.png`;

// One pixel for each square of scale x scale, which must have a single colour.
function shrink({ width, height, data }, scale, label) {
  assert.ok(width % scale === 0 && height % scale === 0, label);
  const small = { width: width / scale, height: height / scale };
  const out = new Uint8Array(small.width * small.height * 4);
  const words = new Uint32Array(data.slice().buffer);
  const outWords = new Uint32Array(out.buffer);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const at = Math.floor(y / scale) * small.width + Math.floor(x / scale);
      if (x % scale === 0 && y % scale === 0) outWords[at] = words[y * width + x];
      else if (outWords[at] !== words[y * width + x]) assert.fail(`${label} at ${x},${y}`);
    }
  }
  return { ...small, data: out };
}

test('the stills show the village as visitors see it', () => {
  const { scenes } = JSON.parse(
    readFileSync(new URL('../references/references.json', import.meta.url), 'utf8'),
  );
  const { views } = scenes.find(({ name }) => name === 'village');
  assert.deepEqual(views.map(({ name }) => name), COMPASS_VIEWS);
  for (const { name, windowHash } of views) {
    const still = pictures[stillName(name)];
    assert.ok(still, name);
    assert.deepEqual([still.width, still.height], [640, 480], name);
    const window = shrink(still, 4, name);
    assert.equal(summarise({ ...window, format: 'rgba8unorm' }).hash, windowHash, name);
  }
});

test('the seams picture shows the same floor with and without snapping', () => {
  const { snapped, unsnapped, predicted } = seamsFrames(tileset, worldFiles.floor);
  assert.equal(predicted.data.length, 180 * 150 * 4);
  assert.equal(diffRgb(snapped.data, predicted.data, 180).count, 0, 'snapping leaves no seams');
  assert.ok(diffRgb(unsnapped.data, predicted.data, 180).count > 500);

  // Two halves with a white gap, both from the same place in their frames.
  const both = shrink(pictures['seams.png'], 8, 'seams');
  const half = (both.width - 2) / 2;
  const [left, top] = [(180 - half) / 2, (150 - both.height) / 2];
  const pixel = ({ width, data }, x, y) => (
    [...data.subarray((y * width + x) * 4, (y * width + x) * 4 + 3)].join()
  );
  for (let y = 0; y < both.height; y++) {
    for (let x = 0; x < half; x++) {
      const place = `${x},${y}`;
      assert.equal(pixel(both, x, y), pixel(snapped, left + x, top + y), place);
      assert.equal(pixel(both, half + 2 + x, y), pixel(unsnapped, left + x, top + y), place);
    }
    assert.equal(pixel(both, half, y), '255,255,255');
    assert.equal(pixel(both, half + 1, y), '255,255,255');
  }
});

test('the committed pictures are up to date', () => {
  const advice = 'run node tools/make-pictures.mjs';
  assert.ok(existsSync(DIRECTORY), advice);
  const files = [...COMPASS_VIEWS.map(stillName), 'seams.png'].sort();
  assert.deepEqual(Object.keys(pictures).sort(), files);
  assert.deepEqual(readdirSync(DIRECTORY).sort(), files, advice);
  for (const file of files) {
    const { width, height, data } = decodePng(readFileSync(new URL(file, DIRECTORY)));
    assert.deepEqual([width, height], [pictures[file].width, pictures[file].height], file);
    assert.ok(Buffer.from(data).equals(Buffer.from(pictures[file].data)), `${file}: ${advice}`);
  }
});
