// Generates the demo's tiles and walls: patterns, view cells and PNG encoding.
//
// Every tile or wall is a colour function on its own square. Each texel of a
// cell is mapped back to a point on that square, so all eight views show the
// same surface and no source image is involved. No file access here: make-tiles.mjs
// writes the files. The output format is in notes/tile-sheet-format.md.
//
// Run the tests with: node --test tests/tileset.test.mjs

import { crc32, deflateSync } from 'node:zlib';

import { cellTransform, orientedCellTransform } from '../www/tiles.mjs';
import { wallCellTransform } from '../www/walls.mjs';

// Column order in each sheet.
const SHEET_VIEWS = {
  cardinal: ['N', 'E', 'S', 'W'],
  diagonal: ['NE', 'SE', 'SW', 'NW'],
};
const WALL_CELLS = ['front', 'left', 'right'];

/**
 * Colour at a point on the surface's own square: s runs right and t runs down,
 * both in (0, 1). A tile is seen from above in the N view, and a wall from
 * outside. Never return pure
 * black: it is the background, so a black texel would look like a gap.
 *
 * @typedef {(s: number, t: number) => [number, number, number]} Pattern
 */

/**
 * @typedef {Object} Image
 * @property {number} width
 * @property {number} height
 * @property {Uint8Array} data  RGBA; alpha is 0 or 255
 */

// A pattern drawn as rows of characters on a grid. Tiles use 7x7, where each
// square is 2x1 texels in cardinal views. Walls use 14 columns and one row per
// texel. No texel centre in any view falls on a grid line.
function gridPattern(rows, colours) {
  return (s, t) => {
    const row = rows[Math.floor(t * rows.length)];
    return colours[row[Math.floor(s * row.length)]];
  };
}

// A differently coloured bar at the middle of each edge. A wrong rotation
// moves the colours; a mirror reverses their order.
//
// `edge` is the bars' depth along t, as a fraction. It must be a whole number
// of rows, or the bars get ragged edges in slanted wall cells.
function orientationPattern(edge) {
  const side = 2 / 7;
  return (s, t) => {
    const alongS = s > side && s < 1 - side;
    const alongT = t > edge && t < 1 - edge;
    if (alongS && t < edge) return [220, 50, 47];       // top: red
    if (alongT && s > 1 - side) return [70, 180, 80];   // right: green
    if (alongS && t > 1 - edge) return [60, 110, 230];  // bottom: blue
    if (alongT && s < side) return [240, 205, 60];      // left: yellow
    return [200, 200, 205];
  };
}

/** @type {Record<string, Pattern>} */
export const PATTERNS = {
  dirt: gridPattern([
    '.......',
    '.o...-.',
    '....-..',
    '..-....',
    '.....o.',
    '-......',
    '...o...',
  ], { '.': [146, 106, 70], '-': [128, 91, 60], o: [168, 126, 86] }),

  grass: gridPattern([
    '..-....',
    '....o..',
    '.-.....',
    '.....-.',
    'o......',
    '...-...',
    '.....o.',
  ], { '.': [88, 150, 72], '-': [70, 128, 62], o: [116, 176, 88] }),

  orientation: orientationPattern(2 / 7),

  stone: gridPattern([
    'oooo-oo',
    '....-..',
    '....-..',
    '-------',
    'o-ooooo',
    '.-.....',
    '-------',
  ], { '.': [142, 144, 152], '-': [102, 104, 114], o: [164, 166, 174] }),

  water: gridPattern([
    '.......',
    '.oo....',
    'o..o...',
    '.......',
    '....oo.',
    '...o..o',
    '.......',
  ], { '.': [62, 118, 186], o: [104, 160, 214] }),
};

/** @type {Record<string, Pattern>} */
export const WALL_PATTERNS = {
  // Four courses, so the staggered bond continues when levels are stacked. The
  // mortar columns are ones that the 10-pixel-wide diagonal cells also sample.
  brick: gridPattern([
    '-ooooo.-ooooo.',
    '-......-......',
    '--------------',
    'ooo.-ooooo.-oo',
    '....-......-..',
    '--------------',
    '-ooooo.-ooooo.',
    '-......-......',
    '--------------',
    'ooo.-ooooo.-oo',
    '....-......-..',
    '--------------',
  ], { '.': [158, 78, 62], o: [180, 96, 76], '-': [112, 60, 54] }),

  orientation: orientationPattern(3 / 12),
};

/**
 * Square point under a cell texel's centre, or null outside the tile.
 *
 * Inverts the renderer's own UV-to-cell transform. The quad's UV square is
 * mirrored as seen from above, so u is flipped to give s.
 *
 * @param {string} viewName
 * @param {number} x  texel column in the cell
 * @param {number} y  texel row in the cell
 * @returns {{s: number, t: number} | null}
 */
export function squarePoint(viewName, x, y) {
  const kind = SHEET_VIEWS.cardinal.includes(viewName) ? 'cardinal' : 'diagonal';
  const [u, v] = invert(orientedCellTransform(kind, viewName), x, y);
  if (u <= 0 || u >= 1 || v <= 0 || v >= 1) return null;
  return { s: 1 - u, t: v };
}

/**
 * Point on the wall under a cell texel's centre, or null outside the wall.
 *
 * @param {'front'|'left'|'right'} cell
 * @param {number} x  texel column in the cell
 * @param {number} y  texel row in the cell
 * @returns {{s: number, t: number} | null}
 */
export function wallPoint(cell, x, y) {
  const [s, t] = invert(wallCellTransform(cell), x, y);
  if (s <= 0 || s >= 1 || t <= 0 || t >= 1) return null;
  return { s, t };
}

// UV under a texel's centre.
function invert(m, x, y) {
  const dx = x + 0.5 - m.offsetX;
  const dy = y + 0.5 - m.offsetY;
  const det = m.m00 * m.m11 - m.m01 * m.m10;
  return [(m.m11 * dx - m.m01 * dy) / det, (m.m00 * dy - m.m10 * dx) / det];
}

/**
 * The sheets and the version 2 manifest, one row per tile or wall in name
 * order.
 *
 * @param {string} name  file stem, e.g. 'basic'
 * @param {Record<string, Pattern>} patterns
 * @param {Record<string, Pattern>} wallPatterns
 * @returns {{manifest: object,
 *            sheets: {cardinal: Image, diagonal: Image, walls: Image}}}
 */
export function buildTileset(name, patterns, wallPatterns) {
  const tileNames = Object.keys(patterns).sort();
  const manifest = {
    version: 2,
    spritesheets: [],
    tiles: Object.fromEntries(tileNames.map((tileName) => [tileName, {}])),
    walls: {},
  };
  const sheets = {};
  const addSheet = (sheet, width, height) => {
    manifest.spritesheets.push({
      name: sheet, file: `${name}.${sheet}.png`, width, height,
    });
    sheets[sheet] = { width, height, data: new Uint8Array(width * height * 4) };
    return sheets[sheet];
  };

  for (const [sheet, viewNames] of Object.entries(SHEET_VIEWS)) {
    const { width, height } = cellTransform(sheet);
    const image = addSheet(sheet, width * viewNames.length, height * tileNames.length);

    tileNames.forEach((tileName, row) => {
      viewNames.forEach((viewName, column) => {
        const rect = { sheet, x: column * width, y: row * height, width, height };
        manifest.tiles[tileName][viewName] = rect;
        drawCell(image, rect, patterns[tileName], (x, y) => squarePoint(viewName, x, y));
      });
    });
  }

  const wallNames = Object.keys(wallPatterns).sort();
  const sizes = WALL_CELLS.map((cell) => wallCellTransform(cell));
  const rowHeight = Math.max(...sizes.map(({ height }) => height));
  const image = addSheet(
    'walls',
    sizes.reduce((total, { width }) => total + width, 0),
    rowHeight * wallNames.length,
  );
  wallNames.forEach((wallName, row) => {
    manifest.walls[wallName] = {};
    let left = 0;
    WALL_CELLS.forEach((cell, i) => {
      const { width, height } = sizes[i];
      const rect = { sheet: 'walls', x: left, y: row * rowHeight, width, height };
      manifest.walls[wallName][cell] = rect;
      drawCell(image, rect, wallPatterns[wallName], (x, y) => wallPoint(cell, x, y));
      left += width;
    });
  });

  return { manifest, sheets };
}

// Colour each texel of a cell by the point on the surface under its centre.
function drawCell(image, rect, pattern, pointAt) {
  for (let y = 0; y < rect.height; y++) {
    for (let x = 0; x < rect.width; x++) {
      const point = pointAt(x, y);
      if (!point) continue;
      const at = ((rect.y + y) * image.width + rect.x + x) * 4;
      image.data.set([...pattern(point.s, point.t), 255], at);
    }
  }
}

/**
 * Encode an 8-bit RGBA PNG.
 *
 * @param {Image} image
 * @returns {Buffer}
 */
export function encodePng({ width, height, data }) {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 6, 0, 0, 0], 8); // 8-bit RGBA, no interlace

  // Each row is preceded by its filter type; 0 means unfiltered.
  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    raw.set(data.subarray(y * stride, (y + 1) * stride), y * (stride + 1) + 1);
  }

  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk('IHDR', header),
    pngChunk('IDAT', deflateSync(raw, { level: 9 })),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

function pngChunk(type, data) {
  const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const checksum = Buffer.alloc(4);
  checksum.writeUInt32BE(crc32(body));
  return Buffer.concat([length, body, checksum]);
}
