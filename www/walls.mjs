// Pure geometry and cell transforms for vertical walls.
//
// Deliberately free of WebGPU and DOM calls so Node can import this module.
// A wall is one side of a unit block. Its UVs are (s, t) as seen from outside:
// s runs left to right and t runs down, so nothing is mirrored and no per-view
// reorientation is needed, unlike floor tiles.
//
// Run the tests with: node --test tests/walls.test.mjs

import {
  BUFFER_WIDTH, BUFFER_HEIGHT, PIX_WU, createCamera,
} from './projection.mjs';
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
 * Horizontal direction from the scene towards the viewer, as [x, z]. Each part
 * is -1, 0 or 1.
 *
 * @param {number} azimuth
 * @returns {number[]}
 */
export function towardsViewer(azimuth) {
  const radians = azimuth * Math.PI / 180;
  return [-Math.round(Math.cos(radians)), -Math.round(Math.sin(radians))];
}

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

  const towards = towardsViewer(azimuth);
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

/**
 * Where a wall's cell starts in the scene buffer, in pixels, y down. Not
 * rounded: the values are whole when the camera is snapped.
 *
 * @param {import('./projection.mjs').CameraView} cameraView
 * @param {{x: number, z: number, level: number, face: string}} wall
 * @param {'front'|'left'|'right'} cell
 * @returns {{x: number, y: number}}
 */
export function wallOrigin(cameraView, { x, z, level, face }, cell) {
  const camera = createCamera(cameraView);
  const { origin } = WALL_FACES[face];
  const cornerX = x + origin[0];
  const cornerY = (level + 1) * LEVEL_HEIGHT;
  const cornerZ = z + origin[1];
  const clipX = camera[0] * cornerX + camera[4] * cornerY + camera[8] * cornerZ + camera[12];
  const clipY = camera[1] * cornerX + camera[5] * cornerY + camera[9] * cornerZ + camera[13];

  // The corner is at (s, t) = (0, 0), which the transform puts at its offset.
  const { offsetX, offsetY } = wallCellTransform(cell);
  return {
    x: (clipX + 1) / 2 * BUFFER_WIDTH - offsetX,
    y: (1 - clipY) / 2 * BUFFER_HEIGHT - offsetY,
  };
}
