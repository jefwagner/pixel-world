// Tests for the sprites cut out of art/. Run with: node --test tests/spriteArt.test.mjs

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { COMPASS_VIEWS } from '../www/tiles.mjs';
import { decodePng } from '../tools/png.mjs';
import { SPRITES, SPRITE_SOURCES, cutSprite } from '../tools/spriteArt.mjs';

const CELL = 64;
const FRAMES = [null, 0, 1, 2, 3]; // standing, then the walk

// Where Zelda drew each direction of the hero: the column of its standing
// pictures, and the row of its first frame. The walk is 4 columns further right.
const HERO_CELLS = {
  S: [0, 0], E: [1, 0], N: [2, 0], W: [3, 0],
  SE: [0, 4], NE: [1, 4], NW: [2, 4], SW: [3, 4],
};
const heroCell = (direction, frame) => {
  const [column, row] = HERO_CELLS[direction];
  return frame === null ? [column, row] : [column + 4, row + frame];
};

const artFile = (name) => decodePng(readFileSync(new URL(`../art/${name}.png`, import.meta.url)));
const FILES = { bush: artFile('bush'), hero: artFile('main_character'), tree: artFile('tree') };

// Every filled texel of a sprite's picture, as { x, y, colour }.
function texelsOf({ width, height, colourAt }, facing = 0, frame = null) {
  const texels = [];
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const colour = colourAt(x, y, facing, frame);
      if (colour) texels.push({ x, y, colour: colour.join() });
    }
  }
  return texels;
}
const heroTexels = (direction, frame = null) => (
  texelsOf(SPRITES.hero, COMPASS_VIEWS.indexOf(direction) * 45, frame)
);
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
    for (const frame of FRAMES) {
      const [column, row] = heroCell(direction, frame);
      const down = direction === 'SW' && frame === 0 ? 1 : 0; // drawn a pixel too low
      const label = `${direction} ${frame}`;
      assert.deepEqual(hero.colourAt(0, 0, i * 45, frame), [row * 8 + column, 25, 19 + down], label);
      assert.deepEqual(hero.colourAt(13, 23, i * 45, frame), [row * 8 + column, 38, 42 + down], label);
    }
  });
  assert.deepEqual(cut('tree').colourAt(0, 0, 0, null), [0, 20, 15]);
  assert.deepEqual(cut('bush').colourAt(0, 0, 0, null), [0, 24, 27]);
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
    for (const frame of FRAMES) {
      assert.deepEqual(
        colours(heroTexels(direction, frame)),
        cellColours(FILES.hero, heroCell(direction, frame)), `${direction} ${frame}`,
      );
    }
  }
  for (const name of ['tree', 'bush']) {
    assert.deepEqual(colours(texelsOf(SPRITES[name])), cellColours(FILES[name], [0, 0]), name);
  }
  assert.ok(colours(heroTexels('S')).includes('0,0,0'), 'black stays black');
});

test('the first step to the SW mirrors the one to the SE', () => {
  const mirrored = heroTexels('SE', 0).map((texel) => ({ ...texel, x: 13 - texel.x }))
    .sort((a, b) => a.y - b.y || a.x - b.x);
  assert.deepEqual(heroTexels('SW', 0), mirrored);
});

test('the hero faces the way each picture says', () => {
  const eyes = Object.fromEntries(COMPASS_VIEWS.map((direction) => [
    direction, heroTexels(direction).filter(({ colour }) => colour === '0,131,12').map(({ x }) => x),
  ]));
  const middle = (columns) => columns.reduce((sum, x) => sum + x + 0.5, 0) / columns.length;

  for (const direction of ['N', 'NE', 'NW']) assert.deepEqual(eyes[direction], [], direction);
  assert.ok(eyes.S.some((x) => x < 7) && eyes.S.some((x) => x >= 7), 'S has an eye on each side');
  assert.equal(middle(eyes.S), 7);
  for (const direction of ['E', 'SE']) assert.ok(middle(eyes[direction]) > 7, direction);
  for (const direction of ['W', 'SW']) assert.ok(middle(eyes[direction]) < 7, direction);
});

test('feet are on the ground', () => {
  const lowest = (texels) => Math.max(...texels.map(({ y }) => y));
  for (const direction of COMPASS_VIEWS) {
    for (const frame of FRAMES) {
      // Feet nearer the viewer are drawn a texel lower.
      assert.ok(lowest(heroTexels(direction, frame)) >= 22, `${direction} ${frame}`);
    }
  }
  for (const name of ['tree', 'bush']) {
    assert.equal(lowest(texelsOf(SPRITES[name])), SPRITES[name].height - 1, name);
  }
});

test('the walk frames and the standing picture all differ', () => {
  for (const direction of COMPASS_VIEWS) {
    assert.equal(new Set(FRAMES.map((frame) => key(heroTexels(direction, frame)))).size, 5, direction);
  }
});

test('sprites have the sizes and radii that the world is built around', () => {
  const sizes = Object.entries(SPRITES).map(([name, { width, height, radius }]) => (
    [name, width, height, radius]
  ));
  // A hero over 24 pixels tall wouldn't fit under a gate. Its hair and feet reach a
  // pixel past its radius, because a radius of 7 would fill a one-tile alley.
  assert.deepEqual(sizes, [['bush', 16, 11, 6], ['hero', 14, 24, 6], ['tree', 24, 34, 3]]);
});
