// Pure helpers for the demo's floor: layouts, instance data, and the frame
// the scene pass should produce.
//
// Deliberately free of WebGPU and DOM calls so Node can import this module.
// composeFloor() is the reference that the GPU's output is compared with, so
// it places whole cells and never uses the UV transform the shader relies on.
//
// Run the tests with: node --test tests/floor.test.mjs

import { BUFFER_WIDTH, BUFFER_HEIGHT, createCamera } from './projection.mjs';
import { normaliseRect, viewCell } from './tiles.mjs';
import { LEVEL_HEIGHT } from './walls.mjs';

// Tiles along each side of the square floor.
export const FLOOR_SIZE = 8;

// Floats per instance: x, z, tile number.
export const INSTANCE_FLOATS = 3;

// Any fixed value works; changing it changes the recorded baselines.
const RANDOM_SEED = 1;

/**
 * A tile number is an index into tileNames. Tile (x, z) is at
 * z * FLOOR_SIZE + x.
 *
 * @typedef {{name: string, tiles: number[]}} Layout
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
 * @returns {Layout[]}
 */
export function floorLayouts(tileNames) {
  const length = FLOOR_SIZE * FLOOR_SIZE;
  const random = seededRandom(RANDOM_SEED);
  return [
    ...tileNames.map((name, number) => ({ name, tiles: new Array(length).fill(number) })),
    {
      name: 'random',
      tiles: Array.from({ length }, () => Math.floor(random() * tileNames.length)),
    },
  ];
}

/**
 * Per-instance vertex data. It doesn't depend on the view.
 *
 * @param {Layout} layout
 * @returns {Float32Array} INSTANCE_FLOATS values per tile
 */
export function floorInstances(layout) {
  return new Float32Array(layout.tiles.flatMap((tile, i) => [
    i % FLOOR_SIZE, Math.floor(i / FLOOR_SIZE), tile,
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
  return originInFrame(createCamera(cameraView), rect, x, z, level);
}

// Project the tile's centre, then step back half a cell.
function originInFrame(camera, rect, x, z, level) {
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
 * The frame the scene pass should draw: whole cells copied onto opaque black.
 * Origins are rounded to the nearest pixel, and pixels outside the buffer are
 * skipped.
 *
 * @param {Object} scene
 * @param {object} scene.manifest
 * @param {{cardinal: Image, diagonal: Image}} scene.sheets
 * @param {string[]} scene.tileNames
 * @param {Layout} scene.layout
 * @param {import('./projection.mjs').CameraView} scene.cameraView
 * @returns {Image}
 */
export function composeFloor({ manifest, sheets, tileNames, layout, cameraView }) {
  const frame = {
    width: BUFFER_WIDTH,
    height: BUFFER_HEIGHT,
    data: new Uint8Array(BUFFER_WIDTH * BUFFER_HEIGHT * 4),
  };
  for (let i = 3; i < frame.data.length; i += 4) frame.data[i] = 255;

  const camera = createCamera(cameraView);
  const cells = tileNames.map((name) => viewCell(manifest, name, cameraView.azimuth));

  layout.tiles.forEach((tile, i) => {
    const { sheet, rect } = cells[tile];
    const origin = originInFrame(
      camera, rect, i % FLOOR_SIZE, Math.floor(i / FLOOR_SIZE), 0,
    );
    copyCell(sheets[sheet.name], rect, frame, Math.round(origin.x), Math.round(origin.y));
  });
  return frame;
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
