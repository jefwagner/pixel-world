// Pure helpers for floor tiles: layouts, instance data, and placing whole
// cells in a frame. Roofs are floor tiles at a higher level.
//
// Deliberately free of WebGPU and DOM calls so Node can import this module.
//
// Run the tests with: node --test tests/floor.test.mjs

import { BUFFER_WIDTH, BUFFER_HEIGHT, createCamera } from './projection.mjs';
import { normaliseRect, viewCell } from './tiles.mjs';
import { LEVEL_HEIGHT } from './walls.mjs';

// Floats per instance: x, height, z, tile number.
export const INSTANCE_FLOATS = 4;

// Any fixed value works; changing it changes the recorded baselines.
const RANDOM_SEED = 1;

/**
 * A tile number is an index into tileNames. Tile (x, z) is at
 * z * width + x. A World from world.mjs is also a Layout.
 *
 * @typedef {{name: string, width: number, depth: number, tiles: number[]}} Layout
 */

/**
 * @typedef {Object} Image
 * @property {number} width
 * @property {number} height
 * @property {Uint8Array|Uint8ClampedArray} data  RGBA
 */

// Seeded generator (mulberry32), since Math.random() can't be seeded.
// Returns a function giving numbers in [0, 1).
function seededRandom(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
  };
}

/**
 * One layout filled with each tile, in the given order, then a pseudo-random
 * mix that is the same every time.
 *
 * @param {string[]} tileNames
 * @param {number} width  tiles along x
 * @param {number} depth  tiles along z
 * @returns {Layout[]}
 */
export function floorLayouts(tileNames, width, depth) {
  const length = width * depth;
  const random = seededRandom(RANDOM_SEED);
  return [
    ...tileNames.map((name, number) => ({
      name, width, depth, tiles: new Array(length).fill(number),
    })),
    {
      name: 'random',
      width,
      depth,
      tiles: Array.from({ length }, () => Math.floor(random() * tileNames.length)),
    },
  ];
}

/**
 * Per-instance vertex data. It doesn't depend on the view.
 *
 * @param {{x: number, z: number, level: number, tile: number}[]} floors
 * @returns {Float32Array} INSTANCE_FLOATS values per tile
 */
export function floorInstances(floors) {
  return new Float32Array(floors.flatMap(({ x, z, level, tile }) => [
    x, level * LEVEL_HEIGHT, z, tile,
  ]));
}

/**
 * Normalised atlas rectangle of every tile for one view, by tile number.
 *
 * @param {object} manifest
 * @param {string[]} tileNames
 * @param {number} azimuth
 * @returns {Float32Array} [u0, v0, u1, v1] per tile
 */
export function tileRects(manifest, tileNames, azimuth) {
  const rects = new Float32Array(tileNames.length * 4);
  tileNames.forEach((name, number) => {
    const { sheet, rect } = viewCell(manifest, name, azimuth);
    rects.set(normaliseRect(rect, sheet.width, sheet.height), number * 4);
  });
  return rects;
}

/**
 * Where a tile's cell starts in the scene buffer, in pixels, y down. Not
 * rounded: the values are whole when the camera is snapped.
 *
 * @param {import('./projection.mjs').CameraView} cameraView
 * @param {{width: number, height: number}} rect  the tile's cell for the view
 * @param {number} x  tile position in the floor
 * @param {number} z
 * @param {number} [level]  wall levels above the ground, for roofs
 * @returns {{x: number, y: number}}
 */
export function cellOrigin(cameraView, rect, x, z, level = 0) {
  // Project the tile's centre, then step back half a cell.
  const camera = createCamera(cameraView);
  const centreX = x + 0.5;
  const y = level * LEVEL_HEIGHT;
  const centreZ = z + 0.5;
  const clipX = camera[0] * centreX + camera[4] * y + camera[8] * centreZ + camera[12];
  const clipY = camera[1] * centreX + camera[5] * y + camera[9] * centreZ + camera[13];
  return {
    x: (clipX + 1) / 2 * BUFFER_WIDTH - rect.width / 2,
    y: (1 - clipY) / 2 * BUFFER_HEIGHT - rect.height / 2,
  };
}

/**
 * Copy a cell's opaque texels into a frame, skipping pixels outside it.
 *
 * @param {Image} sheet
 * @param {{x: number, y: number, width: number, height: number}} rect
 * @param {Image} frame
 * @param {number} left  whole pixels
 * @param {number} top
 */
export function copyCell(sheet, rect, frame, left, top) {
  for (let y = 0; y < rect.height; y++) {
    for (let x = 0; x < rect.width; x++) {
      const frameX = left + x;
      const frameY = top + y;
      if (frameX < 0 || frameY < 0 || frameX >= frame.width || frameY >= frame.height) continue;

      const from = ((rect.y + y) * sheet.width + rect.x + x) * 4;
      if (sheet.data[from + 3] === 0) continue;
      frame.data.set(
        sheet.data.subarray(from, from + 4), (frameY * frame.width + frameX) * 4,
      );
    }
  }
}
