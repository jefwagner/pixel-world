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

import { BUFFER_WIDTH, BUFFER_HEIGHT, createCamera } from './projection.mjs';
import { normaliseRect, sheetFor } from './tiles.mjs';
import {
  LEVEL_HEIGHT, WALL_FACES, WALL_INSTANCE_FLOATS, towardsViewer, wallCellTransform,
} from './walls.mjs';

// Floats per cell in roofCells(), as in wallCells().
const CELL_FLOATS = 12;

// A cell index is roof number * 4 + the uphill direction's place in this list.
const UPHILL_NAMES = Object.keys(WALL_FACES);

const OPPOSITE = Object.freeze({ '+x': '-x', '-x': '+x', '+z': '-z', '-z': '+z' });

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

// Where a texel's centre is on its surface.
function surfacePoint(transform, column, row) {
  const { m00, m01, m10, m11, offsetX, offsetY } = transform;
  const x = column + 0.5 - offsetX;
  const y = row + 0.5 - offsetY;
  const determinant = m00 * m11 - m01 * m10;
  return [(m11 * x - m01 * y) / determinant, (m00 * y - m10 * x) / determinant];
}

const isInSquare = ([s, t]) => s > 0 && s < 1 && t > 0 && t < 1;

/**
 * Whether a texel of a roof cell lies on the slope, or beside it in a filled
 * corner.
 *
 * @param {'up'|'left'|'right'|'upLeft'|'upRight'} cell
 * @param {number} column
 * @param {number} row
 * @returns {boolean}
 */
export function isOnSlope(cell, column, row) {
  return isInSquare(surfacePoint(roofCellTransform(cell), column, row));
}

/**
 * Whether a texel of a wall cell belongs to a gable: it lies below the line from
 * the top of the tall side to the bottom of the other. No texel centre falls on
 * that line.
 *
 * @param {'front'|'left'|'right'} cell  as wallCell() gives
 * @param {'left'|'right'} tall
 * @param {number} column
 * @param {number} row
 * @returns {boolean}
 */
export function isOnGable(cell, tall, column, row) {
  const [s, t] = surfacePoint(wallCellTransform(cell), column, row);
  return isInSquare([s, t]) && t > (tall === 'left' ? s : 1 - s);
}

// The left end of a slope's ridge, seen from the low side, and the direction
// along the ridge from there as [x, z].
function ridgeOf({ x, z, level, uphill }) {
  const { origin, right } = WALL_FACES[OPPOSITE[uphill]];
  const { normal } = WALL_FACES[uphill];
  return {
    corner: [x + origin[0] + normal[0], (level + 1) * LEVEL_HEIGHT, z + origin[1] + normal[1]],
    right,
  };
}

/**
 * Where a slope's cell starts in the scene buffer, in pixels, y down. Not
 * rounded: the values are whole when the camera is snapped.
 *
 * @param {import('./projection.mjs').CameraView} cameraView
 * @param {{x: number, z: number, level: number, uphill: string}} slope
 * @param {'up'|'left'|'right'|'upLeft'|'upRight'} cell
 * @returns {{x: number, y: number}}
 */
export function roofOrigin(cameraView, slope, cell) {
  const camera = createCamera(cameraView);
  const [x, y, z] = ridgeOf(slope).corner;
  const clipX = camera[0] * x + camera[4] * y + camera[8] * z + camera[12];
  const clipY = camera[1] * x + camera[5] * y + camera[9] * z + camera[13];
  const { offsetX, offsetY } = roofCellTransform(cell);
  return {
    x: (clipX + 1) / 2 * BUFFER_WIDTH - offsetX,
    y: (1 - clipY) / 2 * BUFFER_HEIGHT - offsetY,
  };
}

/**
 * Per-instance vertex data, in the layout of wallInstances(): the left end of the
 * ridge, the direction along it, and the cell index. The slope leans out from the
 * ridge to the side a wall there would face, one tile across one level.
 *
 * @param {import('./scene.mjs').Slope[]} slopes
 * @param {string[]} roofNames
 * @returns {Float32Array} WALL_INSTANCE_FLOATS values per slope
 */
export function roofInstances(slopes, roofNames) {
  const instances = new Float32Array(slopes.length * WALL_INSTANCE_FLOATS);
  slopes.forEach((slope, i) => {
    const number = roofNames.indexOf(slope.roof);
    if (number < 0) throw new Error(`unknown roof: ${slope.roof}`);
    const { corner, right } = ridgeOf(slope);
    const index = number * UPHILL_NAMES.length + UPHILL_NAMES.indexOf(slope.uphill);
    instances.set([...corner, ...right, index], i * WALL_INSTANCE_FLOATS);
  });
  return instances;
}

/**
 * What the shader needs to sample every slope in one view, by cell index, in the
 * layout of wallCells(). The entries of slopes that can't be seen are zero.
 *
 * @param {object} manifest
 * @param {string[]} roofNames
 * @param {number} azimuth
 * @param {number} [otherAzimuth]  the other view in a turn, for the slopes that
 *   can't be seen from the first
 * @returns {Float32Array}
 */
export function roofCells(manifest, roofNames, azimuth, otherAzimuth = azimuth) {
  const cells = new Float32Array(roofNames.length * UPHILL_NAMES.length * CELL_FLOATS);
  roofNames.forEach((name, number) => {
    UPHILL_NAMES.forEach((uphill, i) => {
      const cell = roofCell(uphill, azimuth) ?? roofCell(uphill, otherAzimuth);
      if (cell === null) return;
      const m = roofCellTransform(cell);
      const rect = manifest.roofs[name][cell];
      const sheet = sheetFor(manifest, rect.sheet);
      cells.set([
        m.m00, m.m01, m.m10, m.m11,
        m.offsetX, m.offsetY, m.width, m.height,
        ...normaliseRect(rect, sheet.width, sheet.height),
      ], (number * UPHILL_NAMES.length + i) * CELL_FLOATS);
    });
  });
  return cells;
}

/**
 * Move a point in a roof cell to the middle of the nearest texel in the cell.
 * Only needed during a turn, when a sample can fall just outside. Roof cells have
 * no empty texels, so staying in the rectangle is enough. fs_roof in shader.wgsl
 * repeats this.
 *
 * @param {'up'|'left'|'right'|'upLeft'|'upRight'} cell
 * @param {number} x  in texels from the cell's left edge
 * @param {number} y  in texels from its top edge
 * @returns {{x: number, y: number}}
 */
export function nearestRoofTexel(cell, x, y) {
  const { width, height } = roofCellTransform(cell);
  const inside = (value, size) => Math.max(0, Math.min(size - 1, Math.floor(value))) + 0.5;
  return { x: inside(x, width), y: inside(y, height) };
}
