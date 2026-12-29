// Generates the demo's floor tiles: patterns, view cells and PNG encoding.
//
// Every tile is a colour function on its own square. Each texel of a view cell
// is mapped back to a point on that square, so all eight views show the same
// tile and no source image is involved. No file access here: make-tiles.mjs
// writes the files. The output format is in notes/tile-sheet-format.md.
//
// Run the tests with: node --test tests/tileset.test.mjs

import { crc32, deflateSync } from 'node:zlib';

import { cellTransform, orientedCellTransform } from '../www/tiles.mjs';

// Column order in each sheet.
const SHEET_VIEWS = {
  cardinal: ['N', 'E', 'S', 'W'],
  diagonal: ['NE', 'SE', 'SW', 'NW'],
};

/**
 * Colour at a point on the tile's own square, as seen from above in the N
 * view: s runs right and t runs down, both in (0, 1). Never return pure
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

// A pattern drawn as rows of characters on a square grid. On a 7x7 grid each
// square is 2x1 texels in cardinal views, and no texel centre in any view
// falls on a grid line.
function gridPattern(rows, colours) {
  const size = rows.length;
  return (s, t) => colours[rows[Math.floor(t * size)][Math.floor(s * size)]];
}

// A differently coloured bar at the middle of each edge. A wrong rotation
// moves the colours; a mirror reverses their order.
function orientationPattern(s, t) {
  const depth = 2 / 7;
  const alongS = s > 2 / 7 && s < 5 / 7;
  const alongT = t > 2 / 7 && t < 5 / 7;
  if (alongS && t < depth) return [220, 50, 47];       // top: red
  if (alongT && s > 1 - depth) return [70, 180, 80];   // right: green
  if (alongS && t > 1 - depth) return [60, 110, 230];  // bottom: blue
  if (alongT && s < depth) return [240, 205, 60];      // left: yellow
  return [200, 200, 205];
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

  orientation: orientationPattern,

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
  const m = orientedCellTransform(kind, viewName);
  const dx = x + 0.5 - m.offsetX;
  const dy = y + 0.5 - m.offsetY;
  const det = m.m00 * m.m11 - m.m01 * m.m10;
  const u = (m.m11 * dx - m.m01 * dy) / det;
  const v = (m.m00 * dy - m.m10 * dx) / det;

  if (u <= 0 || u >= 1 || v <= 0 || v >= 1) return null;
  return { s: 1 - u, t: v };
}

/**
 * Both sheets and the version 1 manifest, one row per tile in name order.
 *
 * @param {string} name  file stem, e.g. 'basic'
 * @param {Record<string, Pattern>} patterns
 * @returns {{manifest: object, sheets: {cardinal: Image, diagonal: Image}}}
 */
export function buildTileset(name, patterns) {
  const tileNames = Object.keys(patterns).sort();
  const manifest = {
    version: 1,
    spritesheets: [],
    tiles: Object.fromEntries(tileNames.map((tileName) => [tileName, {}])),
  };
  const sheets = {};

  for (const [sheet, viewNames] of Object.entries(SHEET_VIEWS)) {
    const { width, height } = cellTransform(sheet);
    const image = {
      width: width * viewNames.length,
      height: height * tileNames.length,
    };
    image.data = new Uint8Array(image.width * image.height * 4);

    tileNames.forEach((tileName, row) => {
      viewNames.forEach((viewName, column) => {
        const rect = { sheet, x: column * width, y: row * height, width, height };
        manifest.tiles[tileName][viewName] = rect;
        drawCell(image, rect, viewName, patterns[tileName]);
      });
    });

    manifest.spritesheets.push({
      name: sheet,
      file: `${name}.${sheet}.png`,
      width: image.width,
      height: image.height,
    });
    sheets[sheet] = image;
  }

  return { manifest, sheets };
}

function drawCell(image, rect, viewName, pattern) {
  for (let y = 0; y < rect.height; y++) {
    for (let x = 0; x < rect.width; x++) {
      const point = squarePoint(viewName, x, y);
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
