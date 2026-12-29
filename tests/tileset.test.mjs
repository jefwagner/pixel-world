// Tests for the tile generator. Run with: node --test tests/tileset.test.mjs

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { crc32, inflateSync } from 'node:zlib';

import {
  BUFFER_WIDTH, BUFFER_HEIGHT, VIEWS, createCamera, placeCamera,
} from '../www/projection.mjs';
import {
  COMPASS_VIEWS, cellTransform, validateManifest, viewNameForAzimuth,
} from '../www/tiles.mjs';
import { PATTERNS, buildTileset, encodePng, squarePoint } from '../tools/tileset.mjs';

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

  const { manifest, sheets } = buildTileset('basic', PATTERNS);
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

test('buildTileset makes a valid version 1 manifest and matching sheets', () => {
  const { manifest, sheets } = buildTileset('basic', PATTERNS);
  const count = Object.keys(PATTERNS).length;

  validateManifest(manifest);
  assert.deepEqual(manifest.spritesheets, [
    { name: 'cardinal', file: 'basic.cardinal.png', width: 56, height: 7 * count },
    { name: 'diagonal', file: 'basic.diagonal.png', width: 80, height: 9 * count },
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
  const { manifest, sheets } = buildTileset('x', { b: blue, a: red });

  assert.deepEqual(Object.keys(manifest.tiles), ['a', 'b']);
  assert.equal(manifest.tiles.a.N.y, 0);
  assert.equal(manifest.tiles.b.N.y, 7);
  assert.equal(manifest.tiles.b.NE.y, 9);
  assert.deepEqual(texelAt(sheets.cardinal, 0, 0), [255, 0, 0, 255]);
  assert.deepEqual(texelAt(sheets.cardinal, 0, 7), [0, 0, 255, 255]);
});

test('every texel is opaque and not black, or fully zero', () => {
  const { sheets } = buildTileset('basic', PATTERNS);
  for (const [name, { data }] of Object.entries(sheets)) {
    for (let i = 0; i < data.length; i += 4) {
      const [r, g, b, a] = data.subarray(i, i + 4);
      const ok = a === 255 ? r + g + b > 0 : r + g + b + a === 0;
      assert.ok(ok, `${name} texel ${i / 4}: ${r},${g},${b},${a}`);
    }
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

// --- committed files ---------------------------------------------------

test('the committed manifest matches a fresh build', () => {
  const { manifest } = buildTileset('basic', PATTERNS);
  assert.deepEqual(JSON.parse(committed('basic.json')), manifest);
});

test('the committed sheets match a fresh build', () => {
  const { sheets } = buildTileset('basic', PATTERNS);
  for (const [name, image] of Object.entries(sheets)) {
    assert.deepEqual(decodePng(committed(`basic.${name}.png`)), image, name);
  }
});
