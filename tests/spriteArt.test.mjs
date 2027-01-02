// Tests for the sprites cut out of art/. Run with: node --test tests/spriteArt.test.mjs

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { COMPASS_VIEWS } from '../www/tiles.mjs';
import { decodePng } from '../tools/png.mjs';
import { SPRITES, SPRITE_SOURCES, cutSprite } from '../tools/spriteArt.mjs';

const CELL = 64;
const STANDING = { idle: 0 };
const IDLES = [0, 1, 2, 3].map((idle) => ({ idle }));
const WALKS = [0, 1, 2, 3].map((walk) => ({ walk }));
const POSES = [...IDLES, ...WALKS];

// Where Zelda drew each direction of the hero: the column of its idle frames, and
// the row of the first. The walk is 4 columns further right.
const HERO_CELLS = {
  S: [0, 0], E: [1, 0], N: [2, 0], W: [3, 0],
  SE: [0, 4], NE: [1, 4], NW: [2, 4], SW: [3, 4],
};
const heroCell = (direction, { idle, walk }) => {
  const [column, row] = HERO_CELLS[direction];
  return walk === undefined ? [column, row + idle] : [column + 4, row + walk];
};

// The columns of an NPC's file, and the colour of each one's eyes.
const NPC_COLUMNS = ['S', 'SE', 'E', 'NE', 'N', 'NW', 'W', 'SW'];
const NPC_EYES = { npc1: '16,7,169', npc2: '0,155,127', npc3: '94,37,131', npc4: '11,91,98' };
const NPCS = Object.keys(NPC_EYES);

const artFile = (name) => decodePng(readFileSync(new URL(`../art/${name}.png`, import.meta.url)));
const FILES = {
  bush: artFile('bush'),
  hero: artFile('main_character'),
  npc1: artFile('NPC1'),
  npc2: artFile('NPC2'),
  npc3: artFile('NPC3'),
  npc4: artFile('NPC4'),
  tree: artFile('tree'),
};

// Every filled texel of a sprite's picture, as { x, y, colour }.
function texelsOf({ width, height, colourAt }, facing = 0, pose = STANDING) {
  const texels = [];
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const colour = colourAt(x, y, facing, pose);
      if (colour) texels.push({ x, y, colour: colour.join() });
    }
  }
  return texels;
}
const texelsFacing = (name, direction, pose = STANDING) => (
  texelsOf(SPRITES[name], COMPASS_VIEWS.indexOf(direction) * 45, pose)
);
const heroTexels = (direction, pose) => texelsFacing('hero', direction, pose);
const key = (texels) => JSON.stringify(texels);

// The colours of a cell's filled texels, row by row.
function cellColours({ width, data }, [column, row]) {
  const colours = [];
  for (let y = row * CELL; y < (row + 1) * CELL; y++) {
    for (let x = column * CELL; x < (column + 1) * CELL; x++) {
      const [r, g, b, a] = data.subarray((y * width + x) * 4, (y * width + x) * 4 + 4);
      if (a > 0) colours.push([r, g, b].join());
    }
  }
  return colours;
}

test('every picture comes from the right cell of its file', () => {
  // Each texel's colour says which cell it is in, and where in the cell.
  const marked = ({ width, height }) => {
    const data = new Uint8Array(width * height * 4);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const cell = Math.floor(y / CELL) * 8 + Math.floor(x / CELL);
        data.set([cell, x % CELL, y % CELL, 255], (y * width + x) * 4);
      }
    }
    return { width, height, data };
  };
  const cut = (name) => cutSprite(SPRITE_SOURCES[name], marked(FILES[name]));

  const hero = cut('hero');
  COMPASS_VIEWS.forEach((direction, i) => {
    for (const pose of POSES) {
      const [column, row] = heroCell(direction, pose);
      const down = direction === 'SW' && pose.walk === 0 ? 1 : 0; // drawn a pixel too low
      const label = `${direction} ${key(pose)}`;
      assert.deepEqual(hero.colourAt(0, 0, i * 45, pose), [row * 8 + column, 25, 19 + down], label);
      assert.deepEqual(hero.colourAt(13, 23, i * 45, pose), [row * 8 + column, 38, 42 + down], label);
    }
  });
  for (const name of NPCS) {
    const npc = cut(name);
    COMPASS_VIEWS.forEach((direction, i) => {
      const column = NPC_COLUMNS.indexOf(direction);
      assert.deepEqual(npc.colourAt(0, 0, i * 45, STANDING), [column, 26, 22], `${name} ${direction}`);
      assert.deepEqual(npc.colourAt(11, 20, i * 45, STANDING), [column, 37, 42], `${name} ${direction}`);
    });
  }
  for (const idle of [0, 1]) {
    assert.deepEqual(cut('tree').colourAt(0, 0, 0, { idle }), [idle, 20, 15]);
    assert.deepEqual(cut('bush').colourAt(0, 0, 0, { idle }), [idle, 24, 27]);
  }
});

test('half-transparent texels are refused', () => {
  const image = { ...FILES.bush, data: FILES.bush.data.slice() };
  cutSprite(SPRITE_SOURCES.bush, image);
  image.data[(30 * image.width + 30) * 4 + 3] = 128;
  assert.throws(() => cutSprite(SPRITE_SOURCES.bush, image), /bush\.png.*30,30.*transparent/);
});

test('cutting loses no texel and changes no colour', () => {
  const colours = (texels) => texels.map(({ colour }) => colour);
  for (const direction of COMPASS_VIEWS) {
    for (const pose of POSES) {
      assert.deepEqual(
        colours(heroTexels(direction, pose)),
        cellColours(FILES.hero, heroCell(direction, pose)), `${direction} ${key(pose)}`,
      );
    }
  }
  for (const name of NPCS) {
    for (const direction of COMPASS_VIEWS) {
      assert.deepEqual(
        colours(texelsFacing(name, direction)),
        cellColours(FILES[name], [NPC_COLUMNS.indexOf(direction), 0]), `${name} ${direction}`,
      );
    }
  }
  for (const name of ['tree', 'bush']) {
    for (const idle of [0, 1]) {
      assert.deepEqual(
        colours(texelsOf(SPRITES[name], 0, { idle })), cellColours(FILES[name], [idle, 0]), name,
      );
    }
  }
  assert.ok(colours(heroTexels('S')).includes('0,0,0'), 'black stays black');
});

test('the first step to the SW mirrors the one to the SE', () => {
  const mirrored = heroTexels('SE', { walk: 0 }).map((texel) => ({ ...texel, x: 13 - texel.x }))
    .sort((a, b) => a.y - b.y || a.x - b.x);
  assert.deepEqual(heroTexels('SW', { walk: 0 }), mirrored);
});

test('every character faces the way each picture says', () => {
  for (const [name, colour] of Object.entries({ hero: '0,131,12', ...NPC_EYES })) {
    const middle = SPRITES[name].width / 2;
    const eyes = Object.fromEntries(COMPASS_VIEWS.map((direction) => [
      direction,
      texelsFacing(name, direction).filter((texel) => texel.colour === colour).map(({ x }) => x),
    ]));
    const mean = (columns) => columns.reduce((sum, x) => sum + x + 0.5, 0) / columns.length;

    for (const direction of ['N', 'NE', 'NW']) {
      assert.deepEqual(eyes[direction], [], `${name} ${direction}`);
    }
    assert.ok(eyes.S.some((x) => x < middle) && eyes.S.some((x) => x >= middle), `${name} S`);
    assert.equal(mean(eyes.S), middle, `${name} S`);
    for (const direction of ['E', 'SE']) {
      assert.ok(mean(eyes[direction]) > middle, `${name} ${direction}`);
    }
    for (const direction of ['W', 'SW']) {
      assert.ok(mean(eyes[direction]) < middle, `${name} ${direction}`);
    }
  }
});

test('feet are on the ground', () => {
  const lowest = (texels) => Math.max(...texels.map(({ y }) => y));
  for (const direction of COMPASS_VIEWS) {
    for (const pose of POSES) {
      // Feet nearer the viewer are drawn a texel lower.
      assert.ok(lowest(heroTexels(direction, pose)) >= 22, `${direction} ${key(pose)}`);
    }
  }
  for (const name of NPCS) {
    for (const direction of COMPASS_VIEWS) {
      assert.ok(lowest(texelsFacing(name, direction)) >= 19, `${name} ${direction}`);
    }
  }
  for (const name of ['tree', 'bush']) {
    for (const idle of [0, 1]) {
      assert.equal(lowest(texelsOf(SPRITES[name], 0, { idle })), SPRITES[name].height - 1, name);
    }
  }
});

test('the frames of an animation all differ', () => {
  const distinct = (pictures) => new Set(pictures.map(key)).size;
  for (const direction of COMPASS_VIEWS) {
    const show = (pose) => heroTexels(direction, pose);
    assert.equal(distinct([STANDING, ...WALKS].map(show)), 5, `walk ${direction}`);
    assert.equal(distinct(IDLES.map(show)), 4, `idle ${direction}`);
  }
  for (const name of ['tree', 'bush']) {
    assert.equal(distinct([0, 1].map((idle) => texelsOf(SPRITES[name], 0, { idle }))), 2, name);
  }
});

test('the NPCs are four different people', () => {
  const pictures = NPCS.flatMap((name) => (
    COMPASS_VIEWS.map((direction) => key(texelsFacing(name, direction)))
  ));
  assert.equal(new Set(pictures).size, 32);
});

test('sprites have the sizes and radii that the world is built around', () => {
  const sizes = Object.entries(SPRITES).map(([name, { width, height, radius }]) => (
    [name, width, height, radius]
  ));
  // A hero over 24 pixels tall wouldn't fit under a gate. Its hair and feet reach a
  // pixel past its radius, because a radius of 7 would fill a one-tile alley.
  assert.deepEqual(sizes, [
    ['bush', 16, 11, 6], ['hero', 14, 24, 6], ['npc1', 12, 21, 6], ['npc2', 12, 21, 6],
    ['npc3', 12, 21, 6], ['npc4', 12, 21, 6], ['tree', 24, 34, 3],
  ]);
});
