// Tests for the sprite helpers. Run with: node --test tests/sprites.test.mjs

import test from 'node:test';
import assert from 'node:assert/strict';

import { SPRITES } from '../tools/spriteArt.mjs';
import { PATTERNS, WALL_PATTERNS, buildTileset } from '../tools/tileset.mjs';
import { cellOrigin } from '../www/floor.mjs';
import {
  BUFFER_WIDTH, BUFFER_HEIGHT, CROP_ORIGIN_X, CROP_ORIGIN_Y, SCREEN_WIDTH, SCREEN_HEIGHT, VIEWS,
  createCamera, createWindowRect, placeCamera,
} from '../www/projection.mjs';
import {
  CELLS_PER_SPRITE, SPRITE_INSTANCE_FLOATS, SPRITE_NUDGE, WALK_FRAME_SECONDS,
  followCamera, spriteCells, spriteInstances, spriteOrigin, spritePicture,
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
      const [dx, dy] = view.kind === 'cardinal' ? [0, -21] : [3, -20];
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
  // bush, hero, npc1 to npc4, tree; 40 cells each: standing N, NE, E and so on, then walking.
  const instances = spriteInstances([hero({ y: 12, facing: 90 }), TREE], names);
  assert.ok(instances instanceof Float32Array);
  assert.equal(SPRITE_INSTANCE_FLOATS, 5);
  assert.deepEqual(
    [...instances], [3.5, Math.fround(LEVEL_HEIGHT), 4.5, 42, 2, 1.5, 0, 2.5, 240, 1],
  );
});

test('spriteCells holds the picture for every facing in the view', () => {
  const cells = spriteCells(manifest, names, 90);
  assert.equal(cells.length, 7 * 40 * 8);
  const cell = (index) => [...cells.subarray(index * 8, index * 8 + 8)];
  // A hero facing E in view E shows its back: picture N, at (0, 22).
  assert.deepEqual(
    cell(42), [0, 22 / 366, 14 / 112, 46 / 366, 14, 24, 0, 0].map(Math.fround),
  );
  for (let i = 240; i < 280; i++) {
    assert.deepEqual(cell(i), [0, 298 / 366, 24 / 112, 332 / 366, 24, 34, 0, 0].map(Math.fround));
  }
});

test('spritePicture steps through the walk', () => {
  assert.equal(WALK_FRAME_SECONDS, 0.125);
  const { pictures, walk } = manifest.sprites.hero;
  // Facing S in view E shows the right side: picture E.
  const show = (walked) => spritePicture(manifest, hero({ walked }), 90);
  assert.deepEqual(show(undefined), pictures.E);
  const times = [[0.01, 0], [0.12, 0], [0.13, 1], [0.26, 2], [0.49, 3], [0.51, 0], [10.3, 2]];
  for (const [walked, frame] of times) {
    assert.deepEqual(show(walked), walk.E[frame], `${walked} s`);
  }
  assert.deepEqual(
    spritePicture(manifest, { ...TREE, walked: 0.3 }, 90), manifest.sprites.tree.pictures.any,
  );
});

test('every sprite, pose and facing has its own cell with the right picture', () => {
  assert.equal(CELLS_PER_SPRITE, 40);
  const poses = [undefined, 0.06, 0.19, 0.31, 0.44];
  const objects = names.flatMap((sprite) => poses.flatMap((walked) => (
    [0, 45, 90, 135, 180, 225, 270, 315].map((facing) => hero({ sprite, walked, facing }))
  )));
  const instances = spriteInstances(objects, names);
  const indices = objects.map((_, i) => instances[i * SPRITE_INSTANCE_FLOATS + 3]);
  assert.deepEqual(indices, objects.map((_, i) => i));

  for (const { azimuth } of VIEWS) {
    const cells = spriteCells(manifest, names, azimuth);
    assert.equal(cells.length, objects.length * 8);
    objects.forEach((object, i) => {
      const [u, v, , , width, height] = cells.subarray(i * 8, i * 8 + 8);
      const rect = spritePicture(manifest, object, azimuth);
      assert.deepEqual(
        [Math.round(u * 112), Math.round(v * 366), width, height],
        [rect.x, rect.y, rect.width, rect.height], `${azimuth} ${object.sprite} cell ${i}`,
      );
    });
  }
});

// --- idling ------------------------------------------------------------

// Every picture of one direction, in the order in which the idle shows them.
const idleOf = (sprite, direction) => {
  const { pictures, idle } = manifest.sprites[sprite];
  return [pictures[direction], ...idle.frames[direction]];
};

test('an idle steps through its frames and starts again', () => {
  const show = (object, clock) => spritePicture(manifest, object, 0, clock);
  const standing = idleOf('hero', 'S');
  assert.equal(standing.length, 4);
  for (const [clock, frame] of [
    [0, 0], [0.249, 0], [0.25, 1], [0.5, 2], [0.75, 3], [0.999, 3], [1, 0], [3.25, 1],
  ]) assert.deepEqual(show(hero(), clock), standing[frame], `hero at ${clock}`);

  const swaying = idleOf('tree', 'any');
  assert.equal(swaying.length, 2);
  for (const [clock, frame] of [[0, 0], [0.499, 0], [0.5, 1], [1, 0]]) {
    assert.deepEqual(show(TREE, clock), swaying[frame], `tree at ${clock}`);
  }
});

test('a walking hero does not idle', () => {
  for (const walked of [0, 0.19, 0.44]) {
    const expected = spritePicture(manifest, hero({ walked }), 0);
    assert.ok(manifest.sprites.hero.walk.S.some((rect) => rect === expected));
    for (const clock of [0.3, 0.6, 0.9]) {
      assert.equal(spritePicture(manifest, hero({ walked }), 0, clock), expected);
    }
  }
});

test('idle frames turn against the camera', () => {
  for (const { azimuth } of VIEWS) {
    for (const facing of [0, 45, 90, 135, 180, 225, 270, 315]) {
      assert.deepEqual(
        spritePicture(manifest, hero({ facing }), azimuth, 0.6),
        idleOf('hero', viewNameForAzimuth(facing - azimuth))[2], `${facing} in ${azimuth}`,
      );
    }
  }
});

test('a sprite without an idle never changes, and without a clock none does', () => {
  for (const sprite of names) {
    const { pictures, idle } = manifest.sprites[sprite];
    const standing = pictures.any ?? pictures.S;
    assert.equal(spritePicture(manifest, hero({ sprite }), 0), standing, sprite);
    if (idle) continue;
    for (const clock of [0.3, 0.6, 0.9]) {
      assert.equal(spritePicture(manifest, hero({ sprite }), 0, clock), standing, sprite);
    }
  }
  assert.deepEqual(names.filter((name) => !manifest.sprites[name].idle), [
    'npc1', 'npc2', 'npc3', 'npc4',
  ]);
});

test('spriteCells follows the clock as spritePicture does', () => {
  const poses = [undefined, 0.06, 0.19, 0.31, 0.44];
  for (const clock of [0, 0.3, 0.6, 0.8]) {
    for (const { azimuth } of VIEWS) {
      const cells = spriteCells(manifest, names, azimuth, clock);
      let i = 0;
      for (const sprite of names) {
        for (const walked of poses) {
          for (const facing of [0, 45, 90, 135, 180, 225, 270, 315]) {
            const rect = spritePicture(manifest, hero({ sprite, walked, facing }), azimuth, clock);
            const [u, v] = cells.subarray(i * 8);
            assert.deepEqual(
              [Math.round(u * 112), Math.round(v * 366)], [rect.x, rect.y],
              `${clock} ${azimuth} ${sprite} cell ${i}`,
            );
            i++;
          }
        }
      }
    }
  }
});

// --- followCamera ------------------------------------------------------

// Two seconds of walking in every direction and every view, as [view, object].
function* walks(changes) {
  for (const view of VIEWS) {
    for (let facing = 0; facing < 360; facing += 45) {
      const radians = facing * Math.PI / 180;
      for (let frame = 0; frame < 120; frame++) {
        const x = 7.13 + Math.cos(radians) * 3 * frame / 60;
        const z = 6.37 + Math.sin(radians) * 3 * frame / 60;
        yield [view, hero({ x, z, facing, ...changes })];
      }
    }
  }
}

// Where the middle of an object's feet appears in the visible window.
function feetInWindow({ cameraView, cropOffset }, object, view) {
  const rect = spritePicture(manifest, object, view.azimuth);
  const origin = spriteOrigin(cameraView, object, rect);
  return [
    origin.x + rect.width / 2 - CROP_ORIGIN_X - cropOffset.x,
    origin.y + rect.height - CROP_ORIGIN_Y - cropOffset.y,
  ];
}

test('a followed hero stays on the same screen pixel', () => {
  for (const snap of [true, false]) {
    for (const [view, object] of walks()) {
      const placed = followCamera(view, object, manifest, { snap });
      assert.deepEqual(
        feetInWindow(placed, object, view), [SCREEN_WIDTH / 2, SCREEN_HEIGHT / 2],
        `${view.azimuth} at ${object.x},${object.z} snap ${snap}`,
      );
    }
  }
});

test('while following, the window moves by whole pixels inside the buffer', () => {
  for (const [view, object] of walks()) {
    const { cameraView, cropOffset, windowRect } = followCamera(view, object, manifest);
    const placed = placeCamera(view, [object.x, 0, object.z]);
    assert.deepEqual(cameraView, placed.cameraView); // still on the snapping grid
    const [x, y] = [CROP_ORIGIN_X + cropOffset.x, CROP_ORIGIN_Y + cropOffset.y];
    assert.ok(Number.isInteger(x) && Number.isInteger(y), `${x},${y}`);
    assert.ok(x >= 0 && x + SCREEN_WIDTH <= BUFFER_WIDTH, `x ${x}`);
    assert.ok(y >= 0 && y + SCREEN_HEIGHT <= BUFFER_HEIGHT, `y ${y}`);
    assert.deepEqual(windowRect, createWindowRect(x, y));
  }
});

test('a followed hero is as steady above the ground', () => {
  for (const [view, object] of walks({ y: 36 })) {
    const placed = followCamera(view, object, manifest);
    assert.deepEqual(
      feetInWindow(placed, object, view), [SCREEN_WIDTH / 2, SCREEN_HEIGHT / 2 - 36],
      `${view.azimuth} at ${object.x},${object.z}`,
    );
  }
});
