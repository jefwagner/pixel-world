// Generates the demo's tiles, walls and sprites: patterns, cells and PNG encoding.
//
// Every tile or wall is a colour function on its own square. Each texel of a
// cell is mapped back to a point on that square, so all eight views show the
// same surface and no source image is involved. No file access here: make-tiles.mjs
// writes the files. Sprites are drawn texel by texel. The output format is in notes/tile-sheet-format.md.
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
 * Colour of one texel, or null where the sprite is transparent. facing is in
 * degrees as seen in view N: 0 is N, showing the back, and 90 is E, facing
 * right. It is ignored when turns is false. frame is a walk frame, or null when
 * standing. Never return pure black.
 *
 * @typedef {Object} SpriteArt
 * @property {number} width
 * @property {number} height
 * @property {number} radius  of the circle on the ground that blocks others, in
 *   pixels; 0 blocks nothing
 * @property {boolean} turns  whether it has eight pictures or one
 * @property {boolean} [walks]  whether it also has walk frames
 * @property {(x: number, y: number, facing: number, frame: number | null)
 *   => number[] | null} colourAt
 */

const HERO = {
  hair: [104, 66, 38],
  skin: [236, 190, 150],
  eye: [34, 32, 44],
  tunic: [72, 96, 176],
  belt: [222, 184, 84],
  left: [214, 58, 50],
  right: [64, 170, 84],
  legs: [92, 78, 70],
  boots: [58, 46, 42],
  // The leg on the far side, when walking past sideways.
  farLegs: [66, 56, 54],
  farBoots: [44, 36, 36],
};

// Which foot is forward in each walk frame: 1 for the left, -1 for the right.
const STRIDES = [1, 0, -1, 0];

// Where a point on an upright round body appears: `out` is how far right of the
// middle (-1 to 1), and `near` is how far towards the viewer. The viewer looks
// north, so a point at 180 degrees is nearest.
function onBody(degrees) {
  const radians = degrees * Math.PI / 180;
  return { out: Math.sin(radians), near: -Math.cos(radians) };
}

// A character 14 texels wide and 21 tall. The left arm is red and the right arm
// green, so a mirrored or wrongly turned picture is easy to see.
//
// In a stride the body drops by a texel, the legs part, and each arm swings
// against its own leg. The legs are together in the other frames, as when standing.
function heroColour(x, y, facing, frame) {
  const stride = frame === null ? 0 : STRIDES[frame];
  if (stride === 0) return heroBody(x, y, facing, 0);
  return y < 17 ? heroBody(x, y - 1, facing, stride) : strideLegs(x, y, facing, stride);
}

const heroSides = (facing) => [
  { colour: HERO.right, side: -1, ...onBody(facing + 90) },
  { colour: HERO.left, side: 1, ...onBody(facing - 90) },
];

// The legs in a stride, below the lowered body: rows 17 to 20.
function strideLegs(x, y, facing, stride) {
  const across = x + 0.5 - 7;
  const front = onBody(facing);
  const legs = heroSides(facing).map(({ side, out, near }) => {
    const forward = side * stride; // 1 or -1
    // The foot farther from the viewer is higher up the screen.
    const lift = forward * front.near < -0.01 ? Math.round(2 * Math.abs(front.near)) : 0;
    const down = (y - 16) / (4 - lift); // 1 at the foot
    const middle = 2 * out + 3 * forward * front.out * down;
    return { near, lift, hit: y <= 20 - lift && Math.abs(across - middle) < 1.4 };
  }).filter(({ hit }) => hit).sort((a, b) => b.near - a.near);
  if (legs.length === 0) return null;
  const [{ near, lift }] = legs;
  const isBoot = y >= 19 - lift;
  if (near < -0.9) return isBoot ? HERO.farBoots : HERO.farLegs;
  return isBoot ? HERO.boots : HERO.legs;
}

// The hero standing, or its head, body and arms in a stride.
function heroBody(x, y, facing, stride) {
  if (y < 0) return null;
  const across = x + 0.5 - 7; // from the middle, in texels
  const sides = heroSides(facing);

  if (y < 9) {
    const down = (y + 0.5 - 4.5) / 4.5;
    if ((across / 4) ** 2 + down ** 2 > 1) return null;
    for (const turn of [-30, 30]) {
      const { out, near } = onBody(facing + turn);
      const column = Math.floor(7 + 3.6 * out);
      if (near > 0.2 && x === column && (y === 4 || y === 5)) return HERO.eye;
    }
    // The face covers 80 degrees to each side of where the hero looks.
    const direction = 180 - Math.asin(across / 4) * 180 / Math.PI;
    const turned = Math.abs(((direction - facing + 540) % 360) - 180);
    return y >= 3 && turned < 80 ? HERO.skin : HERO.hair;
  }

  if (y < 16) {
    const forwardOnScreen = onBody(facing);
    const arm = sides.map(({ colour, side, out, near }) => {
      const forward = -side * stride; // against its own leg
      const swing = 3 * forward * forwardOnScreen.out * (y - 9) / 6;
      const middle = Math.max(-5, Math.min(5, 5 * out + swing));
      const lift = forward * forwardOnScreen.near < -0.5 ? 1 : 0; // the hand farther away
      return { colour, near, hit: Math.abs(across - middle) < 1 && y > 9 && y < 16 - lift };
    });
    const front = arm.find(({ hit, near }) => hit && near > 0.01);
    if (front) return front.colour;
    const halfWidth = 3 + Math.abs(Math.cos(facing * Math.PI / 180));
    if (Math.abs(across) < halfWidth) return y === 14 ? HERO.belt : HERO.tunic;
    return arm.find(({ hit }) => hit)?.colour ?? null;
  }

  const isLeg = sides.some(({ out }) => Math.abs(across - 2 * out) < 1.4);
  if (!isLeg) return null;
  return y >= 19 ? HERO.boots : HERO.legs;
}

// Light from the left, with a few scattered darker and lighter leaves.
function leafColour(x, y, across) {
  const speck = (x * 7 + y * 5 + x * y) % 11;
  if (speck === 0) return [128, 184, 92];
  if (speck === 4) return [38, 88, 56];
  return across < 0 ? [66, 134, 72] : [50, 110, 64];
}

// A conifer 24 texels wide and 34 tall, in three tiers.
function treeColour(x, y) {
  const across = x + 0.5 - 12;
  const tiers = [[0, 12, 7], [7, 20, 10], [15, 29, 12]]; // top, bottom, half width
  const covering = tiers.filter(([top, bottom, half]) => (
    y >= top && y < bottom && Math.abs(across) < 1 + (half - 1) * (y + 1 - top) / (bottom - top)
  ));
  if (covering.length > 0) {
    const [, bottom] = covering[0];
    return y === bottom - 1 ? [34, 78, 52] : leafColour(x, y, across);
  }
  if (y >= 29 && Math.abs(across) < 2) return across < 0 ? [126, 86, 54] : [98, 66, 44];
  return null;
}

// A bush 16 texels wide and 11 tall, with berries.
function bushColour(x, y) {
  const across = x + 0.5 - 8;
  if ((across / 8) ** 2 + ((y + 0.5 - 6) / 6) ** 2 > 1) return null;
  if ((x * 3 + y * 5) % 17 === 0) return [206, 66, 84];
  return y === 10 ? [34, 78, 52] : leafColour(x, y, across);
}

/** @type {Record<string, SpriteArt>} */
export const SPRITES = {
  bush: { width: 16, height: 11, radius: 6, turns: false, colourAt: bushColour },
  hero: { width: 14, height: 21, radius: 6, turns: true, walks: true, colourAt: heroColour },
  tree: { width: 24, height: 34, radius: 3, turns: false, colourAt: treeColour },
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
 * The sheets and the version 5 manifest, one row per tile, wall, roof or sprite in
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
    version: 5,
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
// A sprite that walks has another row for each walk frame.
function addSprites(sprites, manifest, addSheet) {
  const names = Object.keys(sprites).sort();
  if (names.length === 0) return;

  const picturesOf = ({ turns }) => (turns ? COMPASS_VIEWS : ['any']);
  const image = addSheet(
    'sprites',
    Math.max(...names.map((name) => sprites[name].width * picturesOf(sprites[name]).length)),
    names.reduce((total, name) => (
      total + sprites[name].height * (sprites[name].walks ? 1 + WALK_FRAMES : 1)
    ), 0),
  );
  let top = 0;
  for (const name of names) {
    const { width, height, radius, walks, colourAt } = sprites[name];
    const pictures = picturesOf(sprites[name]);
    // Draw the next row, and return its rectangles by picture name.
    const drawRow = (frame) => {
      const rects = pictures.map((picture, column) => {
        const rect = { sheet: 'sprites', x: column * width, y: top, width, height };
        drawTexels(image, rect, (x, y) => colourAt(x, y, column * 45, frame));
        return [picture, rect];
      });
      top += height;
      return Object.fromEntries(rects);
    };

    const sprite = { radius, pictures: drawRow(null) };
    if (walks) {
      const frames = Array.from({ length: WALK_FRAMES }, (_, frame) => drawRow(frame));
      sprite.walk = Object.fromEntries(
        pictures.map((picture) => [picture, frames.map((row) => row[picture])]),
      );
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
