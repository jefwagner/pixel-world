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
import { normaliseRect, sheetFor, viewNameForAzimuth } from './tiles.mjs';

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

// Floats per instance: corner x, y, z, right x, z, cell index.
export const WALL_INSTANCE_FLOATS = 6;

// Floats per cell in wallCells(): the transform, size and atlas rectangle.
const CELL_FLOATS = 12;

// A cell index is wall number * 4 + the face's place in this list.
const FACE_NAMES = Object.keys(WALL_FACES);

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

/**
 * Per-instance vertex data. It doesn't depend on the view: walls that face away
 * are left to back-face culling.
 *
 * @param {{x: number, z: number, level: number, face: string, wall: string}[]} walls
 * @param {string[]} wallNames
 * @returns {Float32Array} WALL_INSTANCE_FLOATS values per wall
 */
export function wallInstances(walls, wallNames) {
  return new Float32Array(walls.flatMap(({ x, z, level, face, wall }) => {
    const number = wallNames.indexOf(wall);
    if (number < 0) throw new Error(`unknown wall: ${wall}`);
    const { origin, right } = WALL_FACES[face];
    return [
      x + origin[0], (level + 1) * LEVEL_HEIGHT, z + origin[1],
      right[0], right[1],
      number * FACE_NAMES.length + FACE_NAMES.indexOf(face),
    ];
  }));
}

/**
 * What the shader needs to sample every wall in one view, by cell index:
 * [m00,m01,m10,m11, offsetX,offsetY,width,height, u0,v0,u1,v1]. The entries of
 * faces that can't be seen are zero.
 *
 * @param {object} manifest
 * @param {string[]} wallNames
 * @param {number} azimuth
 * @param {number} [otherAzimuth]  the other view in a turn, for the walls that
 *   can't be seen from the first
 * @returns {Float32Array}
 */
export function wallCells(manifest, wallNames, azimuth, otherAzimuth = azimuth) {
  const cells = new Float32Array(wallNames.length * FACE_NAMES.length * CELL_FLOATS);
  wallNames.forEach((name, number) => {
    FACE_NAMES.forEach((face, i) => {
      const cell = wallCell(face, azimuth) ?? wallCell(face, otherAzimuth);
      if (cell === null) return;
      const m = wallCellTransform(cell);
      const rect = manifest.walls[name][cell];
      const sheet = sheetFor(manifest, rect.sheet);
      cells.set([
        m.m00, m.m01, m.m10, m.m11,
        m.offsetX, m.offsetY, m.width, m.height,
        ...normaliseRect(rect, sheet.width, sheet.height),
      ], (number * FACE_NAMES.length + i) * CELL_FLOATS);
    });
  });
  return cells;
}

/**
 * Move a point in a wall cell to the middle of the nearest filled texel: to the
 * nearest column, then along it. Only needed during a turn, as for
 * nearestFloorTexel(). fs_wall in shader.wgsl repeats this.
 *
 * @param {'front'|'left'|'right'} cell
 * @param {number} x  in texels from the cell's left edge
 * @param {number} y  in texels from its top edge
 * @returns {{x: number, y: number}}
 */
export function nearestWallTexel(cell, x, y) {
  const { width } = wallCellTransform(cell);
  const column = Math.max(0, Math.min(width - 1, Math.floor(x)));
  // The slanted cells step down a row every two columns.
  const tops = { front: 0, left: Math.floor(column / 2), right: Math.floor((9 - column) / 2) };
  const top = tops[cell];
  const row = Math.max(top, Math.min(top + WALL_HEIGHT - 1, Math.floor(y)));
  return { x: column + 0.5, y: row + 0.5 };
}
