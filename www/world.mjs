// Read a world file: check it against its tileset, and turn it into the tile
// numbers and blocks that the scene code uses. The format is described in
// notes/world-format.md.
//
// Deliberately free of WebGPU and DOM calls so Node can import this module.
// Error messages start with the place in the file, with rows and columns
// counted from 0.
//
// Run the tests with: node --test tests/world.test.mjs

import { COMPASS_VIEWS, tileNames } from './tiles.mjs';
import { WALL_HEIGHT } from './walls.mjs';

/**
 * Something drawn as a sprite. x and z are where its feet are, in tiles.
 *
 * @typedef {Object} WorldObject
 * @property {string} sprite
 * @property {number} x
 * @property {number} y  height of the feet, in whole pixels
 * @property {number} z
 * @property {number | null} facing  degrees, 0 is N; null if it looks the same all round
 * @property {number} [walked]  seconds spent walking so far; missing while it stands
 */

/**
 * @typedef {Object} World
 * @property {string} name
 * @property {string} tileset  path to the tile manifest, relative to the world file
 * @property {number} width    tiles along x
 * @property {number} depth    tiles along z
 * @property {number[]} tiles  tile numbers; tile (x, z) is at z * width + x
 * @property {import('./scene.mjs').Block[]} blocks
 * @property {import('./scene.mjs').Slope[]} slopes
 * @property {WorldObject[]} objects
 * @property {number | null} player  the player's index in objects
 */

// Which way a slope rises, by its character in a map. Maps read like the screen in
// view N, so ^ is towards +x.
const UPHILL = new Map([['^', '+x'], ['v', '-x'], ['>', '+z'], ['<', '-z']]);

const fail = (place, problem) => { throw new Error(`${place}: ${problem}`); };

const show = (value) => (value === undefined ? 'nothing' : JSON.stringify(value));

// Check for an object with no fields but these. Omit fields to allow any.
function checkObject(value, place, fields) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    fail(place, 'expected an object');
  }
  const unknown = fields && Object.keys(value).find((key) => !fields.includes(key));
  if (unknown !== undefined) fail(place, `unknown field "${unknown}"`);
}

function checkString(value, place) {
  if (typeof value !== 'string' || value.length === 0) {
    fail(place, 'expected a non-empty string');
  }
}

function checkInteger(value, place) {
  if (!Number.isInteger(value)) fail(place, `expected a whole number, found ${show(value)}`);
}

function checkNumber(value, place) {
  if (!Number.isFinite(value)) fail(place, `expected a number, found ${show(value)}`);
}

// The height of a building's base or an object's feet.
function checkBase(y, place) {
  checkInteger(y, place);
  if (y < 0) fail(place, `${y} is not supported yet (use 0 or more)`);
}

function checkFilledArray(value, place) {
  if (!Array.isArray(value) || value.length === 0) fail(place, 'expected a non-empty array');
}

// Heights can only be whole wall cells until there is a rule for cutting a
// cell short.
function checkMultiple(value, place) {
  if (value % WALL_HEIGHT !== 0) {
    fail(place, `${value} is not supported yet (use multiples of ${WALL_HEIGHT})`);
  }
}

// Check that each row is an array of the given length, holding whole numbers.
function checkNumberRows(rows, place, columns) {
  rows.forEach((row, r) => {
    if (!Array.isArray(row)) fail(`${place}[${r}]`, 'expected an array');
    if (row.length !== columns) {
      fail(`${place}[${r}]`, `expected ${columns} numbers, found ${row.length}`);
    }
    row.forEach((value, c) => checkInteger(value, `${place}[${r}][${c}]`));
  });
}

function readLegend(legend, manifest) {
  checkObject(legend, 'legend');
  if (Object.keys(legend).length === 0) fail('legend', 'has no entries');

  for (const [key, entry] of Object.entries(legend)) {
    const place = `legend.${key}`;
    if ([...key].length !== 1) fail(place, 'expected a one-character key');
    checkObject(entry, place, ['top', 'wall', 'slope']);
    checkString(entry.top, `${place}.top`);
    if (!Object.hasOwn(manifest.tiles, entry.top)) {
      fail(`${place}.top`, `unknown tile "${entry.top}"`);
    }
    if (entry.wall !== undefined) {
      checkString(entry.wall, `${place}.wall`);
      if (!Object.hasOwn(manifest.walls, entry.wall)) {
        fail(`${place}.wall`, `unknown wall "${entry.wall}"`);
      }
    }
    if (entry.slope !== undefined) {
      checkString(entry.slope, `${place}.slope`);
      if (!Object.hasOwn(manifest.roofs, entry.slope)) {
        fail(`${place}.slope`, `unknown roof "${entry.slope}"`);
      }
    }
  }
  return new Map(Object.entries(legend));
}

// Maps read like the screen in view N: the top row has the highest x, and z
// runs from left to right.
function readTerrain(terrain, legend, names) {
  checkObject(terrain, 'terrain', ['tiles', 'height']);
  checkFilledArray(terrain.tiles, 'terrain.tiles');
  const rows = terrain.tiles.map((row, r) => {
    checkString(row, `terrain.tiles[${r}]`);
    return [...row];
  });
  const width = rows.length;
  const depth = rows[0].length;

  const tiles = new Array(width * depth);
  rows.forEach((row, r) => {
    if (row.length !== depth) {
      fail(`terrain.tiles[${r}]`, `expected ${depth} letters, found ${row.length}`);
    }
    row.forEach((letter, z) => {
      const entry = legend.get(letter);
      if (!entry) fail(`terrain.tiles[${r}][${z}]`, `unknown letter "${letter}"`);
      tiles[z * width + (width - 1 - r)] = names.indexOf(entry.top);
    });
  });

  if (terrain.height !== undefined) {
    checkFilledArray(terrain.height, 'terrain.height');
    if (terrain.height.length !== width) {
      fail('terrain.height', `expected ${width} rows, found ${terrain.height.length}`);
    }
    checkNumberRows(terrain.height, 'terrain.height', depth);
    terrain.height.forEach((row, r) => row.forEach((value, z) => {
      if (value !== 0) {
        fail(`terrain.height[${r}][${z}]`, 'raised ground is not supported yet');
      }
    }));
  }
  return { width, depth, tiles };
}

// Check a map of slopes against the height map it goes with. Returns its rows as
// arrays of characters.
function readSlopeRows(slopes, place, height, entry, letter) {
  checkFilledArray(slopes, place);
  if (slopes.length !== height.length) {
    fail(place, `expected ${height.length} rows, found ${slopes.length}`);
  }
  return slopes.map((text, r) => {
    checkString(text, `${place}[${r}]`);
    const row = [...text];
    if (row.length !== height[r].length) {
      fail(`${place}[${r}]`, `expected ${height[r].length} characters, found ${row.length}`);
    }
    row.forEach((arrow, c) => {
      const at = `${place}[${r}][${c}]`;
      if (arrow === '.') return;
      if (!UPHILL.has(arrow)) fail(at, `unknown slope "${arrow}" (use ^, v, <, > or .)`);
      if (!entry.slope) fail(at, `legend entry "${letter}" has no slope`);
      if (height[r][c] === 0) fail(at, 'a slope needs a height above 0');
    });
    return row;
  });
}

// Add one building's blocks and slopes. owners says which building fills each
// space.
function readBuilding(building, place, { legend, width, depth, owners, blocks, slopes }) {
  checkObject(building, place, ['x', 'y', 'z', 'block', 'height', 'slopes']);
  for (const axis of ['x', 'z']) checkInteger(building[axis], `${place}.${axis}`);
  const { x: baseX, y, z: baseZ, height } = building;
  checkBase(y, `${place}.y`);
  checkMultiple(y, `${place}.y`);

  checkString(building.block, `${place}.block`);
  const entry = legend.get(building.block);
  if (!entry) fail(`${place}.block`, `unknown letter "${building.block}"`);
  if (!entry.wall) fail(`${place}.block`, `legend entry "${building.block}" has no wall`);

  checkFilledArray(height, `${place}.height`);
  checkFilledArray(height[0], `${place}.height[0]`);
  checkNumberRows(height, `${place}.height`, height[0].length);
  if (height.flat().every((value) => value === 0)) {
    fail(`${place}.height`, 'every height is 0');
  }

  const arrows = building.slopes === undefined ? null
    : readSlopeRows(building.slopes, `${place}.slopes`, height, entry, building.block);

  const claim = (x, z, level, at) => {
    const space = `${x},${z},${level}`;
    if (owners.has(space)) fail(at, `shares space with ${owners.get(space)}`);
    owners.set(space, place);
  };
  height.forEach((row, r) => row.forEach((value, c) => {
    const at = `${place}.height[${r}][${c}]`;
    if (value < 0) fail(at, `expected 0 or more, found ${value}`);
    checkMultiple(value, at);
    if (value === 0) return;

    const x = baseX + height.length - 1 - r;
    const z = baseZ + c;
    if (x < 0 || x >= width || z < 0 || z >= depth) {
      fail(at, `outside the map, at x ${x}, z ${z}`);
    }
    const top = (y + value) / WALL_HEIGHT;
    for (let level = y / WALL_HEIGHT; level < top; level++) {
      claim(x, z, level, at);
      blocks.push({ x, z, level, wall: entry.wall, roof: entry.top });
    }
    const uphill = arrows && UPHILL.get(arrows[r][c]);
    if (uphill) {
      claim(x, z, top, `${place}.slopes[${r}][${c}]`);
      slopes.push({ x, z, level: top, uphill, wall: entry.wall, roof: entry.slope });
    }
  }));
}

// Objects may overlap anything: the depth test decides what is seen.
function readObject(object, place, { sprites, width, depth }) {
  checkObject(object, place, ['sprite', 'x', 'y', 'z', 'facing', 'player']);
  const { sprite, x, y, z, facing } = object;
  checkString(sprite, `${place}.sprite`);
  if (!Object.hasOwn(sprites, sprite)) fail(`${place}.sprite`, `unknown sprite "${sprite}"`);

  checkNumber(x, `${place}.x`);
  checkBase(y, `${place}.y`);
  checkNumber(z, `${place}.z`);
  if (x < 0 || x >= width || z < 0 || z >= depth) {
    fail(place, `feet are outside the map, at x ${x}, z ${z}`);
  }

  if (sprites[sprite].pictures.any) {
    if (facing !== undefined) {
      fail(`${place}.facing`, `"${sprite}" looks the same from every side`);
    }
    return { sprite, x, y, z, facing: null };
  }
  if (facing === undefined) {
    fail(`${place}.facing`, `expected a direction, because "${sprite}" has eight pictures`);
  }
  const direction = COMPASS_VIEWS.indexOf(facing);
  if (direction < 0) fail(`${place}.facing`, `unknown direction ${show(facing)}`);
  return { sprite, x, y, z, facing: direction * 45 };
}

// Find the object marked as the player. The objects have been checked already.
function readPlayer(objects, sprites) {
  let player = null;
  objects.forEach(({ sprite, player: mark }, i) => {
    if (mark === undefined) return;
    const place = `objects[${i}].player`;
    if (mark !== true) fail(place, `expected true, found ${show(mark)}`);
    if (sprites[sprite].pictures.any) {
      fail(place, `"${sprite}" can't be the player: it has only one picture`);
    }
    if (player !== null) fail(place, `objects[${player}] is already the player`);
    player = i;
  });
  return player;
}

/**
 * Check a parsed world file against its tileset, and turn it into what the
 * scene code uses. Throws on the first problem.
 *
 * @param {unknown} json
 * @param {object} manifest  a validated tile manifest
 * @returns {World}
 */
export function parseWorld(json, manifest) {
  checkObject(json, 'world');
  if (json.version !== 1) fail('version', `expected 1, found ${show(json.version)}`);
  const fields = ['version', 'name', 'tileset', 'legend', 'terrain', 'buildings', 'objects'];
  const unknown = Object.keys(json).find((key) => !fields.includes(key));
  if (unknown !== undefined) throw new Error(`unknown field "${unknown}"`);
  checkString(json.name, 'name');
  checkString(json.tileset, 'tileset');

  const legend = readLegend(json.legend, manifest);
  const { width, depth, tiles } = readTerrain(json.terrain, legend, tileNames(manifest));

  const blocks = [];
  const slopes = [];
  const buildings = json.buildings ?? [];
  if (!Array.isArray(buildings)) fail('buildings', 'expected an array');
  const owners = new Map();
  buildings.forEach((building, i) => {
    readBuilding(building, `buildings[${i}]`, { legend, width, depth, owners, blocks, slopes });
  });

  const objects = json.objects ?? [];
  if (!Array.isArray(objects)) fail('objects', 'expected an array');
  const placed = objects.map((object, i) => (
    readObject(object, `objects[${i}]`, { sprites: manifest.sprites, width, depth })
  ));

  return {
    name: json.name,
    tileset: json.tileset,
    width,
    depth,
    tiles,
    blocks,
    slopes,
    objects: placed,
    player: readPlayer(objects, manifest.sprites),
  };
}
