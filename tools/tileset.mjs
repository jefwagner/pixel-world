// Generates the demo's tiles, walls and roofs, and lays out every sheet.
//
// Every tile or wall is a colour function on its own square. Each texel of a
// cell is mapped back to a point on that square, so all eight views show the
// same surface and no source image is involved. No file access here: make-tiles.mjs
// writes the files. The sprites come from spriteArt.mjs, texel by texel. The output
// format is in notes/tile-sheet-format.md.
//
// Run the tests with: node --test tests/tileset.test.mjs

import { crc32, deflateSync } from 'node:zlib';

import {
  COMPASS_VIEWS, ROOF_CELLS, WALK_FRAMES, cellTransform, orientedCellTransform,
} from '../www/tiles.mjs';
import { roofCellTransform } from '../www/roofs.mjs';
import { wallCellTransform } from '../www/walls.mjs';

// Column order in each sheet.
const SHEET_VIEWS = {
  cardinal: ['N', 'E', 'S', 'W'],
  diagonal: ['NE', 'SE', 'SW', 'NW'],
};
const WALL_CELLS = ['front', 'left', 'right'];

/**
 * Colour at a point on the surface's own square: s runs right and t runs down,
 * both in (0, 1). A tile is seen from above in the N view, a wall from outside,
 * and a roof from its low side. Never return pure black: it is the background, so
 * a black texel would look like a gap.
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

const SLATE = {
  gap: [38, 44, 54],
  dark: [68, 78, 91],
  mid: [98, 108, 121],
  light: [128, 138, 150],
};

// Four staggered courses of three shingles, with a dark line below each course
// and between shingles. A few shingles are lighter.
function slate(s, t) {
  const course = Math.floor(t * 4);
  const along = (s * 3 + (course % 2) / 2) % 3; // in shingles
  const shingle = Math.floor(along);
  if (t * 4 - course > 0.72 || along - shingle < 0.2) return SLATE.gap;
  return { 0: SLATE.light, 3: SLATE.mid }[(shingle * 7 + course * 5) % 6] ?? SLATE.dark;
}

/** @type {Record<string, Pattern>} */
export const ROOF_PATTERNS = { slate };

/**
 * Which picture of a sprite: a frame of its idle, where 0 is standing, or of its walk.
 *
 * @typedef {{idle: number} | {walk: number}} Pose
 */

/**
 * colourAt gives the colour of one texel, or null where the sprite is transparent.
 * facing is in degrees as seen in view N: 0 is N, showing the back, and 90 is E,
 * facing right. It is ignored when turns is false. Unlike a surface, a sprite may be
 * pure black.
 *
 * @typedef {Object} SpriteArt
 * @property {number} width
 * @property {number} height
 * @property {number} radius  of the circle on the ground that blocks others, in
 *   pixels; 0 blocks nothing
 * @property {boolean} turns  whether it has eight pictures or one
 * @property {{frames: number, frameMs: number}} [idle]  how many frames it has,
 *   with the standing one, and how long each shows
 * @property {boolean} [walks]  whether it also has walk frames
 * @property {(x: number, y: number, facing: number, pose: Pose) => number[] | null} colourAt
 */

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
 * The sheets and the version 6 manifest, one row per tile, wall, roof or sprite in
 * name order.
 *
 * @param {string} name  file stem, e.g. 'basic'
 * @param {Record<string, Pattern>} patterns
 * @param {Record<string, Pattern>} wallPatterns
 * @param {Record<string, SpriteArt>} [sprites]  no sheet is made if empty
 * @param {Record<string, Pattern>} [roofPatterns]  the same
 * @returns {{manifest: object,
 *            sheets: {cardinal: Image, diagonal: Image, walls: Image, roofs?: Image,
 *                     sprites?: Image}}}
 */
export function buildTileset(name, patterns, wallPatterns, sprites = {}, roofPatterns = {}) {
  const tileNames = Object.keys(patterns).sort();
  const manifest = {
    version: 6,
    spritesheets: [],
    tiles: Object.fromEntries(tileNames.map((tileName) => [tileName, {}])),
    walls: {},
    roofs: {},
    sprites: {},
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

  addRoofs(roofPatterns, manifest, addSheet);
  addSprites(sprites, manifest, addSheet);

  return { manifest, sheets };
}

// Add the roof sheet: one row per roof, with its five cells. Texels beside the
// slope take the nearest colour on it, so a sample that falls just outside during
// a turn isn't empty.
function addRoofs(roofPatterns, manifest, addSheet) {
  const names = Object.keys(roofPatterns).sort();
  if (names.length === 0) return;

  const transforms = ROOF_CELLS.map((cell) => roofCellTransform(cell));
  const rowHeight = Math.max(...transforms.map(({ height }) => height));
  const image = addSheet(
    'roofs',
    transforms.reduce((total, { width }) => total + width, 0),
    rowHeight * names.length,
  );
  const inside = (v) => Math.max(0.001, Math.min(0.999, v));
  names.forEach((name, row) => {
    manifest.roofs[name] = {};
    let left = 0;
    ROOF_CELLS.forEach((cell, i) => {
      const { width, height } = transforms[i];
      const rect = { sheet: 'roofs', x: left, y: row * rowHeight, width, height };
      manifest.roofs[name][cell] = rect;
      drawTexels(image, rect, (x, y) => {
        const [s, t] = invert(transforms[i], x, y);
        return roofPatterns[name](inside(s), inside(t));
      });
      left += width;
    });
  });
}

// Add the sprite sheet: one row per sprite, with its pictures from left to right.
// Below the standing pictures is a row for each further idle frame, and then one for
// each walk frame.
function addSprites(sprites, manifest, addSheet) {
  const names = Object.keys(sprites).sort();
  if (names.length === 0) return;

  const picturesOf = ({ turns }) => (turns ? COMPASS_VIEWS : ['any']);
  const rowsOf = ({ idle, walks }) => (idle?.frames ?? 1) + (walks ? WALK_FRAMES : 0);
  const image = addSheet(
    'sprites',
    Math.max(...names.map((name) => sprites[name].width * picturesOf(sprites[name]).length)),
    names.reduce((total, name) => (
      total + sprites[name].height * rowsOf(sprites[name])
    ), 0),
  );
  let top = 0;
  for (const name of names) {
    const { width, height, radius, idle, walks, colourAt } = sprites[name];
    const pictures = picturesOf(sprites[name]);
    // Draw the next row, and return its rectangles by picture name.
    const drawRow = (pose) => {
      const rects = pictures.map((picture, column) => {
        const rect = { sheet: 'sprites', x: column * width, y: top, width, height };
        drawTexels(image, rect, (x, y) => colourAt(x, y, column * 45, pose));
        return [picture, rect];
      });
      top += height;
      return Object.fromEntries(rects);
    };

    // Draw some rows, and return a list of rectangles by picture name.
    const drawRows = (poses) => {
      const rows = poses.map(drawRow);
      return Object.fromEntries(
        pictures.map((picture) => [picture, rows.map((row) => row[picture])]),
      );
    };

    const sprite = { radius, pictures: drawRow({ idle: 0 }) };
    if (idle) {
      const poses = Array.from({ length: idle.frames - 1 }, (_, i) => ({ idle: i + 1 }));
      sprite.idle = { frameMs: idle.frameMs, frames: drawRows(poses) };
    }
    if (walks) {
      sprite.walk = drawRows(Array.from({ length: WALK_FRAMES }, (_, walk) => ({ walk })));
    }
    manifest.sprites[name] = sprite;
  }
}

// Colour each texel of a cell by the point on the surface under its centre.
function drawCell(image, rect, pattern, pointAt) {
  drawTexels(image, rect, (x, y) => {
    const point = pointAt(x, y);
    return point && pattern(point.s, point.t);
  });
}

// Fill a cell, leaving texels without a colour transparent.
function drawTexels(image, rect, colourAt) {
  for (let y = 0; y < rect.height; y++) {
    for (let x = 0; x < rect.width; x++) {
      const colour = colourAt(x, y);
      if (!colour) continue;
      const at = ((rect.y + y) * image.width + rect.x + x) * 4;
      image.data.set([...colour, 255], at);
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
