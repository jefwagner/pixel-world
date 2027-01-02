// Tests for the world file reader. Run with: node --test tests/world.test.mjs

import test from 'node:test';
import assert from 'node:assert/strict';

import { SPRITES } from '../tools/spriteArt.mjs';
import {
  PATTERNS, ROOF_PATTERNS, WALL_PATTERNS, buildTileset,
} from '../tools/tileset.mjs';
import { COMPASS_VIEWS, tileNames as namesOf } from '../www/tiles.mjs';
import { parseWorld } from '../www/world.mjs';
import { readWorld, worldFiles } from './worldFiles.mjs';

const { manifest } = buildTileset('basic', PATTERNS, WALL_PATTERNS, SPRITES, ROOF_PATTERNS);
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

test('arrows become slopes on top of the blocks', () => {
  const json = makeWorld();
  json.terrain.tiles = new Array(6).fill('gggggg');
  json.legend.h.slope = 'slate';
  json.buildings = [{ x: 1, y: 12, z: 2, block: 'h', height: [[24, 12, 24], [12, 36, 0]] }];
  const flat = parseWorld(json, manifest);
  json.buildings[0].slopes = ['v>.', '<^.'];
  const world = parseWorld(json, manifest);

  // The top row is x 2, and the blocks start at level 1.
  const made = (x, z, level, uphill) => ({ x, z, level, uphill, wall: 'brick', roof: 'slate' });
  const expected = [
    made(2, 2, 3, '-x'), made(2, 3, 2, '+z'), made(1, 2, 2, '-z'), made(1, 3, 4, '+x'),
  ];
  const sorted = (slopes) => slopes.map((slope) => JSON.stringify(slope)).sort();
  assert.deepEqual(sorted(world.slopes), sorted(expected));
  assert.deepEqual(world.blocks, flat.blocks);
  assert.deepEqual(flat.slopes, []);
});

test('only buildings with arrows have slopes', () => {
  const json = makeWorld();
  assert.deepEqual(parseWorld(json, manifest).slopes, []);
  json.buildings[0].slopes = ['.']; // needs no roof in the legend
  assert.deepEqual(parseWorld(json, manifest).slopes, []);
  for (const name of Object.keys(worldFiles)) {
    const { length } = readWorld(name, manifest).slopes;
    assert.equal(length, name === 'village' ? 6 : 0, name);
  }
});

test('parseWorld rejects bad slopes', () => {
  const sloped = (slopes, height = [[12, 12], [12, 0]]) => (w) => {
    w.legend.h.slope = 'slate';
    Object.assign(w.buildings[0], { height, slopes });
  };
  const at = 'buildings[0].slopes';
  assertRejected('legend.h.slope: unknown roof "thatch"', (w) => { w.legend.h.slope = 'thatch'; });
  assertRejected('legend.h.slope: expected a non-empty string', (w) => { w.legend.h.slope = 1; });
  assertRejected(`${at}: expected a non-empty array`, sloped('^^'));
  assertRejected(`${at}: expected 2 rows, found 1`, sloped(['^^']));
  assertRejected(`${at}[1]: expected a non-empty string`, sloped(['^^', 3]));
  assertRejected(`${at}[1]: expected 2 characters, found 1`, sloped(['^^', '^']));
  assertRejected(`${at}[0][1]: unknown slope "V" (use ^, v, <, > or .)`, sloped(['^V', '..']));
  assertRejected(`${at}[1][1]: a slope needs a height above 0`, sloped(['..', '.^']));
  assertRejected(`${at}[0][0]: legend entry "h" has no slope`, (w) => { w.buildings[0].slopes = ['^']; });

  // A slope fills the level above its blocks, whichever building comes first.
  const above = { x: 0, y: 12, z: 0, block: 'h', height: [[12]] };
  const under = { x: 0, y: 0, z: 0, block: 'h', height: [[12]], slopes: ['^'] };
  const both = (...buildings) => (w) => { w.legend.h.slope = 'slate'; w.buildings = buildings; };
  assertRejected('buildings[1].height[0][0]: shares space with buildings[0]', both(under, above));
  assertRejected('buildings[1].slopes[0][0]: shares space with buildings[0]', both(above, under));
});

test('objects keep their positions, and facings become degrees', () => {
  const json = makeWorld();
  json.objects = [
    { sprite: 'hero', x: 1.5, y: 5, z: 3.25, facing: 'SE' },
    { sprite: 'tree', x: 0, y: 0, z: 0 },
  ];
  assert.deepEqual(parseWorld(json, manifest).objects, [
    { sprite: 'hero', x: 1.5, y: 5, z: 3.25, facing: 135 },
    { sprite: 'tree', x: 0, y: 0, z: 0, facing: null },
  ]);
});

test('objects are optional, and may face eight ways', () => {
  assert.deepEqual(parseWorld(makeWorld(), manifest).objects, []);
  const json = makeWorld();
  json.objects = COMPASS_VIEWS.map((facing) => ({ sprite: 'hero', x: 1, y: 0, z: 1, facing }));
  assert.deepEqual(
    parseWorld(json, manifest).objects.map(({ facing }) => facing),
    [0, 45, 90, 135, 180, 225, 270, 315],
  );
});

test('objects may overlap buildings and each other', () => {
  const json = makeWorld();
  const object = { sprite: 'tree', x: 0.5, y: 0, z: 0.5 }; // inside the building
  json.objects = [object, { ...object }];
  assert.equal(parseWorld(json, manifest).objects.length, 2);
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
  assertRejected('objects[0].y: -3 is not supported yet (use 0 or more)', (w) => {
    w.objects = [{ sprite: 'tree', x: 1, y: -3, z: 1 }];
  });
});

test('buildings may touch but not share space', () => {
  const add = (y) => (w) => { w.buildings.push({ x: 0, y, z: 0, block: 'h', height: [[12]] }); };
  assertRejected('buildings[1].height[0][0]: shares space with buildings[0]', add(0));

  const json = makeWorld();
  add(12)(json);
  assert.equal(parseWorld(json, manifest).blocks.length, 2);
});

test('parseWorld rejects bad objects', () => {
  const hero = (changes) => (w) => {
    w.objects = [{ sprite: 'hero', x: 1, y: 0, z: 1, facing: 'S', ...changes }];
  };
  const tree = (changes) => (w) => {
    w.objects = [{ sprite: 'tree', x: 1, y: 0, z: 1, ...changes }];
  };
  assertRejected('objects: expected an array', (w) => { w.objects = {}; });
  assertRejected('objects[0]: expected an object', (w) => { w.objects = ['tree']; });
  assertRejected('objects[0]: unknown field "size"', tree({ size: 2 }));
  assertRejected('objects[0].sprite: unknown sprite "tre"', tree({ sprite: 'tre' }));
  assertRejected('objects[0].sprite: expected a non-empty string', tree({ sprite: undefined }));

  assertRejected('objects[0].facing: unknown direction "Q"', hero({ facing: 'Q' }));
  assertRejected(
    'objects[0].facing: expected a direction, because "hero" has eight pictures',
    hero({ facing: undefined }),
  );
  assertRejected('objects[0].facing: "tree" looks the same from every side', tree({ facing: 'S' }));

  for (const axis of ['x', 'z']) {
    assertRejected(`objects[0].${axis}: expected a number, found "1"`, tree({ [axis]: '1' }));
    assertRejected(`objects[0].${axis}: expected a number, found nothing`, tree({ [axis]: undefined }));
  }
  assertRejected('objects[0].y: expected a whole number, found 0.5', tree({ y: 0.5 }));
  assertRejected('objects[0].y: expected a whole number, found nothing', tree({ y: undefined }));

  const outside = (x, z) => `objects[0]: feet are outside the map, at x ${x}, z ${z}`;
  assertRejected(outside(3, 1), tree({ x: 3 }));
  assertRejected(outside(-0.1, 1), tree({ x: -0.1 }));
  assertRejected(outside(1, 4), tree({ z: 4 }));
  assertRejected(outside(1, -0.1), tree({ z: -0.1 }));
  const json = makeWorld();
  tree({ x: 2.99, z: 3.99 })(json);
  assert.equal(parseWorld(json, manifest).objects.length, 1);
});

test('the village has one hero, the player, and each NPC once', () => {
  const { objects, player } = readWorld('village', manifest);
  const people = objects.filter(({ sprite }) => !['tree', 'bush'].includes(sprite));
  assert.deepEqual(people.map(({ sprite }) => sprite).sort(), ['hero', 'npc1', 'npc2', 'npc3', 'npc4']);
  assert.equal(objects[player].sprite, 'hero');
});

test('one object can be the player', () => {
  const json = makeWorld();
  assert.equal(parseWorld(json, manifest).player, null);
  json.objects = [
    { sprite: 'tree', x: 1, y: 0, z: 1 },
    { sprite: 'hero', x: 1, y: 0, z: 2, facing: 'S' },
  ];
  assert.equal(parseWorld(json, manifest).player, null);
  json.objects[1].player = true;
  const world = parseWorld(json, manifest);
  assert.equal(world.player, 1);
  assert.deepEqual(world.objects[1], { sprite: 'hero', x: 1, y: 0, z: 2, facing: 180 });
});

test('parseWorld rejects bad players', () => {
  const hero = { sprite: 'hero', x: 1, y: 0, z: 1, facing: 'S' };
  assertRejected('objects[2].player: objects[0] is already the player', (w) => {
    w.objects = [{ ...hero, player: true }, hero, { ...hero, player: true }];
  });
  assertRejected('objects[0].player: "tree" can\'t be the player: it has only one picture', (w) => {
    w.objects = [{ sprite: 'tree', x: 1, y: 0, z: 1, player: true }];
  });
  for (const value of [false, 'yes', 1, null]) {
    assertRejected(`objects[0].player: expected true, found ${JSON.stringify(value)}`, (w) => {
      w.objects = [{ ...hero, player: value }];
    });
  }
});
