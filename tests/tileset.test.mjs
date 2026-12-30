// Tests for the tile generator. Run with: node --test tests/tileset.test.mjs

import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { crc32, inflateSync } from 'node:zlib';

import {
  BUFFER_WIDTH, BUFFER_HEIGHT, VIEWS, createCamera, placeCamera,
} from '../www/projection.mjs';
import {
  COMPASS_VIEWS, cellTransform, validateManifest, viewNameForAzimuth,
} from '../www/tiles.mjs';
import { roofCellTransform } from '../www/roofs.mjs';
import { wallCellTransform } from '../www/walls.mjs';
import {
  PATTERNS, ROOF_PATTERNS, SPRITES, WALL_PATTERNS,
  buildTileset, encodePng, squarePoint, wallPoint,
} from '../tools/tileset.mjs';

const CARDINALS = ['N', 'E', 'S', 'W'];
const DIAGONALS = ['NE', 'SE', 'SW', 'NW'];
const kindOf = (viewName) => (viewName.length === 1 ? 'cardinal' : 'diagonal');

const committed = (file) => readFileSync(
  new URL(`../www/assets/basic/${file}`, import.meta.url),
);

function* texels(viewName) {
  const { width, height } = cellTransform(kindOf(viewName));
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) yield { x, y, width, height };
  }
}

function texelAt(image, x, y) {
  const i = (y * image.width + x) * 4;
  return [...image.data.subarray(i, i + 4)];
}

// Decoder for exactly what encodePng writes: 8-bit RGBA, filter 0 rows.
function decodePng(png) {
  assert.deepEqual([...png.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10]);
  const chunks = [];
  for (let at = 8; at < png.length;) {
    const length = png.readUInt32BE(at);
    const body = png.subarray(at + 4, at + 8 + length);
    assert.equal(png.readUInt32BE(at + 8 + length), crc32(body), 'chunk checksum');
    chunks.push({ type: body.toString('latin1', 0, 4), data: body.subarray(4) });
    at += 12 + length;
  }
  assert.equal(chunks[0].type, 'IHDR');
  assert.equal(chunks.at(-1).type, 'IEND');

  const width = chunks[0].data.readUInt32BE(0);
  const height = chunks[0].data.readUInt32BE(4);
  assert.deepEqual([...chunks[0].data.subarray(8)], [8, 6, 0, 0, 0]);

  const raw = inflateSync(Buffer.concat(
    chunks.filter(({ type }) => type === 'IDAT').map(({ data }) => data),
  ));
  const stride = width * 4;
  assert.equal(raw.length, (stride + 1) * height);
  const data = new Uint8Array(stride * height);
  for (let y = 0; y < height; y++) {
    const start = y * (stride + 1);
    assert.equal(raw[start], 0, 'row filter');
    data.set(raw.subarray(start + 1, start + 1 + stride), y * stride);
  }
  return { width, height, data };
}

// --- squarePoint -------------------------------------------------------

test('squarePoint covers every texel of the cardinal cells', () => {
  for (const viewName of CARDINALS) {
    for (const { x, y } of texels(viewName)) {
      assert.ok(squarePoint(viewName, x, y), `${viewName} ${x},${y}`);
    }
  }
});

test('squarePoint gives the 9-row diamond in the diagonal cells', () => {
  for (const viewName of DIAGONALS) {
    const rows = new Array(9).fill(0);
    for (const { x, y } of texels(viewName)) {
      if (squarePoint(viewName, x, y)) rows[y]++;
    }
    assert.deepEqual(rows, [4, 8, 12, 16, 20, 16, 12, 8, 4], viewName);
  }
});

test('squarePoint agrees with the camera in all eight views', () => {
  for (const view of VIEWS) {
    const viewName = viewNameForAzimuth(view.azimuth);
    const C = createCamera(placeCamera(view, [0.5, 0, 0.5]).cameraView);
    const project = (worldX, worldZ) => [
      (C[0] * worldX + C[8] * worldZ + C[12] + 1) / 2 * BUFFER_WIDTH,
      (1 - (C[1] * worldX + C[9] * worldZ + C[13])) / 2 * BUFFER_HEIGHT,
    ];
    const centre = project(0.5, 0.5);

    for (const { x, y, width, height } of texels(viewName)) {
      const point = squarePoint(viewName, x, y);
      if (!point) continue;
      // In the N view, s runs along world +z and t along world -x.
      const [px, py] = project(1 - point.t, point.s);
      const message = `${viewName} ${x},${y}`;
      assert.ok(Math.abs(px - centre[0] - (x + 0.5 - width / 2)) < 1e-3, message);
      assert.ok(Math.abs(py - centre[1] - (y + 0.5 - height / 2)) < 1e-3, message);
    }
  }
});

// --- orientation tile --------------------------------------------------

test('the orientation bars sit on the expected sides in all eight views', () => {
  // Directions are [x, y] signs from the cell centre, y down.
  const up = [0, -1], right = [1, 0], down = [0, 1], left = [-1, 0];
  const upLeft = [-1, -1], upRight = [1, -1], downRight = [1, 1], downLeft = [-1, 1];
  // For each view: where the top, right, bottom and left bars appear.
  const expected = {
    N:  [up, right, down, left],
    NE: [upLeft, upRight, downRight, downLeft],
    E:  [left, up, right, down],
    SE: [downLeft, upLeft, upRight, downRight],
    S:  [down, left, up, right],
    SW: [downRight, downLeft, upLeft, upRight],
    W:  [right, down, left, up],
    NW: [upRight, downRight, downLeft, upLeft],
  };
  const isBar = {
    red:    ([r, g, b]) => r > 180 && g < 100 && b < 100,
    green:  ([r, g, b]) => g > 140 && r < 100 && b < 120,
    blue:   ([r, g, b]) => b > 180 && r < 100 && g < 140,
    yellow: ([r, g, b]) => r > 180 && g > 160 && b < 100,
  };

  const { manifest, sheets } = buildTileset('basic', PATTERNS, WALL_PATTERNS, SPRITES);
  for (const viewName of COMPASS_VIEWS) {
    const rect = manifest.tiles.orientation[viewName];
    Object.entries(isBar).forEach(([colour, matches], bar) => {
      let count = 0, sumX = 0, sumY = 0;
      for (const { x, y, width, height } of texels(viewName)) {
        const [r, g, b, a] = texelAt(sheets[rect.sheet], rect.x + x, rect.y + y);
        if (a === 0 || !matches([r, g, b])) continue;
        count++;
        // Normalised by cell size, so the two axes are comparable.
        sumX += (x + 0.5) / width - 0.5;
        sumY += (y + 0.5) / height - 0.5;
      }
      assert.ok(count > 0, `${viewName} has no ${colour}`);
      const sign = (sum) => (Math.abs(sum / count) < 0.1 ? 0 : Math.sign(sum));
      assert.deepEqual(
        [sign(sumX), sign(sumY)], expected[viewName][bar], `${viewName} ${colour}`,
      );
    });
  }
});

// --- buildTileset ------------------------------------------------------

test('buildTileset makes a valid version 5 manifest and matching sheets', () => {
  const { manifest, sheets } = buildTileset('basic', PATTERNS, WALL_PATTERNS, SPRITES);
  const count = Object.keys(PATTERNS).length;

  validateManifest(manifest);
  assert.deepEqual(manifest.spritesheets, [
    { name: 'cardinal', file: 'basic.cardinal.png', width: 56, height: 7 * count },
    { name: 'diagonal', file: 'basic.diagonal.png', width: 80, height: 9 * count },
    { name: 'walls', file: 'basic.walls.png', width: 34, height: 32 },
    { name: 'sprites', file: 'basic.sprites.png', width: 112, height: 150 },
  ]);
  for (const { name, width, height } of manifest.spritesheets) {
    assert.equal(sheets[name].width, width);
    assert.equal(sheets[name].height, height);
    assert.equal(sheets[name].data.length, width * height * 4);
  }
});

test('buildTileset orders rows by tile name, not input order', () => {
  const red = () => [255, 0, 0];
  const blue = () => [0, 0, 255];
  const { manifest, sheets } = buildTileset('x', { b: blue, a: red }, {});

  assert.deepEqual(Object.keys(manifest.tiles), ['a', 'b']);
  assert.equal(manifest.tiles.a.N.y, 0);
  assert.equal(manifest.tiles.b.N.y, 7);
  assert.equal(manifest.tiles.b.NE.y, 9);
  assert.deepEqual(texelAt(sheets.cardinal, 0, 0), [255, 0, 0, 255]);
  assert.deepEqual(texelAt(sheets.cardinal, 0, 7), [0, 0, 255, 255]);
});

test('every texel is opaque and not black, or fully zero', () => {
  const { sheets } = buildTileset('basic', PATTERNS, WALL_PATTERNS, SPRITES);
  for (const [name, { data }] of Object.entries(sheets)) {
    for (let i = 0; i < data.length; i += 4) {
      const [r, g, b, a] = data.subarray(i, i + 4);
      const ok = a === 255 ? r + g + b > 0 : r + g + b + a === 0;
      assert.ok(ok, `${name} texel ${i / 4}: ${r},${g},${b},${a}`);
    }
  }
});

// --- walls -------------------------------------------------------------

test('wallPoint inverts the wall transform', () => {
  const expected = { front: 168, left: 120, right: 120 };
  for (const [cell, count] of Object.entries(expected)) {
    const m = wallCellTransform(cell);
    let inside = 0;
    for (let y = 0; y < m.height; y++) {
      for (let x = 0; x < m.width; x++) {
        const point = wallPoint(cell, x, y);
        if (!point) continue;
        inside++;
        const { s, t } = point;
        assert.ok(Math.abs(m.m00 * s + m.m01 * t + m.offsetX - (x + 0.5)) < 1e-9);
        assert.ok(Math.abs(m.m10 * s + m.m11 * t + m.offsetY - (y + 0.5)) < 1e-9);
      }
    }
    assert.equal(inside, count, cell);
  }
});

test('the orientation wall has each bar at the expected texel', () => {
  const top = [220, 50, 47, 255], right = [70, 180, 80, 255];
  const bottom = [60, 110, 230, 255], left = [240, 205, 60, 255];
  const expected = {
    front: [[7, 0, top], [13, 6, right], [7, 11, bottom], [0, 6, left]],
    left:  [[5, 2, top], [9, 10, right], [5, 13, bottom], [0, 6, left]],
    right: [[5, 2, top], [9, 6, right], [5, 13, bottom], [0, 10, left]],
  };
  const { manifest, sheets } = buildTileset('basic', PATTERNS, WALL_PATTERNS, SPRITES);
  for (const [cell, marks] of Object.entries(expected)) {
    const rect = manifest.walls.orientation[cell];
    for (const [x, y, colour] of marks) {
      assert.deepEqual(
        texelAt(sheets.walls, rect.x + x, rect.y + y), colour, `${cell} ${x},${y}`,
      );
    }
  }
});

test('brick courses continue when levels are stacked', () => {
  // The bond repeats every two courses, so a level must hold whole repeats.
  for (let row = 0; row < 6; row++) {
    for (let column = 0; column < 14; column++) {
      const s = (column + 0.5) / 14;
      const t = (row + 0.5) / 12;
      assert.deepEqual(
        WALL_PATTERNS.brick(s, t), WALL_PATTERNS.brick(s, t + 0.5), `${column},${row}`,
      );
    }
  }
});

test('buildTileset puts walls in name order, one row each', () => {
  const { manifest } = buildTileset('basic', PATTERNS, WALL_PATTERNS, SPRITES);
  assert.deepEqual(Object.keys(manifest.walls), ['brick', 'orientation']);
  const cells = (y) => ({
    front: { sheet: 'walls', x: 0, y, width: 14, height: 12 },
    left: { sheet: 'walls', x: 14, y, width: 10, height: 16 },
    right: { sheet: 'walls', x: 24, y, width: 10, height: 16 },
  });
  assert.deepEqual(manifest.walls.brick, cells(0));
  assert.deepEqual(manifest.walls.orientation, cells(16));
});

// --- sprites -----------------------------------------------------------

test('buildTileset puts sprites in name order, one row per pose', () => {
  const { manifest } = buildTileset('basic', PATTERNS, WALL_PATTERNS, SPRITES);
  assert.deepEqual(Object.keys(manifest.sprites), ['bush', 'hero', 'tree']);
  assert.deepEqual(manifest.sprites.bush.pictures, {
    any: { sheet: 'sprites', x: 0, y: 0, width: 16, height: 11 },
  });
  assert.deepEqual(Object.keys(manifest.sprites.hero.pictures), [...COMPASS_VIEWS]);
  assert.deepEqual(
    manifest.sprites.hero.pictures.E, { sheet: 'sprites', x: 28, y: 11, width: 14, height: 21 },
  );
  assert.deepEqual(manifest.sprites.tree.pictures, {
    any: { sheet: 'sprites', x: 0, y: 116, width: 24, height: 34 },
  });

  const plain = buildTileset('basic', PATTERNS, WALL_PATTERNS);
  validateManifest(plain.manifest);
  assert.deepEqual(plain.manifest.sprites, {});
  assert.equal(plain.sheets.sprites, undefined);
});

// One hero picture, as { colour, x, y } for each opaque texel. frame is a walk
// frame, or null for standing.
function heroTexels(direction, frame = null) {
  const { manifest, sheets } = buildTileset('basic', PATTERNS, WALL_PATTERNS, SPRITES);
  const { pictures, walk } = manifest.sprites.hero;
  const rect = frame === null ? pictures[direction] : walk[direction][frame];
  const texels = [];
  for (let y = 0; y < rect.height; y++) {
    for (let x = 0; x < rect.width; x++) {
      const [r, g, b, a] = texelAt(sheets.sprites, rect.x + x, rect.y + y);
      if (a === 255) texels.push({ colour: `${r},${g},${b}`, x, y });
    }
  }
  return texels;
}

test('the hero faces the way each picture says', () => {
  // Left arm red, right arm green, as the hero sees it.
  const look = (direction) => {
    const texels = heroTexels(direction);
    const columns = (colour) => [...new Set(
      texels.filter((texel) => texel.colour === colour).map(({ x }) => x),
    )];
    return { left: columns('214,58,50'), right: columns('64,170,84'), eyes: columns('34,32,44') };
  };
  const { N, E, S, W } = Object.fromEntries(CARDINALS.map((name) => [name, look(name)]));

  assert.ok(Math.max(...N.left) < 7 && N.left.length > 0);
  assert.ok(Math.min(...N.right) >= 7 && N.right.length > 0);
  assert.equal(N.eyes.length, 0);

  assert.ok(Math.min(...S.left) >= 7 && S.left.length > 0);
  assert.ok(Math.max(...S.right) < 7 && S.right.length > 0);
  assert.equal(S.eyes.length, 2);

  assert.deepEqual([E.left.length, E.right.length > 0, E.eyes.length], [0, true, 1]);
  assert.ok(E.eyes[0] >= 7);
  assert.deepEqual([W.left.length > 0, W.right.length, W.eyes.length], [true, 0, 1]);
  assert.ok(W.eyes[0] < 7);
});

test('sprites have a radius, and the hero never reaches past its own', () => {
  const { manifest } = buildTileset('basic', PATTERNS, WALL_PATTERNS, SPRITES);
  const radii = Object.entries(manifest.sprites).map(([name, { radius }]) => [name, radius]);
  assert.deepEqual(radii, [['bush', 6], ['hero', 6], ['tree', 3]]);
  for (const direction of COMPASS_VIEWS) {
    for (const { x } of heroTexels(direction)) {
      assert.ok(x >= 7 - 6 && x + 1 <= 7 + 6, `${direction} column ${x}`);
    }
  }
});

test('the eight hero pictures are all different', () => {
  const pictures = COMPASS_VIEWS.map((direction) => JSON.stringify(heroTexels(direction)));
  assert.equal(new Set(pictures).size, 8);
});

test('every sprite picture reaches its top and bottom rows', () => {
  const { manifest, sheets } = buildTileset('basic', PATTERNS, WALL_PATTERNS, SPRITES);
  for (const [name, { pictures }] of Object.entries(manifest.sprites)) {
    for (const [direction, rect] of Object.entries(pictures)) {
      for (const y of [rect.y, rect.y + rect.height - 1]) {
        const row = Array.from({ length: rect.width }, (_, x) => texelAt(sheets.sprites, rect.x + x, y));
        assert.ok(row.some(([, , , a]) => a === 255), `${name}/${direction} row ${y - rect.y}`);
      }
    }
  }
});

test('only the hero has walk frames, and no standing picture changed', () => {
  const { manifest, sheets } = buildTileset('basic', PATTERNS, WALL_PATTERNS, SPRITES);
  const { bush, hero, tree } = manifest.sprites;
  assert.deepEqual([bush.walk, tree.walk], [undefined, undefined]);
  assert.deepEqual(Object.keys(hero.walk), [...COMPASS_VIEWS]);
  COMPASS_VIEWS.forEach((direction, column) => {
    assert.deepEqual(hero.walk[direction], [32, 53, 74, 95].map((y) => (
      { sheet: 'sprites', x: column * 14, y, width: 14, height: 21 }
    )));
  });

  const hash = createHash('sha1');
  for (const { pictures } of [bush, hero, tree]) {
    for (const { x, y, width, height } of Object.values(pictures)) {
      for (let row = y; row < y + height; row++) {
        const from = (row * sheets.sprites.width + x) * 4;
        hash.update(sheets.sprites.data.subarray(from, from + width * 4));
      }
    }
  }
  assert.equal(hash.digest('hex').slice(0, 12), '29f1910749a6');
});

test('the walk frames look like walking', () => {
  for (const direction of COMPASS_VIEWS) {
    const frames = [0, 1, 2, 3].map((frame) => heroTexels(direction, frame));
    const [left, together, right] = frames.map((texels) => JSON.stringify(texels));
    const standing = JSON.stringify(heroTexels(direction));
    assert.equal(new Set([left, right, standing]).size, 3, direction);
    assert.equal(together, standing, direction);
    for (const texels of frames) {
      assert.ok(texels.some(({ y }) => y === 20), `${direction} touches the ground`);
      for (const { x } of texels) assert.ok(x >= 1 && x <= 12, `${direction} column ${x}`);
    }
  }

  // From the side, the near arm and the near boot, in texels ahead of the middle.
  const ahead = (direction, frame, colour) => {
    const columns = heroTexels(direction, frame)
      .filter((texel) => texel.colour === colour)
      .map(({ x }) => (x + 0.5 - 7) * (direction === 'E' ? 1 : -1));
    return columns.reduce((sum, x) => sum + x, 0) / columns.length;
  };
  const BOOT = '58,46,42';
  // Facing E shows the right side, facing W the left. Frame 0 has the left foot
  // forward, frame 2 the right.
  for (const [direction, arm, forward, back] of [
    ['E', '64,170,84', 2, 0], ['W', '214,58,50', 0, 2],
  ]) {
    assert.ok(ahead(direction, forward, BOOT) > 1, `${direction} boot forward`);
    assert.ok(ahead(direction, back, BOOT) < -1, `${direction} boot back`);
    assert.ok(ahead(direction, forward, arm) < -0.5, `${direction} arm back`);
    assert.ok(ahead(direction, back, arm) > 0.5, `${direction} arm forward`);
  }
});

// --- encodePng ---------------------------------------------------------

test('encodePng round-trips an image', () => {
  const image = {
    width: 3,
    height: 2,
    data: Uint8Array.from({ length: 24 }, (_, i) => (i * 37) % 256),
  };
  assert.deepEqual(decodePng(encodePng(image)), image);
});

// --- roofs -------------------------------------------------------------

const ROOF_CELLS = ['up', 'left', 'right', 'upLeft', 'upRight'];
const brightness = (colour) => (colour[0] + colour[1] + colour[2]) / 3;

test('buildTileset draws the five cells of a roof, with no empty texels', () => {
  const { manifest, sheets } = buildTileset('basic', PATTERNS, WALL_PATTERNS, SPRITES, ROOF_PATTERNS);
  validateManifest(manifest);
  assert.deepEqual(manifest.spritesheets.find(({ name }) => name === 'roofs'), {
    name: 'roofs', file: 'basic.roofs.png', width: 82, height: 21,
  });
  assert.deepEqual(Object.keys(manifest.roofs.slate), ROOF_CELLS);

  let left = 0;
  for (const cell of ROOF_CELLS) {
    const m = roofCellTransform(cell);
    const rect = manifest.roofs.slate[cell];
    assert.deepEqual(rect, { sheet: 'roofs', x: left, y: 0, width: m.width, height: m.height });
    left += m.width;
    const det = m.m00 * m.m11 - m.m01 * m.m10;
    let onSlope = 0;
    for (let y = 0; y < m.height; y++) {
      for (let x = 0; x < m.width; x++) {
        const [r, g, b, a] = texelAt(sheets.roofs, rect.x + x, y);
        assert.equal(a, 255, `${cell} ${x},${y}`);
        const [dx, dy] = [x + 0.5 - m.offsetX, y + 0.5 - m.offsetY];
        const s = (m.m11 * dx - m.m01 * dy) / det;
        const t = (m.m00 * dy - m.m10 * dx) / det;
        if (s <= 0 || s >= 1 || t <= 0 || t >= 1) continue;
        onSlope++;
        assert.deepEqual([r, g, b], ROOF_PATTERNS.slate(s, t), `${cell} ${x},${y}`);
      }
    }
    assert.equal(onSlope, Math.abs(det), cell);
  }

  const plain = buildTileset('basic', PATTERNS, WALL_PATTERNS);
  validateManifest(plain.manifest);
  assert.deepEqual(plain.manifest.roofs, {});
  assert.equal(plain.sheets.roofs, undefined);
});

test('slate is dark grey with squarish highlights, and has no seams', () => {
  const { slate } = ROOF_PATTERNS;
  const STEPS = 280;
  const isLight = (s, t) => brightness(slate(s, t)) > 90;
  let light = 0;
  for (let i = 0; i < STEPS; i++) {
    for (let j = 0; j < STEPS; j++) {
      const colour = slate((i + 0.5) / STEPS, (j + 0.5) / STEPS);
      // Grey, perhaps a little blue.
      assert.ok(Math.max(...colour) - Math.min(...colour) < 30, `${colour}`);
      if (isLight((i + 0.5) / STEPS, (j + 0.5) / STEPS)) light++;
    }
  }
  const share = light / STEPS ** 2;
  assert.ok(share > 0.1 && share < 0.35, `${share} is light`);

  // Where dark lines start, over two tiles in a row. They stay evenly spaced
  // across the seam.
  const lines = (colourAt) => {
    const gap = Math.min(...Array.from({ length: STEPS }, (_, i) => (
      brightness(colourAt((i + 0.5) / STEPS)))));
    const starts = [];
    for (let i = 1; i < 2 * STEPS; i++) {
      const [before, now] = [i - 0.5, i + 0.5].map((v) => (
        brightness(colourAt((v / STEPS) % 1)) === gap));
      if (now && !before) starts.push(i);
    }
    return starts;
  };
  const assertEven = (starts, label) => {
    assert.ok(starts.length >= 5, label);
    const gaps = starts.slice(1).map((start, i) => start - starts[i]);
    assert.ok(Math.max(...gaps) - Math.min(...gaps) <= 2, `${label}: ${gaps}`);
  };
  for (const t of [0.1, 0.35, 0.6, 0.85]) assertEven(lines((s) => slate(s, t)), `along ${t}`);
  // A column that misses the joints between shingles in every course.
  assertEven(lines((t) => slate(0.45, t)), 'down');
  // Courses are staggered, also from the last of one tile to the first of the next.
  const first = [0.1, 0.35, 0.6, 0.85].map((t) => lines((s) => slate(s, t))[0]);
  first.forEach((start, i) => assert.notEqual(start, first[(i + 1) % 4], `course ${i}`));
});

// --- committed files ---------------------------------------------------

test('the committed manifest matches a fresh build', () => {
  const { manifest } = buildTileset('basic', PATTERNS, WALL_PATTERNS, SPRITES, ROOF_PATTERNS);
  assert.deepEqual(JSON.parse(committed('basic.json')), manifest);
});

test('the committed sheets match a fresh build', () => {
  const { sheets } = buildTileset('basic', PATTERNS, WALL_PATTERNS, SPRITES, ROOF_PATTERNS);
  for (const [name, image] of Object.entries(sheets)) {
    assert.deepEqual(decodePng(committed(`basic.${name}.png`)), image, name);
  }
});
