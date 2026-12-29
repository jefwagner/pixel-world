// Pure geometry and cell transforms for vertical walls.
//
// Deliberately free of WebGPU and DOM calls so Node can import this module.
// A wall is one side of a unit block. Its UVs are (s, t) as seen from outside:
// s runs left to right and t runs down, so nothing is mirrored and no per-view
// reorientation is needed, unlike floor tiles.
//
// Run the tests with: node --test tests/walls.test.mjs

import { PIX_WU } from './projection.mjs';
import { viewNameForAzimuth } from './tiles.mjs';

// Height of one wall level in pixels. A building's storey is two levels.
export const WALL_HEIGHT = 12;

// The same height in world units. The diagonal views' stretch is chosen so
// that vertical lengths project exactly as they do in cardinal views, where
// the elevation is 30 degrees.
export const LEVEL_HEIGHT = WALL_HEIGHT / (PIX_WU * Math.cos(30 * Math.PI / 180));

/**
 * One side of a unit block, named by the way it faces. All values are [x, z].
 *
 * @typedef {Object} WallFace
 * @property {number[]} normal  the direction the wall faces
 * @property {number[]} origin  top-left corner as seen from outside
 * @property {number[]} right   left to right along the wall, from outside
 */

/** @type {Record<string, WallFace>} */
export const WALL_FACES = Object.freeze({
  '+x': { normal: [1, 0], origin: [1, 1], right: [0, -1] },
  '-x': { normal: [-1, 0], origin: [0, 0], right: [0, 1] },
  '+z': { normal: [0, 1], origin: [0, 1], right: [1, 0] },
  '-z': { normal: [0, -1], origin: [1, 0], right: [-1, 0] },
});

// Half the short diagonal of a floor diamond: how far a wall's edge rises or
// falls across its 10 pixels in a diagonal view.
const SLANT = 5;

/**
 * Which cell a wall uses in a view. In diagonal views, 'left' and 'right' are
 * the walls on either side of a block's near corner.
 *
 * @param {string} face  a key of WALL_FACES
 * @param {number} azimuth
 * @returns {'front'|'left'|'right'|null} null if it faces away or is edge-on
 */
export function wallCell(face, azimuth) {
  const wall = WALL_FACES[face];
  if (!wall) throw new Error(`unknown wall face: ${face}`);

  // From the block towards the viewer: -1, 0 or 1 along x and z.
  const radians = azimuth * Math.PI / 180;
  const towards = [-Math.round(Math.cos(radians)), -Math.round(Math.sin(radians))];
  const dot = (v) => v[0] * towards[0] + v[1] * towards[1];

  if (dot(wall.normal) <= 0) return null;
  if (viewNameForAzimuth(azimuth).length === 1) return 'front';
  // The nearer end is lower on screen, so a left wall runs towards the viewer.
  return dot(wall.right) > 0 ? 'left' : 'right';
}

/**
 * Affine wall-UV to cell-texel transform.
 *
 * Diagonal cells are parallelograms: x depends only on s, and each column is
 * shifted down along the slant. The half pixel puts texel centres where the
 * diagonal snap (half-pixel y) puts pixel centres, as for floor diamonds.
 *
 * @param {'front'|'left'|'right'} cell
 * @returns {import('./tiles.mjs').CellTransform}
 */
export function wallCellTransform(cell) {
  if (cell === 'front') {
    return {
      m00: PIX_WU, m01: 0, m10: 0, m11: WALL_HEIGHT,
      offsetX: 0, offsetY: 0, width: PIX_WU, height: WALL_HEIGHT,
    };
  }
  if (cell === 'left' || cell === 'right') {
    const isLeft = cell === 'left';
    return {
      m00: 10, m01: 0, m10: isLeft ? SLANT : -SLANT, m11: WALL_HEIGHT,
      offsetX: 0, offsetY: isLeft ? -0.5 : SLANT - 0.5,
      width: 10, height: WALL_HEIGHT + SLANT - 1,
    };
  }
  throw new Error(`unknown wall cell: ${cell}`);
}
