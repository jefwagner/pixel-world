// Tests for the write-up material. Run with: node --test tests/writeUpMaterial.test.mjs

import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';

import {
  BUFFER_HEIGHT, BUFFER_WIDTH, DIAGONAL_ELEVATION, DIAGONAL_STRETCH_X, DIAGONAL_STRETCH_Y,
  PIX_WU, SCREEN_HEIGHT, SCREEN_WIDTH, VIEWS,
} from '../www/projection.mjs';
import { WALK_FRAME_SECONDS } from '../www/sprites.mjs';
import { WALK_FRAMES, cellTransform } from '../www/tiles.mjs';
import { TURN_SECONDS } from '../www/turning.mjs';
import { WALK_SPEED } from '../www/walking.mjs';
import { LEVEL_HEIGHT, WALL_HEIGHT, wallCellTransform } from '../www/walls.mjs';
import { worldFiles } from './worldFiles.mjs';

const NOTE = new URL('../notes/write-up-material.md', import.meta.url);
const readNote = () => {
  assert.ok(existsSync(NOTE), 'the note exists');
  return readFileSync(NOTE, 'utf8');
};

const size = ({ width, height }) => `${width} × ${height}`;
const wallSize = (cell) => size(wallCellTransform(cell));

// What the table must say, worked out from the code.
const NUMBERS = {
  'Views': `${VIEWS.length}`,
  'Demo worlds': `${Object.keys(worldFiles).length}`,
  'Floor cell, straight views': `${size(cellTransform('cardinal'))} px`,
  'Floor cell, diagonal views': `${size(cellTransform('diagonal'))} px`,
  'Wall cell, straight views': `${wallSize('front')} px`,
  'Wall cell, diagonal views': `${wallSize('left')} px`,
  'Pixels per world unit': `${PIX_WU}`,
  'Camera elevation, straight views': `${VIEWS[0].elevation}°`,
  'Camera elevation, diagonal views': `${DIAGONAL_ELEVATION.toFixed(2)}°`,
  'Stretch across, diagonal views': DIAGONAL_STRETCH_X.toFixed(5),
  'Stretch down, diagonal views': DIAGONAL_STRETCH_Y.toFixed(5),
  'Buffer': `${BUFFER_WIDTH} × ${BUFFER_HEIGHT} px`,
  'Window': `${SCREEN_WIDTH} × ${SCREEN_HEIGHT} px`,
  'Wall level': `${WALL_HEIGHT} px`,
  'Wall level in world units': LEVEL_HEIGHT.toFixed(4),
  'Walking speed': `${WALK_SPEED} tiles/s`,
  'Walk frames': `${WALK_FRAMES}, ${WALK_FRAME_SECONDS} s each`,
  'One turn of 45°': `${TURN_SECONDS} s`,
};

test('the numbers in the write-up material are the real ones', () => {
  const section = readNote().split('\n## ').find((part) => part.startsWith('Numbers\n'));
  assert.ok(section, 'it has a Numbers section');
  const rows = [...section.matchAll(/^\| ([^|]+?) \| ([^|]+?) \|$/gm)]
    .map(([, name, value]) => [name, value]).filter(([name]) => name !== 'What');
  assert.deepEqual(Object.fromEntries(rows), NUMBERS);
  assert.equal(rows.length, Object.keys(NUMBERS).length, 'no row twice');
});

test('everything the write-up material points to exists', () => {
  const note = readNote();
  const root = new URL('../', import.meta.url);
  const inCode = [...note.matchAll(/`([^`\n]+)`/g)].map(([, text]) => text);

  const files = inCode.filter((text) => /^(www|tools|tests|notes|references)\/|^[A-Z]+\.md$/.test(text));
  assert.ok(files.length > 10, `${files.length} files`);
  for (const file of files) assert.ok(existsSync(new URL(file, root)), file);

  const code = readFileSync(new URL('www/demo.js', root), 'utf8') + files
    .filter((file) => /\.(mjs|wgsl)$/.test(file))
    .map((file) => readFileSync(new URL(file, root), 'utf8')).join('\n');
  const functions = inCode.filter((text) => /^\w+\(.*\)$/.test(text)).map((text) => text.split('(')[0]);
  assert.ok(functions.length > 5, `${functions.length} functions`);
  for (const name of functions) {
    assert.match(code, new RegExp(`\\b(function|fn|const) ${name}\\b`), `${name}()`);
  }

  const links = [...note.matchAll(/\]\(([^)\s]+)\)/g)].map(([, path]) => path)
    .filter((path) => !/^https?:/.test(path));
  assert.ok(links.length >= 9, 'it links to the pictures');
  for (const link of links) assert.ok(existsSync(new URL(link, NOTE)), link);
});
