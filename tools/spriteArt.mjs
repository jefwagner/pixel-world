// The demo's sprites, cut out of the pictures in art/. Zelda Wagner drew them;
// ASSETS.md has the license.
//
// Each file is a grid of cells of 64 x 64 texels, with a small picture near the
// middle of each. To change a sprite, change its file and run make-tiles.mjs.
//
// Run the tests with: node --test tests/spriteArt.test.mjs

import { readFileSync } from 'node:fs';

import { COMPASS_VIEWS } from '../www/tiles.mjs';
import { decodePng } from './png.mjs';

const CELL_SIZE = 64;

/**
 * Where a sprite's pictures are in its file. facing and frame are as in SpriteArt.
 *
 * @typedef {Object} SpriteSource
 * @property {string} file  in art/
 * @property {{x: number, y: number, width: number, height: number}} crop  the part
 *   of each cell to keep, with the feet at its bottom middle
 * @property {number} radius
 * @property {boolean} turns
 * @property {boolean} [walks]
 * @property {(facing: number, frame: number | null)
 *   => {column: number, row: number, down?: number}} cellAt  which cell to use, and
 *   how many texels too low the picture in it was drawn
 */

// The column of the hero's standing pictures for each direction, and the row of its
// first frame. There are four standing frames, each below the last; only the first is
// used so far. The walk has the same layout, four columns further right.
const HERO_CELLS = {
  S: [0, 0], E: [1, 0], N: [2, 0], W: [3, 0],
  SE: [0, 4], NE: [1, 4], NW: [2, 4], SW: [3, 4],
};

function heroCellAt(facing, frame) {
  const direction = COMPASS_VIEWS[facing / 45];
  const [column, row] = HERO_CELLS[direction];
  if (frame === null) return { column, row };
  // One picture was drawn a texel lower than its mirror image, the same step to the SE.
  const down = direction === 'SW' && frame === 0 ? 1 : 0;
  return { column: column + 4, row: row + frame, down };
}

// The columns of an NPC's file, which has one row and no walk.
const NPC_COLUMNS = ['S', 'SE', 'E', 'NE', 'N', 'NW', 'W', 'SW'];

/** @returns {SpriteSource} */
const npcSource = (file) => ({
  file,
  crop: { x: 26, y: 22, width: 12, height: 21 },
  radius: 6,
  turns: true,
  cellAt: (facing) => ({ column: NPC_COLUMNS.indexOf(COMPASS_VIEWS[facing / 45]), row: 0 }),
});

const firstCell = () => ({ column: 0, row: 0 });

/** @type {Record<string, SpriteSource>} */
export const SPRITE_SOURCES = {
  bush: {
    file: 'bush.png',
    crop: { x: 24, y: 27, width: 16, height: 11 },
    radius: 6,
    turns: false,
    cellAt: firstCell,
  },
  // At 25 texels tall it would no longer fit under a gate. Its hair and feet reach a
  // texel past its radius: with a radius of 7 it would fill a one-tile alley.
  hero: {
    file: 'main_character.png',
    crop: { x: 25, y: 19, width: 14, height: 24 },
    radius: 6,
    turns: true,
    walks: true,
    cellAt: heroCellAt,
  },
  npc1: npcSource('NPC1.png'),
  npc2: npcSource('NPC2.png'),
  npc3: npcSource('NPC3.png'),
  npc4: npcSource('NPC4.png'),
  tree: {
    file: 'tree.png',
    crop: { x: 20, y: 15, width: 24, height: 34 },
    radius: 3,
    turns: false,
    cellAt: firstCell,
  },
};

/**
 * Cut one sprite out of its file.
 *
 * @param {SpriteSource} source
 * @param {import('./tileset.mjs').Image} image
 * @returns {import('./tileset.mjs').SpriteArt}
 */
export function cutSprite({ file, crop, radius, turns, walks, cellAt }, image) {
  // The renderer draws a texel or discards it; it never blends.
  for (let i = 0; i < image.width * image.height; i++) {
    const alpha = image.data[i * 4 + 3];
    if (alpha !== 0 && alpha !== 255) {
      throw new Error(`${file}: texel ${i % image.width},${Math.floor(i / image.width)} is partly transparent`);
    }
  }

  const colourAt = (x, y, facing, frame) => {
    const { column, row, down = 0 } = cellAt(facing, frame);
    const left = column * CELL_SIZE + crop.x + x;
    const top = row * CELL_SIZE + crop.y + down + y;
    const [r, g, b, a] = image.data.subarray((top * image.width + left) * 4);
    return a === 0 ? null : [r, g, b];
  };
  return { width: crop.width, height: crop.height, radius, turns, walks, colourAt };
}

const readArt = (file) => decodePng(readFileSync(new URL(`../art/${file}`, import.meta.url)));

/** Every sprite, by name. @type {Record<string, import('./tileset.mjs').SpriteArt>} */
export const SPRITES = Object.fromEntries(
  Object.entries(SPRITE_SOURCES).map(([name, source]) => [
    name, cutSprite(source, readArt(source.file)),
  ]),
);
