// Tests for walking and collisions. Run with: node --test tests/walking.test.mjs

import test from 'node:test';
import assert from 'node:assert/strict';

import { SPRITES } from '../tools/spriteArt.mjs';
import {
  PATTERNS, ROOF_PATTERNS, WALL_PATTERNS, buildTileset,
} from '../tools/tileset.mjs';
import { VIEWS, placeCamera } from '../www/projection.mjs';
import { projectFeet } from '../www/sprites.mjs';
import { WALK_SPEED, findObstacles, walk, walkHeading } from '../www/walking.mjs';
import { parseWorld } from '../www/world.mjs';
import { readWorld } from './worldFiles.mjs';

const { manifest } = buildTileset('basic', PATTERNS, WALL_PATTERNS, SPRITES, ROOF_PATTERNS);
const HEADINGS = [0, 45, 90, 135, 180, 225, 270, 315];
const HERO_RADIUS = 6 / 14;
const keys = (...held) => Object.fromEntries(held.map((key) => [key, true]));

// In the order of HEADINGS, as seen in view N, with the way they point on screen.
const KEYS = [
  [keys('up'), [0, -1]],
  [keys('up', 'right'), [1, -1]],
  [keys('right'), [1, 0]],
  [keys('down', 'right'), [1, 1]],
  [keys('down'), [0, 1]],
  [keys('down', 'left'), [-1, 1]],
  [keys('left'), [-1, 0]],
  [keys('up', 'left'), [-1, -1]],
];

const makeWorld = (objects, buildings = []) => parseWorld({
  version: 1,
  name: 'field',
  tileset: 'basic.json',
  legend: { g: { top: 'grass' }, h: { top: 'stone', wall: 'brick', slope: 'slate' } },
  terrain: { tiles: new Array(12).fill('g'.repeat(12)) },
  buildings,
  objects,
}, manifest);
const heroAt = (x, z, y = 0) => ({ sprite: 'hero', x, y, z, facing: 'S' });
const wall = (x, z, height, y = 0) => ({ x, y, z, block: 'h', height });

// Walk the first object of a world, one frame at a time.
function walkFrames(world, heading, seconds, frames = Math.round(seconds * 60)) {
  const obstacles = findObstacles(world, manifest, 0);
  let object = world.objects[0];
  for (let i = 0; i < frames; i++) object = walk(object, heading, seconds / frames, obstacles);
  return object;
}

function assertNear(actual, expected, label, tolerance = 1e-6) {
  assert.ok(Math.abs(actual - expected) <= tolerance, `${label}: ${actual}, not ${expected}`);
}

// --- direction ---------------------------------------------------------

test('walkHeading turns keys into eight directions', () => {
  KEYS.forEach(([held], i) => assert.equal(walkHeading(held, 0), HEADINGS[i]));
  assert.equal(walkHeading(keys('up', 'left', 'right'), 0), 0);
  assert.equal(walkHeading(keys(), 0), null);
  assert.equal(walkHeading(keys('up', 'down'), 0), null);
  assert.equal(walkHeading(keys('up', 'down', 'left', 'right'), 0), null);
});

test('the keys point the same way on screen in every view', () => {
  for (const view of VIEWS) {
    const { cameraView } = placeCamera(view, [6, 0, 6]);
    const from = projectFeet(cameraView, { x: 6, y: 0, z: 6 });
    for (const [held, [right, down]] of KEYS) {
      const heading = walkHeading(held, view.azimuth);
      assert.ok(HEADINGS.includes(heading), `${heading}`);
      const radians = heading * Math.PI / 180;
      const to = projectFeet(cameraView, {
        x: 6 + Math.cos(radians), y: 0, z: 6 + Math.sin(radians),
      });
      const sign = (value) => (Math.abs(value) < 1e-3 ? 0 : Math.sign(value));
      assert.deepEqual(
        [sign(to.x - from.x), sign(to.y - from.y)], [right, down],
        `${view.azimuth} ${Object.keys(held)}`,
      );
    }
  }
});

// --- walking -----------------------------------------------------------

test('walking covers the same ground in every direction', () => {
  assert.equal(WALK_SPEED, 3);
  const world = makeWorld([heroAt(6, 6)]);
  const obstacles = findObstacles(world, manifest, 0);
  const start = Object.freeze({ ...world.objects[0], y: 0 });
  for (const heading of HEADINGS) {
    const end = walk(start, heading, 1, obstacles);
    const radians = heading * Math.PI / 180;
    assertNear(end.x - 6, 3 * Math.cos(radians), `x at ${heading}`);
    assertNear(end.z - 6, 3 * Math.sin(radians), `z at ${heading}`);
    assert.deepEqual([end.sprite, end.y, end.facing], ['hero', 0, heading]);
  }
});

test('with no heading, nothing changes', () => {
  const world = makeWorld([heroAt(6, 6)]);
  const [start] = world.objects;
  assert.deepEqual(walk(start, null, 1, findObstacles(world, manifest, 0)), start);
});

test('walked counts the time spent walking, until the object stands', () => {
  const world = makeWorld([heroAt(3, 5.5)], [wall(5, 5, [[24]])]);
  const start = world.objects[0];
  assert.equal(start.walked, undefined);
  // The last second is spent against the wall.
  assertNear(walkFrames(world, 0, 1.5, 90).walked, 1.5, 'short frames');
  const end = walkFrames(world, 0, 1.5, 3);
  assertNear(end.walked, 1.5, 'long frames');

  const standing = walk(end, null, 1 / 60, findObstacles(world, manifest, 0));
  assert.deepEqual(standing, { ...start, x: end.x, z: end.z, facing: 0 });
});

test('walking does not depend on the frame rate', () => {
  const open = makeWorld([heroAt(3, 3)]);
  const beside = makeWorld([heroAt(3, 3)], [wall(4, 0, [new Array(12).fill(24)])]);
  for (const world of [open, beside]) {
    const long = walkFrames(world, 45, 0.5, 1);
    const short = walkFrames(world, 45, 0.5, 30);
    assertNear(long.x, short.x, 'x', 0.01);
    assertNear(long.z, short.z, 'z', 0.01);
  }
});

// --- collisions --------------------------------------------------------

test('findObstacles keeps only what is at the same height', () => {
  const rug = structuredClone(manifest);
  rug.sprites.bush.radius = 0;
  const world = makeWorld([
    heroAt(3.5, 3),
    heroAt(3.5, 6),
    heroAt(3.5, 3, 36), // on top of the gate
    { sprite: 'tree', x: 8, y: 0, z: 8 },
    { sprite: 'bush', x: 9, y: 0, z: 9 },
  ], [wall(3, 1, [[24, 0, 0, 24]]), wall(3, 1, [[12, 12, 12, 12]], 24)]);

  const { radius, width, depth, blocks, circles } = findObstacles(world, rug, 0);
  assert.deepEqual([radius, width, depth], [HERO_RADIUS, 12, 12]);
  const byZ = (a, b) => a.z - b.z;
  assert.deepEqual(blocks.sort(byZ), [{ x: 3, z: 1 }, { x: 3, z: 4 }]);
  assert.deepEqual(
    circles.sort(byZ),
    [{ x: 3.5, z: 6, radius: HERO_RADIUS }, { x: 8, z: 8, radius: 3 / 14 }],
  );
});

test('walls stop the hero at its own radius, however long the frame', () => {
  const sides = [ // heading, start, and where it stops
    [0, [2.5, 5.5], [5 - HERO_RADIUS, 5.5]],
    [180, [8.5, 5.5], [6 + HERO_RADIUS, 5.5]],
    [90, [5.5, 2.5], [5.5, 5 - HERO_RADIUS]],
    [270, [5.5, 8.5], [5.5, 6 + HERO_RADIUS]],
  ];
  for (const [heading, [x, z], [stopX, stopZ]] of sides) {
    const world = makeWorld([heroAt(x, z)], [wall(5, 5, [[12]])]);
    for (const frames of [300, 1]) {
      const end = walkFrames(world, heading, 5, frames);
      assertNear(end.x, stopX, `${heading} x in ${frames}`);
      assertNear(end.z, stopZ, `${heading} z in ${frames}`);
      assert.equal(end.facing, heading);
    }
  }
});

test('a slope stops the hero like a wall, but not one overhead', () => {
  const starts = [ // heading, start, and where it stops
    [0, [2.5, 5.5], [5 - HERO_RADIUS, 5.5]],
    [180, [8.5, 5.5], [6 + HERO_RADIUS, 5.5]],
    [90, [5.5, 2.5], [5.5, 5 - HERO_RADIUS]],
    [270, [5.5, 8.5], [5.5, 6 + HERO_RADIUS]],
  ];
  // The hero is 24 pixels tall. Standing at 12, only the slope is at its height.
  // On the ground, a block at 24 and the slope on it are both overhead.
  const roofAt = (y, arrow) => ({ ...wall(5, 5, [[12]], y), slopes: [arrow] });
  for (const [heading, [x, z], [stopX, stopZ]] of starts) {
    for (const arrow of '^v<>') {
      const stopped = walkFrames(makeWorld([heroAt(x, z, 12)], [roofAt(0, arrow)]), heading, 5);
      assertNear(stopped.x, stopX, `${heading} ${arrow} x`);
      assertNear(stopped.z, stopZ, `${heading} ${arrow} z`);
      const free = walkFrames(makeWorld([heroAt(x, z)], [roofAt(24, arrow)]), heading, 1);
      assertNear(Math.hypot(free.x - x, free.z - z), WALK_SPEED, `${heading} ${arrow} under`);
    }
  }
});

test('the hero slides along walls and rests in corners', () => {
  // A long wall made of separate blocks, with a corner at its far end.
  const world = makeWorld(
    [heroAt(5 - HERO_RADIUS, 1.5)],
    [wall(5, 0, [new Array(10).fill(24)]), wall(3, 10, [[24], [24], [24]])],
  );
  const obstacles = findObstacles(world, manifest, 0);
  let object = world.objects[0];
  for (let frame = 0; frame < 120; frame++) {
    const next = walk(object, 45, 1 / 60, obstacles);
    assertNear(next.x, 5 - HERO_RADIUS, `x in frame ${frame}`);
    assertNear(next.z - object.z, 3 * Math.SQRT1_2 / 60, `slide in frame ${frame}`);
    object = next;
  }
  object = walk(object, 45, 5, obstacles);
  for (let frame = 0; frame < 60; frame++) {
    object = walk(object, 45, 1 / 60, obstacles);
    assertNear(object.x, 5 - HERO_RADIUS, 'corner x');
    assertNear(object.z, 10 - HERO_RADIUS, 'corner z');
  }
});

test('the hero stays on the map', () => {
  const world = makeWorld([heroAt(6, 6)]);
  const [low, high] = [HERO_RADIUS, 12 - HERO_RADIUS];
  const expected = {
    0: [high, 6], 45: [high, high], 90: [6, high], 135: [low, high],
    180: [low, 6], 225: [low, low], 270: [6, low], 315: [high, low],
  };
  for (const heading of HEADINGS) {
    const end = walkFrames(world, heading, 5);
    assertNear(end.x, expected[heading][0], `${heading} x`);
    assertNear(end.z, expected[heading][1], `${heading} z`);
  }
});

test('trees block, but the hero slides round them', () => {
  const tree = { sprite: 'tree', x: 6, y: 0, z: 6 };
  const stopped = walkFrames(makeWorld([heroAt(3, 6), tree]), 0, 3);
  assertNear(stopped.x, 6 - 9 / 14, 'head-on x');
  assertNear(stopped.z, 6, 'head-on z');
  const passed = walkFrames(makeWorld([heroAt(3, 6.1), tree]), 0, 3);
  assert.ok(passed.x > 8 && passed.z > 6.1, `${passed.x}, ${passed.z}`);
});

test('the hero walks under a gate and through gaps that are wide enough', () => {
  const gate = [wall(5, 4, [[24, 0, 0, 24]]), wall(5, 4, [[12, 12, 12, 12]], 24)];
  assertNear(walkFrames(makeWorld([heroAt(3, 6)], gate), 0, 2).x, 9, 'under the gate');

  const oneTile = [wall(5, 5, [[24, 0, 24]])];
  assertNear(walkFrames(makeWorld([heroAt(3, 6.5)], oneTile), 0, 2).x, 9, 'one tile');

  const bush = (z) => ({ sprite: 'bush', x: 6, y: 0, z });
  // The gap is measured between the edges of the two circles.
  const [near, far] = [6 - 0.4 - 6 / 14, 6 + 0.4 + 6 / 14];
  const end = walkFrames(makeWorld([heroAt(3, 6), bush(near), bush(far)]), 0, 3);
  assert.ok(end.x < 6, `squeezed through to ${end.x}`);
});

test("the village's player starts clear and can walk under the gate", () => {
  const village = readWorld('village', manifest);
  const player = village.objects[village.player];
  const obstacles = findObstacles(village, manifest, village.player);
  const nudged = walk(player, 0, 1e-9, obstacles);
  assertNear(nudged.x, player.x, 'x');
  assertNear(nudged.z, player.z, 'z');
  // The gate fills the way through at x 14, z 5 to 7. It starts at 24 pixels, which is
  // exactly the hero's height.
  const end = walk(player, 0, 4, obstacles);
  assertNear(end.x, village.width - HERO_RADIUS, 'far side x');
  assert.ok(end.z > 5 && end.z < 7, `far side z ${end.z}`);
});

test('a long random walk never overlaps anything', () => {
  const village = readWorld('village', manifest);
  const obstacles = findObstacles(village, manifest, village.player);
  const { radius, width, depth, blocks, circles } = obstacles;
  let seed = 11;
  const random = () => {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return seed / 2147483648;
  };
  let object = village.objects[village.player];
  const visited = new Set();
  for (let i = 0; i < 4000; i++) {
    const heading = HEADINGS[Math.floor(random() * 8)];
    const seconds = random() < 0.05 ? 1.5 : random() * 0.3;
    object = walk(object, heading, seconds, obstacles);
    const { x, z } = object;
    visited.add(`${Math.floor(x)},${Math.floor(z)}`);

    const slack = 1e-5;
    assert.ok(x >= radius - slack && x <= width - radius + slack, `step ${i} x ${x}`);
    assert.ok(z >= radius - slack && z <= depth - radius + slack, `step ${i} z ${z}`);
    for (const block of blocks) {
      const dx = x - Math.max(block.x, Math.min(block.x + 1, x));
      const dz = z - Math.max(block.z, Math.min(block.z + 1, z));
      assert.ok(Math.hypot(dx, dz) >= radius - slack, `step ${i} in block ${block.x},${block.z}`);
    }
    for (const circle of circles) {
      const distance = Math.hypot(x - circle.x, z - circle.z);
      assert.ok(distance >= radius + circle.radius - slack, `step ${i} in a circle`);
    }
  }
  assert.ok(visited.size > 60, `only reached ${visited.size} tiles`);
});

test("the village's sloped house stands clear, and the player can walk along it", () => {
  const village = readWorld('village', manifest);
  const house = [6, 8, 0, 3]; // x from and to, z from and to
  for (const { x, z, uphill } of village.slopes) {
    assert.ok(x >= 6 && x < 8 && z >= 0 && z < 3, `${x},${z}`);
    assert.equal(uphill, x === 6 ? '+x' : '-x');
  }
  for (const { sprite, x, z } of village.objects) {
    const dx = x - Math.max(house[0], Math.min(house[1], x));
    const dz = z - Math.max(house[2], Math.min(house[3], z));
    const radius = manifest.sprites[sprite].radius / 14;
    assert.ok(Math.hypot(dx, dz) > radius, `${sprite} at ${x},${z} touches the house`);
  }

  // Along the plaza side, pressed against the wall.
  const objects = village.objects.map((object, i) => (
    i === village.player ? { ...object, x: 8.2, z: 3 + HERO_RADIUS } : object
  ));
  const obstacles = findObstacles({ ...village, objects }, manifest, village.player);
  let player = objects[village.player];
  for (let frame = 0; frame < 60; frame++) player = walk(player, 180, 1 / 60, obstacles);
  assertNear(player.x, 8.2 - WALK_SPEED, 'x');
  assertNear(player.z, 3 + HERO_RADIUS, 'z');
});
