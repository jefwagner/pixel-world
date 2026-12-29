// Tests for the floor helpers. Run with: node --test tests/floor.test.mjs

import test from 'node:test';
import assert from 'node:assert/strict';

import { PATTERNS, WALL_PATTERNS, buildTileset } from '../tools/tileset.mjs';
import {
  INSTANCE_FLOATS,
  cellOrigin, floorInstances, floorLayouts, tileRects,
} from '../www/floor.mjs';
import {
  BUFFER_WIDTH, BUFFER_HEIGHT, VIEWS, createCamera, placeCamera,
} from '../www/projection.mjs';
import { composeScene, sceneSurfaces } from '../www/scene.mjs';
import { diffRgb } from '../www/snapshotPixels.mjs';
import {
  normaliseRect, sceneParams, tileNames as namesOf, viewCell, viewNameForAzimuth,
} from '../www/tiles.mjs';
import { LEVEL_HEIGHT } from '../www/walls.mjs';

const { manifest, sheets } = buildTileset('basic', PATTERNS, WALL_PATTERNS);
const tileNames = namesOf(manifest);
const layouts = floorLayoutsOrEmpty();
const random = layouts.at(-1);

// Keeps a broken floorLayouts from hiding the other tests' own failures.
function floorLayoutsOrEmpty() {
  try { return floorLayouts(tileNames, 8, 8); } catch { return [{ name: 'none', tiles: [] }]; }
}

const TARGETS = [[4, 0, 4], [3.93, 0, 4.21]];

function* snappedViews() {
  for (const target of TARGETS) {
    for (const view of VIEWS) {
      const viewName = viewNameForAzimuth(view.azimuth);
      yield {
        view,
        viewName,
        cameraView: placeCamera(view, target).cameraView,
        label: `${viewName} at ${target}`,
      };
    }
  }
}

// The bare floor, with nothing standing on it.
const compose = (cameraView, layout = random) => composeScene({
  manifest, sheets, tileNames, surfaces: sceneSurfaces([], layout, tileNames), cameraView,
});

const pixelAt = (image, x, y) => {
  const i = (y * image.width + x) * 4;
  return [...image.data.subarray(i, i + 4)];
};
const isCovered = (image, x, y) => pixelAt(image, x, y).slice(0, 3).some((c) => c > 0);

// A CPU version of the scene pass: for each pixel centre, find the tile under
// it, then sample the sheet through the shader's UV transform.
function shadeFloor(cameraView, layout) {
  const C = createCamera(cameraView);
  const project = (x, z) => [
    (C[0] * x + C[8] * z + C[12] + 1) / 2 * BUFFER_WIDTH,
    (1 - (C[1] * x + C[9] * z + C[13])) / 2 * BUFFER_HEIGHT,
  ];
  const o = project(0, 0);
  const [ax, ay] = project(1, 0).map((value, i) => value - o[i]);
  const [bx, by] = project(0, 1).map((value, i) => value - o[i]);
  const det = ax * by - bx * ay;
  const p = sceneParams(cameraView.azimuth);
  const rects = tileRects(manifest, tileNames, cameraView.azimuth);
  const sheet = p[8] > 0.5 ? sheets.diagonal : sheets.cardinal;

  const data = new Uint8Array(BUFFER_WIDTH * BUFFER_HEIGHT * 4);
  for (let py = 0; py < BUFFER_HEIGHT; py++) {
    for (let px = 0; px < BUFFER_WIDTH; px++) {
      const at = (py * BUFFER_WIDTH + px) * 4;
      data[at + 3] = 255;
      const dx = px + 0.5 - o[0];
      const dy = py + 0.5 - o[1];
      const worldX = (by * dx - bx * dy) / det;
      const worldZ = (ax * dy - ay * dx) / det;
      const x = Math.floor(worldX);
      const z = Math.floor(worldZ);
      if (x < 0 || z < 0 || x >= layout.width || z >= layout.depth) continue;

      // The quad's own UVs: u = 1 - z and v = 1 - x within the tile.
      const u = 1 - (worldZ - z);
      const v = 1 - (worldX - x);
      const tile = layout.tiles[z * layout.width + x];
      const [u0, v0, u1, v1] = rects.subarray(tile * 4, tile * 4 + 4);
      const cellU = (p[0] * u + p[1] * v + p[4]) / p[6];
      const cellV = (p[2] * u + p[3] * v + p[5]) / p[7];
      const texelX = Math.floor((u0 + (u1 - u0) * cellU) * sheet.width);
      const texelY = Math.floor((v0 + (v1 - v0) * cellV) * sheet.height);
      data.set(pixelAt(sheet, texelX, texelY), at);
    }
  }
  return { width: BUFFER_WIDTH, height: BUFFER_HEIGHT, data };
}

function assertSameImage(actual, expected, label) {
  assert.deepEqual([actual.width, actual.height], [expected.width, expected.height]);
  assert.equal(actual.data.length, expected.data.length, label);
  const at = actual.data.findIndex((value, i) => value !== expected.data[i]);
  const pixel = Math.floor(at / 4);
  assert.equal(
    at, -1, `${label}: differs at ${pixel % actual.width},${Math.floor(pixel / actual.width)}`,
  );
}

// --- layouts and instances ---------------------------------------------

test('floorLayouts fills one layout per tile, then the random mix', () => {
  const result = floorLayouts(tileNames, 8, 8);
  assert.deepEqual(
    result.map(({ name }) => name),
    ['dirt', 'grass', 'orientation', 'stone', 'water', 'random'],
  );
  for (const { tiles } of result) assert.equal(tiles.length, 64);
  result.slice(0, -1).forEach(({ name, tiles }, number) => {
    assert.ok(tiles.every((tile) => tile === number), name);
  });
});

test('floorLayouts makes layouts of any size', () => {
  const sized = floorLayouts(tileNames, 3, 4);
  assert.equal(sized.length, tileNames.length + 1);
  for (const { name, width, depth, tiles } of sized) {
    assert.deepEqual([width, depth, tiles.length], [3, 4, 12], name);
    assert.ok(tiles.every((tile) => tileNames[tile] !== undefined), name);
  }
});

test('the random layout is repeatable and uses every tile', () => {
  const first = floorLayouts(tileNames, 8, 8).at(-1).tiles;
  const second = floorLayouts(tileNames, 8, 8).at(-1).tiles;
  assert.deepEqual(first, second);
  assert.deepEqual([...new Set(first)].sort(), [0, 1, 2, 3, 4]);
});

test('floorInstances packs x, height, z and the tile number', () => {
  const block = { x: 3, z: 4, level: 0, wall: 'brick', roof: 'stone' };
  const { floors } = sceneSurfaces([block], random, tileNames);
  const instances = floorInstances(floors);
  assert.ok(instances instanceof Float32Array);
  assert.equal(INSTANCE_FLOATS, 4);
  assert.equal(instances.length, 65 * 4);
  // Tile (3, 2) is number 2 * 8 + 3 = 19.
  assert.deepEqual([...instances.subarray(76, 80)], [3, 0, 2, random.tiles[19]]);
  assert.deepEqual(
    [...instances.subarray(256)], [3, Math.fround(LEVEL_HEIGHT), 4, tileNames.indexOf('stone')],
  );
});

test("tileRects holds every tile's atlas rectangle for the view", () => {
  for (const { azimuth } of VIEWS) {
    const rects = tileRects(manifest, tileNames, azimuth);
    assert.ok(rects instanceof Float32Array);
    assert.equal(rects.length, 20);
    tileNames.forEach((name, number) => {
      const { sheet, rect } = viewCell(manifest, name, azimuth);
      assert.deepEqual(
        rects.slice(number * 4, number * 4 + 4),
        normaliseRect(rect, sheet.width, sheet.height),
        `${name} at ${azimuth}`,
      );
    });
  }
});

// --- cellOrigin --------------------------------------------------------

test('cellOrigin lands on whole pixels when the camera is snapped', () => {
  for (const { view, cameraView, label } of snappedViews()) {
    const { rect } = viewCell(manifest, 'dirt', view.azimuth);
    for (let z = 0; z < random.depth; z++) {
      for (let x = 0; x < random.width; x++) {
        const origin = cellOrigin(cameraView, rect, x, z);
        for (const value of [origin.x, origin.y]) {
          assert.ok(Math.abs(value - Math.round(value)) < 1e-3, `${label} ${x},${z}: ${value}`);
        }
      }
    }
  }
});

test('cellOrigin steps the right way along x and z', () => {
  const expected = {
    N: { alongX: [0, -7], alongZ: [14, 0] },
    NE: { alongX: [-10, -5], alongZ: [10, -5] },
  };
  for (const { view, viewName, cameraView, label } of snappedViews()) {
    if (!expected[viewName]) continue;
    const { rect } = viewCell(manifest, 'dirt', view.azimuth);
    const from = cellOrigin(cameraView, rect, 2, 2);
    const step = (x, z) => {
      const to = cellOrigin(cameraView, rect, x, z);
      // + 0 turns -0 into 0
      return [Math.round(to.x - from.x) + 0, Math.round(to.y - from.y) + 0];
    };
    assert.deepEqual(step(3, 2), expected[viewName].alongX, label);
    assert.deepEqual(step(2, 3), expected[viewName].alongZ, label);
  }
});

// --- the composed floor ------------------------------------------------------

test('the composed floor has no gaps or overlaps between tiles', () => {
  for (const { view, cameraView, label } of snappedViews()) {
    const image = compose(cameraView);
    let covered = 0;

    // The floor is convex, so each line holds at most one unbroken run.
    const checkLine = (length, coveredAt, line) => {
      let first = -1, last = -1, count = 0;
      for (let i = 0; i < length; i++) {
        if (!coveredAt(i)) continue;
        if (first < 0) first = i;
        last = i;
        count++;
      }
      if (count > 0) assert.equal(last - first + 1, count, `${label}: gap in ${line}`);
      return count;
    };
    for (let y = 0; y < image.height; y++) {
      covered += checkLine(image.width, (x) => isCovered(image, x, y), `row ${y}`);
    }
    for (let x = 0; x < image.width; x++) {
      checkLine(image.height, (y) => isCovered(image, x, y), `column ${x}`);
    }
    assert.equal(covered, view.kind === 'cardinal' ? 6272 : 6400, label);
  }
});

test('the composed floor copies cells unchanged', () => {
  const x = 5, z = 3;
  for (const { view, cameraView, label } of snappedViews()) {
    const image = compose(cameraView);
    const name = tileNames[random.tiles[z * random.width + x]];
    const { sheet, rect } = viewCell(manifest, name, view.azimuth);
    const origin = cellOrigin(cameraView, rect, x, z);
    for (let cy = 0; cy < rect.height; cy++) {
      for (let cx = 0; cx < rect.width; cx++) {
        const texel = pixelAt(sheets[sheet.name], rect.x + cx, rect.y + cy);
        if (texel[3] === 0) continue;
        assert.deepEqual(
          pixelAt(image, Math.round(origin.x) + cx, Math.round(origin.y) + cy),
          texel,
          `${label} ${name} ${cx},${cy}`,
        );
      }
    }
  }
});

test("the composed floor matches a CPU version of the shader at every pixel", () => {
  for (const { cameraView, label } of snappedViews()) {
    assertSameImage(compose(cameraView), shadeFloor(cameraView, random), label);
  }
});

test('the composed floor clips tiles outside the buffer', () => {
  for (const view of VIEWS) {
    const far = compose(placeCamera(view, [100, 0, 100]).cameraView);
    assert.ok(far.data.every((value, i) => value === (i % 4 === 3 ? 255 : 0)));

    // Centred on the floor's corner, so part of it is outside the buffer.
    const { cameraView } = placeCamera(view, [0, 0, 0]);
    assertSameImage(
      compose(cameraView), shadeFloor(cameraView, random), `corner at ${view.azimuth}`,
    );
  }
});

test('an unsnapped camera breaks diagonal views only', () => {
  for (const view of VIEWS) {
    const { cameraView } = placeCamera(view, [3.93, 0, 4.21], { snap: false });
    const { count } = diffRgb(
      shadeFloor(cameraView, random).data, compose(cameraView).data, BUFFER_WIDTH,
    );
    if (view.kind === 'cardinal') assert.equal(count, 0, `${view.azimuth}`);
    else assert.ok(count > 0, `${view.azimuth}`);
  }
});
