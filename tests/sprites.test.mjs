// Tests for the sprite helpers. Run with: node --test tests/sprites.test.mjs

import test from 'node:test';
import assert from 'node:assert/strict';

import { PATTERNS, SPRITES, WALL_PATTERNS, buildTileset } from '../tools/tileset.mjs';
import { cellOrigin } from '../www/floor.mjs';
import {
  BUFFER_WIDTH, BUFFER_HEIGHT, VIEWS, createCamera, placeCamera,
} from '../www/projection.mjs';
import {
  SPRITE_INSTANCE_FLOATS, SPRITE_NUDGE, spriteCells, spriteInstances, spriteOrigin, spritePicture,
} from '../www/sprites.mjs';
import { spriteNames as namesOf, viewCell, viewNameForAzimuth } from '../www/tiles.mjs';
import { LEVEL_HEIGHT } from '../www/walls.mjs';

const { manifest } = buildTileset('basic', PATTERNS, WALL_PATTERNS, SPRITES);
const names = namesOf(manifest);
const hero = (changes) => ({ sprite: 'hero', x: 3.5, y: 0, z: 4.5, facing: 180, ...changes });
const TREE = { sprite: 'tree', x: 1.5, y: 0, z: 2.5, facing: null };

test('spritePicture turns against the camera', () => {
  const { pictures } = manifest.sprites.hero;
  const expected = ['E', 'NE', 'N', 'NW', 'W', 'SW', 'S', 'SE'];
  VIEWS.forEach(({ azimuth }, i) => {
    assert.deepEqual(
      spritePicture(manifest, hero({ facing: 90 }), azimuth), pictures[expected[i]],
      viewNameForAzimuth(azimuth),
    );
    assert.deepEqual(spritePicture(manifest, TREE, azimuth), manifest.sprites.tree.pictures.any);
  });
});

test('spriteOrigin puts the feet at the bottom middle', () => {
  for (const target of [[4, 0, 4], [3.93, 0, 4.21]]) {
    for (const view of VIEWS) {
      const { cameraView } = placeCamera(view, target);
      const label = `${viewNameForAzimuth(view.azimuth)} at ${target}`;
      const tile = cellOrigin(cameraView, viewCell(manifest, 'grass', view.azimuth).rect, 3, 4);
      const [dx, dy] = view.kind === 'cardinal' ? [0, -18] : [3, -17];
      const rect = spritePicture(manifest, hero(), view.azimuth);
      const origin = spriteOrigin(cameraView, hero(), rect);
      assert.deepEqual(
        [origin.x, origin.y], [Math.round(tile.x) + dx, Math.round(tile.y) + dy], label,
      );
      const raised = spriteOrigin(cameraView, hero({ y: 10 }), rect);
      assert.deepEqual([raised.x, raised.y], [origin.x, origin.y - 10], label);
    }
  }
});

test('rounding noise never moves a sprite', () => {
  const noise = 1e-5 / 14; // a hundred-thousandth of a pixel, in tiles
  for (const view of VIEWS) {
    const { cameraView } = placeCamera(view, [4, 0, 4]);
    for (const parts of [2, 4, 10, 100]) {
      for (let i = 0; i < parts; i++) {
        for (let j = 0; j < parts; j++) {
          const at = hero({ x: 3 + i / parts, z: 4 + j / parts });
          const rect = spritePicture(manifest, at, view.azimuth);
          const origin = spriteOrigin(cameraView, at, rect);
          for (const [dx, dz] of [[noise, 0], [-noise, 0], [0, noise], [0, -noise]]) {
            const moved = spriteOrigin(cameraView, { ...at, x: at.x + dx, z: at.z + dz }, rect);
            if (moved.x !== origin.x || moved.y !== origin.y) {
              assert.fail(`${view.azimuth} at ${at.x},${at.z}`);
            }
          }
        }
      }
    }
  }
});

test('32-bit arithmetic puts sprites on the same pixels', () => {
  // The position maths of vs_sprite, rounding every step as the GPU does.
  const f = Math.fround;
  const { width, height } = manifest.sprites.hero.pictures.N;
  const project = (camera, row, x, z) => f(f(f(f(camera[row] * f(x)) + 0)
    + f(camera[8 + row] * f(z))) + camera[12 + row]);
  const snap = (value) => Math.floor(f(f(value - SPRITE_NUDGE) + 0.5));
  for (const view of VIEWS) {
    const { cameraView } = placeCamera(view, [8, 0, 6]);
    const camera = createCamera(cameraView);
    for (const parts of [2, 4, 10, 100]) {
      // Every fraction of a tile, on tiles spread over the whole map.
      for (let i = 0; i < parts; i++) {
        for (let j = 0; j < parts; j++) {
          const at = hero({ x: (i * 5) % 16 + i / parts, z: (j * 7) % 12 + j / parts });
          const feetX = f(f(f(project(camera, 0, at.x, at.z) + 1) * 0.5) * BUFFER_WIDTH);
          const feetY = f(f(f(1 - project(camera, 1, at.x, at.z)) * 0.5) * BUFFER_HEIGHT);
          const origin = spriteOrigin(cameraView, at, { width, height });
          if (snap(f(feetX - width / 2)) !== origin.x || snap(feetY) - height !== origin.y) {
            assert.fail(`${view.azimuth} at ${at.x},${at.z}`);
          }
        }
      }
    }
  }
});

test('spriteInstances packs position, height, cell index and steps forward', () => {
  // bush, hero, tree; eight cells each, in the order N, NE, E and so on.
  const instances = spriteInstances([hero({ y: 12, facing: 90 }), TREE], names);
  assert.ok(instances instanceof Float32Array);
  assert.equal(SPRITE_INSTANCE_FLOATS, 5);
  assert.deepEqual(
    [...instances], [3.5, Math.fround(LEVEL_HEIGHT), 4.5, 10, 2, 1.5, 0, 2.5, 16, 1],
  );
});

test('spriteCells holds the picture for every facing in the view', () => {
  const cells = spriteCells(manifest, names, 90);
  assert.equal(cells.length, 192);
  const cell = (index) => [...cells.subarray(index * 8, index * 8 + 8)];
  // A hero facing E in view E shows its back: picture N, at (0, 11).
  assert.deepEqual(
    cell(10), [0, 11 / 66, 14 / 112, 32 / 66, 14, 21, 0, 0].map(Math.fround),
  );
  for (let i = 16; i < 24; i++) {
    assert.deepEqual(cell(i), [0, 32 / 66, 24 / 112, 1, 24, 34, 0, 0].map(Math.fround));
  }
});
