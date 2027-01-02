// Pure helpers for the authored tile spritesheets.
//
// Deliberately free of WebGPU and DOM calls so Node can import this module and
// unit-test it (`node --test`). The runtime loader in demo.js fetches the
// manifest and images; this module only validates, selects cells, and computes
// the UV-to-texel transforms.
//
// Run the tests with: node --test tests/tiles.test.mjs

export const COMPASS_VIEWS = Object.freeze([
  'N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW',
]);

// Pictures in one walk cycle: a step with each foot.
export const WALK_FRAMES = 4;

// The cells of a wall; wallCell() in walls.mjs picks one for a view.
const WALL_CELLS = Object.freeze(['front', 'left', 'right']);
export const ROOF_CELLS = Object.freeze(['up', 'left', 'right', 'upLeft', 'upRight']);

const DEGREES_PER_VIEW = 45;
const FULL_TURN = 360;

/**
 * @typedef {Object} Sheet
 * @property {string} name
 * @property {string} file
 * @property {number} width
 * @property {number} height
 */

/**
 * @typedef {Object} CellRect
 * @property {string} sheet
 * @property {number} x
 * @property {number} y
 * @property {number} width
 * @property {number} height
 */

/**
 * @typedef {Object} CellTransform
 * @property {number} m00
 * @property {number} m01
 * @property {number} m10
 * @property {number} m11
 * @property {number} offsetX
 * @property {number} offsetY
 * @property {number} width
 * @property {number} height
 */

const isPositiveInteger = (value) => Number.isInteger(value) && value > 0;
const isNonNegativeInteger = (value) => Number.isInteger(value) && value >= 0;

// The camera's square UVs rotate with the view, while the authored cells are
// pre-rotated. This table is the inverse orientation needed before the
// square-to-diamond transform; it keeps the rendered cell pixel-identical to
// the authored cell rather than rotating it at sample time.
const UV_ORIENTATIONS = Object.freeze({
  N:  Object.freeze({ m00: -1, m01: 0, m10: 0, m11: 1, offsetX: 1, offsetY: 0 }),
  E:  Object.freeze({ m00: 0, m01: 1, m10: 1, m11: 0, offsetX: 0, offsetY: 0 }),
  S:  Object.freeze({ m00: 1, m01: 0, m10: 0, m11: -1, offsetX: 0, offsetY: 1 }),
  W:  Object.freeze({ m00: 0, m01: -1, m10: -1, m11: 0, offsetX: 1, offsetY: 1 }),
  NE: Object.freeze({ m00: 0, m01: 1, m10: -1, m11: 0, offsetX: 0, offsetY: 1 }),
  SE: Object.freeze({ m00: 1, m01: 0, m10: 0, m11: 1, offsetX: 0, offsetY: 0 }),
  SW: Object.freeze({ m00: 0, m01: -1, m10: 1, m11: 0, offsetX: 1, offsetY: 0 }),
  NW: Object.freeze({ m00: -1, m01: 0, m10: 0, m11: -1, offsetX: 1, offsetY: 1 }),
});

/**
 * @typedef {Object} UvOrientation
 * @property {number} m00
 * @property {number} m01
 * @property {number} m10
 * @property {number} m11
 * @property {number} offsetX
 * @property {number} offsetY
 */

/**
 * Square-UV orientation for a compass view.
 *
 * @param {'N'|'NE'|'E'|'SE'|'S'|'SW'|'W'|'NW'} viewName
 * @returns {UvOrientation}
 */
export function viewUvOrientation(viewName) {
  const orientation = UV_ORIENTATIONS[viewName];
  if (!orientation) {
    throw new Error(`unknown view: ${viewName}`);
  }
  return orientation;
}

/**
 * Compass name for an azimuth, normalised modulo 360.
 *
 * @param {number} azimuth  degrees; must be a multiple of 45
 * @returns {'N'|'NE'|'E'|'SE'|'S'|'SW'|'W'|'NW'}
 */
export function viewNameForAzimuth(azimuth) {
  if (typeof azimuth !== 'number' || !Number.isFinite(azimuth)) {
    throw new Error(`azimuth must be a finite number: ${azimuth}`);
  }

  const normalized = ((azimuth % FULL_TURN) + FULL_TURN) % FULL_TURN;
  const index = normalized / DEGREES_PER_VIEW;
  const rounded = Math.round(index);

  if (Math.abs(index - rounded) > 1e-9) {
    throw new Error(`azimuth ${azimuth} is not a multiple of ${DEGREES_PER_VIEW}`);
  }

  return COMPASS_VIEWS[rounded % COMPASS_VIEWS.length];
}

/**
 * Validate the manifest shape and every referenced cell.
 *
 * @param {object} manifest
 * @returns {object} the same manifest
 */
export function validateManifest(manifest) {
  if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) {
    throw new Error('manifest must be an object');
  }

  if (manifest.version !== 6) {
    throw new Error(`unsupported manifest version: ${manifest.version}`);
  }

  if (!Array.isArray(manifest.spritesheets) || manifest.spritesheets.length === 0) {
    throw new Error('manifest.spritesheets must be a non-empty array');
  }

  const sheets = new Map();
  for (const sheet of manifest.spritesheets) {
    if (!sheet || typeof sheet !== 'object') {
      throw new Error('manifest spritesheet must be an object');
    }
    if (typeof sheet.name !== 'string' || sheet.name.length === 0) {
      throw new Error('spritesheet name must be a non-empty string');
    }
    if (sheets.has(sheet.name)) {
      throw new Error(`duplicate spritesheet name: ${sheet.name}`);
    }
    if (typeof sheet.file !== 'string' || sheet.file.length === 0) {
      throw new Error(`spritesheet ${sheet.name} has no file`);
    }
    if (!isPositiveInteger(sheet.width) || !isPositiveInteger(sheet.height)) {
      throw new Error(`spritesheet ${sheet.name} has invalid dimensions`);
    }
    sheets.set(sheet.name, sheet);
  }

  if (
    !manifest.tiles ||
    typeof manifest.tiles !== 'object' ||
    Array.isArray(manifest.tiles) ||
    Object.keys(manifest.tiles).length === 0
  ) {
    throw new Error('manifest.tiles must be a non-empty object');
  }

  for (const [tileName, tile] of Object.entries(manifest.tiles)) {
    if (!tile || typeof tile !== 'object' || Array.isArray(tile)) {
      throw new Error(`tile ${tileName} must be an object`);
    }

    for (const viewName of COMPASS_VIEWS) {
      if (!tile[viewName]) {
        throw new Error(`tile ${tileName} is missing view ${viewName}`);
      }
      validateCell(tile[viewName], `tile ${tileName}/${viewName}`, sheets);
    }
  }

  // May be empty, for a floor-only set.
  if (!manifest.walls || typeof manifest.walls !== 'object' || Array.isArray(manifest.walls)) {
    throw new Error('manifest.walls must be an object');
  }
  for (const [wallName, wall] of Object.entries(manifest.walls)) {
    for (const cell of WALL_CELLS) {
      if (!wall?.[cell]) {
        throw new Error(`wall ${wallName} is missing ${cell}`);
      }
      validateCell(wall[cell], `wall ${wallName}/${cell}`, sheets);
    }
  }

  // May be empty too.
  if (!isObject(manifest.roofs)) throw new Error('manifest.roofs must be an object');
  for (const [roofName, roof] of Object.entries(manifest.roofs)) {
    for (const cell of ROOF_CELLS) {
      if (!roof?.[cell]) throw new Error(`roof ${roofName} is missing ${cell}`);
      validateCell(roof[cell], `roof ${roofName}/${cell}`, sheets);
    }
  }

  // And so may this.
  if (!isObject(manifest.sprites)) throw new Error('manifest.sprites must be an object');
  for (const [spriteName, sprite] of Object.entries(manifest.sprites)) {
    validateSprite(sprite, `sprite ${spriteName}`, sheets);
  }

  return manifest;
}

// Check a sprite's collision radius and its pictures. It has one picture, 'any',
// or one for each direction. They must be the same size, or the feet would move
// as the sprite turns.
function validateSprite(sprite, label, sheets) {
  if (!isObject(sprite)) throw new Error(`${label} must be an object`);
  const field = Object.keys(sprite).find((name) => !['radius', 'pictures', 'idle', 'walk'].includes(name));
  if (field !== undefined) throw new Error(`${label} has an unknown field: ${field}`);
  if (!isNonNegativeInteger(sprite.radius)) {
    throw new Error(`${label} needs a radius in whole pixels, 0 or more`);
  }

  const { pictures } = sprite;
  if (!isObject(pictures)) throw new Error(`${label} has no pictures`);
  const names = Object.keys(pictures);
  const unknown = names.find((name) => name !== 'any' && !COMPASS_VIEWS.includes(name));
  if (unknown !== undefined) throw new Error(`${label} has an unknown picture: ${unknown}`);
  if (pictures.any && names.length > 1) throw new Error(`${label} has both any and directions`);

  const expected = pictures.any ? ['any'] : COMPASS_VIEWS;
  for (const name of expected) {
    if (!pictures[name]) throw new Error(`${label} is missing ${name}`);
    validateCell(pictures[name], `${label}/${name}`, sheets);
  }
  const { width, height } = pictures[expected[0]];
  if (expected.some((name) => (
    pictures[name].width !== width || pictures[name].height !== height
  ))) {
    throw new Error(`${label} has pictures of different sizes`);
  }
  if (sprite.walk !== undefined) validateWalk(sprite, label, sheets, { width, height });
  if (sprite.idle !== undefined) {
    validateIdle(sprite.idle, label, sheets, { directions: expected, width, height });
  }
}

// Check the pictures that follow the standing one: as many for each direction, all
// the same size as it.
function validateIdle(idle, label, sheets, { directions, width, height }) {
  if (!isObject(idle)) throw new Error(`${label} has an idle that isn't an object`);
  const field = Object.keys(idle).find((name) => !['frameMs', 'frames'].includes(name));
  if (field !== undefined) throw new Error(`${label}/idle has an unknown field: ${field}`);
  if (!isPositiveInteger(idle.frameMs)) {
    throw new Error(`${label}/idle needs a frameMs in whole milliseconds, 1 or more`);
  }
  const { frames } = idle;
  if (!isObject(frames)) throw new Error(`${label}/idle has no frames`);
  const unknown = Object.keys(frames).find((name) => !directions.includes(name));
  if (unknown !== undefined) throw new Error(`${label} has an unknown idle direction: ${unknown}`);

  const [first] = directions;
  for (const name of directions) {
    const list = frames[name];
    if (!Array.isArray(list) || list.length === 0) {
      throw new Error(`${label} needs idle frames for ${name}`);
    }
    if (list.length !== frames[first].length) {
      throw new Error(`${label} needs as many idle frames for ${name} as for ${first}`);
    }
    list.forEach((rect, i) => {
      validateCell(rect, `${label}/idle ${name} ${i}`, sheets);
      if (rect.width !== width || rect.height !== height) {
        throw new Error(`${label} has pictures of different sizes`);
      }
    });
  }
}

// Check that a sprite has every walk frame for each direction, all the size of
// its standing pictures.
function validateWalk({ pictures, walk }, label, sheets, { width, height }) {
  if (pictures.any) throw new Error(`${label} can't walk: it has only one picture`);
  if (!isObject(walk)) throw new Error(`${label} has a walk that isn't an object`);
  const unknown = Object.keys(walk).find((name) => !COMPASS_VIEWS.includes(name));
  if (unknown !== undefined) throw new Error(`${label} has an unknown walk direction: ${unknown}`);

  for (const name of COMPASS_VIEWS) {
    const frames = walk[name];
    if (!Array.isArray(frames) || frames.length !== WALK_FRAMES) {
      throw new Error(`${label} needs ${WALK_FRAMES} walk frames for ${name}`);
    }
    frames.forEach((rect, i) => {
      validateCell(rect, `${label}/walk ${name} ${i}`, sheets);
      if (rect.width !== width || rect.height !== height) {
        throw new Error(`${label} has pictures of different sizes`);
      }
    });
  }
}

function isObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

// Check that a cell is a whole-pixel rectangle inside a known sheet.
function validateCell(rect, label, sheets) {
  const sheet = sheets.get(rect.sheet);
  if (!sheet) {
    throw new Error(`${label} references unknown spritesheet: ${rect.sheet}`);
  }
  if (
    !isNonNegativeInteger(rect.x) ||
    !isNonNegativeInteger(rect.y) ||
    !isPositiveInteger(rect.width) ||
    !isPositiveInteger(rect.height)
  ) {
    throw new Error(`${label} has an invalid rect`);
  }
  if (rect.x + rect.width > sheet.width || rect.y + rect.height > sheet.height) {
    throw new Error(`${label} is outside sheet ${rect.sheet}`);
  }
}

/**
 * Sorted tile names from a validated manifest.
 *
 * STUB: filled in during item 4 of roadmap Step 3.
 *
 * @param {object} manifest
 * @returns {string[]}
 */
export function tileNames(manifest) {
  const names = Object.keys(manifest?.tiles ?? {});
  if (names.length === 0) {
    throw new Error('manifest has no tiles');
  }
  return names.sort();
}

/**
 * Sorted wall names from a validated manifest. Empty for a floor-only set.
 *
 * @param {object} manifest
 * @returns {string[]}
 */
export function wallNames(manifest) {
  return Object.keys(manifest.walls).sort();
}

/**
 * Roof names in the same kind of order as wallNames().
 *
 * @param {object} manifest
 * @returns {string[]}
 */
export function roofNames(manifest) {
  return Object.keys(manifest.roofs).sort();
}

/**
 * Sorted sprite names from a validated manifest. Empty for a set without any.
 *
 * @param {object} manifest
 * @returns {string[]}
 */
export function spriteNames(manifest) {
  return Object.keys(manifest.sprites).sort();
}

/**
 * Look up a spritesheet by name.
 *
 * @param {object} manifest
 * @param {string} name
 * @returns {Sheet}
 */
export function sheetFor(manifest, name) {
  const sheet = manifest?.spritesheets?.find((entry) => entry.name === name);
  if (!sheet) {
    throw new Error(`unknown spritesheet: ${name}`);
  }
  return sheet;
}

/**
 * Select the manifest cell for a tile and camera azimuth.
 *
 * @param {object} manifest
 * @param {string} tileName
 * @param {number} azimuth
 * @returns {{sheet: Sheet, rect: CellRect}}
 */
export function viewCell(manifest, tileName, azimuth) {
  const tile = manifest?.tiles?.[tileName];
  if (!tile) {
    throw new Error(`unknown tile: ${tileName}`);
  }

  const viewName = viewNameForAzimuth(azimuth);
  const rect = tile[viewName];
  if (!rect) {
    throw new Error(`tile ${tileName} has no view ${viewName}`);
  }

  return { sheet: sheetFor(manifest, rect.sheet), rect };
}

/**
 * Normalised atlas rect for the scene shader.
 *
 * @param {CellRect} rect
 * @param {number} sheetWidth
 * @param {number} sheetHeight
 * @returns {Float32Array} [u0, v0, u1, v1]
 */
export function normaliseRect(rect, sheetWidth, sheetHeight) {
  return new Float32Array([
    rect.x / sheetWidth,
    rect.y / sheetHeight,
    (rect.x + rect.width) / sheetWidth,
    (rect.y + rect.height) / sheetHeight,
  ]);
}

/**
 * Base cell transform composed with the view's square-UV orientation.
 *
 * @param {'cardinal'|'diagonal'} kind
 * @param {'N'|'NE'|'E'|'SE'|'S'|'SW'|'W'|'NW'} viewName
 * @returns {CellTransform}
 */
export function orientedCellTransform(kind, viewName) {
  const base = cellTransform(kind);
  const orientation = viewUvOrientation(viewName);

  return {
    m00: base.m00 * orientation.m00 + base.m01 * orientation.m10,
    m01: base.m00 * orientation.m01 + base.m01 * orientation.m11,
    m10: base.m10 * orientation.m00 + base.m11 * orientation.m10,
    m11: base.m10 * orientation.m01 + base.m11 * orientation.m11,
    offsetX: base.m00 * orientation.offsetX + base.m01 * orientation.offsetY + base.offsetX,
    offsetY: base.m10 * orientation.offsetX + base.m11 * orientation.offsetY + base.offsetY,
    width: base.width,
    height: base.height,
  };
}

/**
 * Pack a view's UV-to-cell transform into the scene-pass uniform. It is the
 * same for every tile; each tile's atlas rectangle comes from tileRects().
 *
 * Layout: [m00,m01,m10,m11, offsetX,offsetY,cellWidth,cellHeight,
 *          diagonalFlag,0,0,0].
 *
 * @param {number} azimuth
 * @returns {Float32Array} 12 floats
 */
export function sceneParams(azimuth) {
  const viewName = viewNameForAzimuth(azimuth);
  const kind = viewName.length === 1 ? 'cardinal' : 'diagonal';
  const t = orientedCellTransform(kind, viewName);
  return new Float32Array([
    t.m00, t.m01, t.m10, t.m11,
    t.offsetX, t.offsetY, t.width, t.height,
    kind === 'diagonal' ? 1 : 0, 0, 0, 0,
  ]);
}

/**
 * Affine square-UV to cell-texel transform.
 *
 * Cardinal cells are 14x7. Diagonal cells are 20x9: the 20x10 figure is the
 * theoretical outline, centred at y = 4.5, so the authored cell has 9 rows and
 * the transform carries a +4.5 y offset.
 *
 * @param {'cardinal'|'diagonal'} kind
 * @returns {CellTransform}
 */
export function cellTransform(kind) {
  if (kind === 'cardinal') {
    return {
      m00: 14, m01: 0, m10: 0, m11: 7,
      offsetX: 0, offsetY: 0, width: 14, height: 7,
    };
  }

  if (kind === 'diagonal') {
    return {
      m00: 10, m01: 10, m10: 5, m11: -5,
      offsetX: 0, offsetY: 4.5, width: 20, height: 9,
    };
  }

  throw new Error(`unknown view kind: ${kind}`);
}

/**
 * Move a point in a floor cell to the middle of the nearest filled texel: to the
 * nearest row, then along it. In a still view every sample is inside a filled
 * texel already. During a turn some fall just outside, where the sheet is empty.
 *
 * fs_scene in shader.wgsl repeats this.
 *
 * @param {'cardinal'|'diagonal'} kind
 * @param {number} x  in texels from the cell's left edge
 * @param {number} y  in texels from its top edge
 * @returns {{x: number, y: number}}
 */
export function nearestFloorTexel(kind, x, y) {
  const { width, height } = cellTransform(kind);
  const row = Math.max(0, Math.min(height - 1, Math.floor(y)));
  // A diamond's rows are 4, 8, 12, 16, 20, 16, 12, 8 and 4 texels wide.
  const half = kind === 'diagonal' ? 2 + 2 * Math.min(row, height - 1 - row) : width / 2;
  const left = width / 2 - half;
  const column = Math.max(left, Math.min(left + 2 * half - 1, Math.floor(x)));
  return { x: column + 0.5, y: row + 0.5 };
}
