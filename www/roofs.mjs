// Pure geometry and cell transforms for sloped roofs.
//
// A slope is the top of one tile that rises 12 px, one wall level, from its low
// edge to its ridge: 45 degrees. At this pitch every slope tile covers the same
// pixels in a view, so each texel is one pixel. Most other pitches don't repeat
// from tile to tile. A slope that faces away from the camera can't be seen.
//
// Its UVs are (s, t) as seen from the low side: s runs left to right along the
// ridge, and t runs down from it.
//
// Deliberately free of WebGPU and DOM calls so Node can import this module.
//
// Run the tests with: node --test tests/roofs.test.mjs

import { WALL_FACES, towardsViewer } from './walls.mjs';

// Which way a slope rises on screen, as [up, right], to its cell.
const CELL_BY_RISE = Object.freeze({
  '1,0': 'up', '1,1': 'upRight', '0,1': 'right', '0,-1': 'left', '1,-1': 'upLeft',
});

/**
 * Which cell shows a slope in a view, or null if it faces away. Cells are named
 * after the direction the slope rises on screen.
 *
 * @param {'+x'|'-x'|'+z'|'-z'} uphill  the direction the slope rises in the world
 * @param {number} azimuth
 * @returns {'up'|'left'|'right'|'upLeft'|'upRight'|null}
 */
export function roofCell(uphill, azimuth) {
  if (!WALL_FACES[uphill]) throw new Error(`unknown slope direction: ${uphill}`);
  const [x, z] = WALL_FACES[uphill].normal;
  const [towardsX, towardsZ] = towardsViewer(azimuth);
  const up = -(x * towardsX + z * towardsZ);
  const right = x * towardsZ - z * towardsX;
  return CELL_BY_RISE[`${up},${right}`] ?? null;
}

/**
 * Affine (s, t) to cell-texel transform. Neighbouring tiles are whole pixels
 * apart, so the same transform holds wherever the slope is.
 *
 * @param {'up'|'left'|'right'|'upLeft'|'upRight'} cell
 * @returns {import('./tiles.mjs').CellTransform}
 */
export function roofCellTransform(cell) {
  const transform = {
    up: { m00: 14, m01: 0, m10: 0, m11: 19, offsetX: 0, offsetY: 0 },
    left: { m00: 0, m01: 14, m10: -7, m11: 12, offsetX: 0, offsetY: 7 },
    right: { m00: 0, m01: -14, m10: 7, m11: 12, offsetX: 14, offsetY: 0 },
    upLeft: { m00: 10, m01: 10, m10: -5, m11: 17, offsetX: 0, offsetY: 4.5 },
    upRight: { m00: 10, m01: -10, m10: 5, m11: 17, offsetX: 10, offsetY: -0.5 },
  }[cell];
  if (!transform) throw new Error(`unknown roof cell: ${cell}`);
  const isDiagonal = cell === 'upLeft' || cell === 'upRight';
  return { ...transform, width: isDiagonal ? 20 : 14, height: isDiagonal ? 21 : 19 };
}
