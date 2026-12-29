// Tests for the world file reader. Run with: node --test tests/world.test.mjs

import test from 'node:test';
import assert from 'node:assert/strict';

import { PATTERNS, WALL_PATTERNS, buildTileset } from '../tools/tileset.mjs';
import { floorLayouts } from '../www/floor.mjs';
import { SCENES, sceneSurfaces } from '../www/scene.mjs';
import { tileNames as namesOf } from '../www/tiles.mjs';
import { parseWorld } from '../www/world.mjs';

const { manifest } = buildTileset('basic', PATTERNS, WALL_PATTERNS);
const tileNames = namesOf(manifest);
const GRASS = tileNames.indexOf('grass');
const DIRT = tileNames.indexOf('dirt');

// A small valid world: 3 tiles along x, 4 along z.
const makeWorld = () => ({
  version: 1,
  name: 'test',
  tileset: '../assets/basic/basic.json',
  legend: {
    g: { top: 'grass' },
    d: { top: 'dirt' },
    h: { top: 'stone', wall: 'brick' },
  },
  terrain: { tiles: ['ggdg', 'gggg', 'dggg'] },
  buildings: [{ x: 0, y: 0, z: 0, block: 'h', height: [[12]] }],
});

// Break the small world in one place, and check the whole message.
function assertRejected(message, change) {
  const world = makeWorld();
  change(world);
  assert.throws(() => parseWorld(world, manifest), { message });
}

const sortBlocks = (blocks) => blocks
  .map((block) => JSON.stringify([block.x, block.z, block.level, block.wall, block.roof]))
  .sort();

// --- valid worlds ------------------------------------------------------

test('terrain reads like the screen in view N', () => {
  const world = parseWorld(makeWorld(), manifest);
  assert.equal(world.name, 'test');
  assert.equal(world.tileset, '../assets/basic/basic.json');
  assert.equal(world.width, 3);
  assert.equal(world.depth, 4);
  const expected = new Array(12).fill(GRASS);
  expected[0] = DIRT; // (0, 0)
  expected[8] = DIRT; // (2, 2)
  assert.deepEqual(world.tiles, expected);
});

test('a building becomes blocks', () => {
  const json = makeWorld();
  json.terrain.tiles = new Array(5).fill('ggggg');
  json.buildings = [{ x: 2, y: 12, z: 3, block: 'h', height: [[12, 24], [0, 12]] }];
  const made = (x, z, level) => ({ x, z, level, wall: 'brick', roof: 'stone' });
  assert.deepEqual(
    sortBlocks(parseWorld(json, manifest).blocks),
    sortBlocks([made(3, 3, 1), made(3, 4, 1), made(3, 4, 2), made(2, 4, 1)]),
  );
});

test('buildings and a flat terrain height are optional', () => {
  const plain = makeWorld();
  delete plain.buildings;
  const expected = parseWorld(plain, manifest);
  assert.deepEqual(expected.blocks, []);

  plain.terrain.height = [[0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0]];
  assert.deepEqual(parseWorld(plain, manifest), expected);
});

test('the demo building can be written as a world', () => {
  const json = makeWorld();
  json.terrain.tiles = new Array(8).fill('gggggggg');
  json.buildings = [{
    x: 2,
    y: 0,
    z: 2,
    block: 'h',
    height: [[24, 24, 0, 0], [24, 24, 0, 0], [24, 24, 24, 0], [24, 24, 24, 12]],
  }];
  const world = parseWorld(json, manifest);
  const layout = floorLayouts(tileNames, 8, 8)[GRASS];
  assert.deepEqual(world.tiles, layout.tiles);

  const surfaces = (blocks) => {
    const { floors, walls } = sceneSurfaces(blocks, layout, tileNames);
    return [...floors, ...walls].map((surface) => JSON.stringify(surface)).sort();
  };
  const hardcoded = SCENES.find(({ name }) => name === 'building').blocks;
  assert.deepEqual(surfaces(world.blocks), surfaces(hardcoded));
});

// --- rejected worlds ---------------------------------------------------

test('parseWorld rejects a bad top level', () => {
  for (const json of [null, [], 'world']) {
    assert.throws(() => parseWorld(json, manifest), { message: 'world: expected an object' });
  }
  assertRejected('version: expected 1, found 2', (w) => { w.version = 2; });
  assertRejected('name: expected a non-empty string', (w) => { delete w.name; });
  assertRejected('tileset: expected a non-empty string', (w) => { w.tileset = ''; });
  assertRejected('unknown field "colour"', (w) => { w.colour = 'red'; });
});

test('parseWorld rejects a bad legend', () => {
  assertRejected('legend: expected an object', (w) => { delete w.legend; });
  assertRejected('legend: has no entries', (w) => { w.legend = {}; });
  assertRejected('legend.gg: expected a one-character key', (w) => { w.legend.gg = { top: 'grass' }; });
  assertRejected('legend.g: expected an object', (w) => { w.legend.g = 'grass'; });
  assertRejected('legend.g.top: expected a non-empty string', (w) => { w.legend.g = {}; });
  assertRejected('legend.g.top: unknown tile "gras"', (w) => { w.legend.g.top = 'gras'; });
  assertRejected('legend.h.wall: unknown wall "brik"', (w) => { w.legend.h.wall = 'brik'; });
  assertRejected('legend.g: unknown field "side"', (w) => { w.legend.g.side = 'brick'; });
  // A name that every object has isn't a tile.
  assertRejected('legend.g.top: unknown tile "toString"', (w) => { w.legend.g.top = 'toString'; });
});

test('parseWorld rejects bad terrain', () => {
  assertRejected('terrain: expected an object', (w) => { w.terrain = ['gggg']; });
  assertRejected('terrain: unknown field "level"', (w) => { w.terrain.level = 1; });
  assertRejected('terrain.tiles: expected a non-empty array', (w) => { w.terrain.tiles = []; });
  assertRejected('terrain.tiles[0]: expected a non-empty string', (w) => { w.terrain.tiles[0] = ''; });
  assertRejected('terrain.tiles[2]: expected 4 letters, found 3', (w) => { w.terrain.tiles[2] = 'dgg'; });
  assertRejected('terrain.tiles[1][2]: unknown letter "q"', (w) => { w.terrain.tiles[1] = 'ggqg'; });

  const height = (rows) => (w) => { w.terrain.height = rows; };
  const flat = [0, 0, 0, 0];
  assertRejected('terrain.height: expected 3 rows, found 2', height([flat, flat]));
  assertRejected('terrain.height[1]: expected 4 numbers, found 3', height([flat, [0, 0, 0], flat]));
  assertRejected('terrain.height[1]: expected an array', height([flat, '0000', flat]));
  assertRejected('terrain.height[2][3]: expected a whole number, found 1.5', height([flat, flat, [0, 0, 0, 1.5]]));
  assertRejected('terrain.height[2][3]: expected a whole number, found "12"', height([flat, flat, [0, 0, 0, '12']]));
});

test('parseWorld rejects bad buildings', () => {
  const building = (changes) => (w) => { Object.assign(w.buildings[0], changes); };
  assertRejected('buildings: expected an array', (w) => { w.buildings = {}; });
  assertRejected('buildings[0]: expected an object', (w) => { w.buildings = ['h']; });
  assertRejected('buildings[0]: unknown field "roof"', building({ roof: 'stone' }));
  assertRejected('buildings[0].block: unknown letter "q"', building({ block: 'q' }));
  assertRejected('buildings[0].block: legend entry "g" has no wall', building({ block: 'g' }));
  for (const axis of ['x', 'y', 'z']) {
    assertRejected(`buildings[0].${axis}: expected a whole number, found 0.5`, building({ [axis]: 0.5 }));
    assertRejected(`buildings[0].${axis}: expected a whole number, found nothing`, (w) => { delete w.buildings[0][axis]; });
  }
  assertRejected('buildings[0].height: expected a non-empty array', building({ height: [] }));
  assertRejected('buildings[0].height[0]: expected a non-empty array', building({ height: [[]] }));
  assertRejected('buildings[0].height[1]: expected 2 numbers, found 1', building({ height: [[12, 12], [12]] }));
  assertRejected('buildings[0].height[0][0]: expected 0 or more, found -12', building({ height: [[-12]] }));
  assertRejected('buildings[0].height: every height is 0', building({ height: [[0, 0]] }));

  assertRejected('buildings[0].height[0][0]: outside the map, at x 3, z 0', building({ x: 3 }));
  assertRejected('buildings[0].height[0][0]: outside the map, at x 0, z -1', building({ z: -1 }));
  // An empty corner may hang over the edge: x 3 is off the map, x 2 isn't.
  const json = makeWorld();
  Object.assign(json.buildings[0], { x: 2, height: [[0], [12]] });
  assert.equal(parseWorld(json, manifest).blocks.length, 1);
});

test('parseWorld names what is not supported yet', () => {
  const building = (changes) => (w) => { Object.assign(w.buildings[0], changes); };
  assertRejected('terrain.height[1][1]: raised ground is not supported yet', (w) => {
    w.terrain.height = [[0, 0, 0, 0], [0, 12, 0, 0], [0, 0, 0, 0]];
  });
  assertRejected('buildings[0].y: -12 is not supported yet (use 0 or more)', building({ y: -12 }));
  assertRejected('buildings[0].y: 6 is not supported yet (use multiples of 12)', building({ y: 6 }));
  assertRejected('buildings[0].height[0][0]: 18 is not supported yet (use multiples of 12)', building({ height: [[18]] }));
  assertRejected('objects: not supported yet', (w) => { w.objects = []; });
});

test('buildings may touch but not share space', () => {
  const add = (y) => (w) => { w.buildings.push({ x: 0, y, z: 0, block: 'h', height: [[12]] }); };
  assertRejected('buildings[1].height[0][0]: shares space with buildings[0]', add(0));

  const json = makeWorld();
  add(12)(json);
  assert.equal(parseWorld(json, manifest).blocks.length, 2);
});
