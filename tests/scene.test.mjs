// Tests for the scene helpers. Run with: node --test tests/scene.test.mjs

import test from 'node:test';
import assert from 'node:assert/strict';

import { PATTERNS, WALL_PATTERNS, buildTileset } from '../tools/tileset.mjs';
import {
  FLOOR_SIZE, cellOrigin, composeFloor, floorLayouts, tileRects,
} from '../www/floor.mjs';
import {
  BUFFER_WIDTH, BUFFER_HEIGHT, VIEWS, createCamera, placeCamera,
} from '../www/projection.mjs';
import { SCENES, composeScene, sceneSurfaces } from '../www/scene.mjs';
import { diffRgb } from '../www/snapshotPixels.mjs';
import {
  sceneParams, tileNames as namesOf, viewCell, viewNameForAzimuth,
} from '../www/tiles.mjs';
import {
  LEVEL_HEIGHT, WALL_FACES, wallCell, wallCellTransform, wallOrigin,
} from '../www/walls.mjs';

const { manifest, sheets } = buildTileset('basic', PATTERNS, WALL_PATTERNS);
const tileNames = namesOf(manifest);
const layout = floorLayouts(tileNames).at(-1);

function* snappedViews() {
  for (const target of [[4, 0, 4], [3.93, 0, 4.21]]) {
    for (const view of VIEWS) {
      yield {
        view,
        cameraView: placeCamera(view, target).cameraView,
        label: `${viewNameForAzimuth(view.azimuth)} at ${target}`,
      };
    }
  }
}

const blocksOf = (name) => SCENES.find((scene) => scene.name === name).blocks;
const surfacesOf = (blocks) => sceneSurfaces(blocks, layout, tileNames);
const compose = (surfaces, cameraView) => composeScene({
  manifest, sheets, tileNames, surfaces, cameraView,
});
const block = (x, z, level = 0) => ({ x, z, level, wall: 'brick', roof: 'stone' });

// A CPU version of the scene pass with a depth buffer. Each surface is a real
// quad: a corner, and two edges along its UV-like axes a and b.
function shadeScene(surfaces, cameraView, isNearer = (depth, best) => depth > best) {
  const C = createCamera(cameraView);
  const project = ([x, y, z]) => [
    (C[0] * x + C[4] * y + C[8] * z + C[12] + 1) / 2 * BUFFER_WIDTH,
    (1 - (C[1] * x + C[5] * y + C[9] * z + C[13])) / 2 * BUFFER_HEIGHT,
    C[2] * x + C[6] * y + C[10] * z + C[14],
  ];
  const data = new Uint8Array(BUFFER_WIDTH * BUFFER_HEIGHT * 4);
  for (let i = 3; i < data.length; i += 4) data[i] = 255;
  const depths = new Array(BUFFER_WIDTH * BUFFER_HEIGHT).fill(null);

  const drawQuad = (corner, edgeA, edgeB, sheet, texelAt) => {
    const o = project(corner);
    const [a, b] = [edgeA, edgeB].map((edge) => (
      project(corner.map((v, i) => v + edge[i])).map((v, i) => v - o[i])
    ));
    const det = a[0] * b[1] - b[0] * a[1];
    if (Math.abs(det) < 1e-3) return; // edge-on
    const range = (i, size) => {
      const ends = [0, a[i], b[i], a[i] + b[i]].map((v) => v + o[i]);
      return [
        Math.max(0, Math.floor(Math.min(...ends))),
        Math.min(size, Math.ceil(Math.max(...ends))),
      ];
    };
    const [x0, x1] = range(0, BUFFER_WIDTH);
    const [y0, y1] = range(1, BUFFER_HEIGHT);
    for (let y = y0; y < y1; y++) {
      for (let x = x0; x < x1; x++) {
        const dx = x + 0.5 - o[0];
        const dy = y + 0.5 - o[1];
        const s = (b[1] * dx - b[0] * dy) / det;
        const t = (a[0] * dy - a[1] * dx) / det;
        if (s <= 0 || s >= 1 || t <= 0 || t >= 1) continue;

        const at = y * BUFFER_WIDTH + x;
        const depth = o[2] + s * a[2] + t * b[2];
        if (depths[at] !== null && !isNearer(depth, depths[at])) continue;
        depths[at] = depth;
        const [texelX, texelY] = texelAt(s, t);
        const from = (texelY * sheet.width + texelX) * 4;
        data.set(sheet.data.subarray(from, from + 4), at * 4);
      }
    }
  };

  const p = sceneParams(cameraView.azimuth);
  const rects = tileRects(manifest, tileNames, cameraView.azimuth);
  const tileSheet = p[8] > 0.5 ? sheets.diagonal : sheets.cardinal;
  for (const { x, z, level, tile } of surfaces.floors) {
    const [u0, v0, u1, v1] = rects.subarray(tile * 4, tile * 4 + 4);
    drawQuad([x, level * LEVEL_HEIGHT, z], [1, 0, 0], [0, 0, 1], tileSheet, (alongX, alongZ) => {
      const u = 1 - alongZ;
      const v = 1 - alongX;
      const cellU = (p[0] * u + p[1] * v + p[4]) / p[6];
      const cellV = (p[2] * u + p[3] * v + p[5]) / p[7];
      return [
        Math.floor((u0 + (u1 - u0) * cellU) * tileSheet.width),
        Math.floor((v0 + (v1 - v0) * cellV) * tileSheet.height),
      ];
    });
  }

  for (const { x, z, level, face, wall } of surfaces.walls) {
    const cell = wallCell(face, cameraView.azimuth);
    if (cell === null) continue; // the GPU culls these as back faces
    const { origin, right } = WALL_FACES[face];
    const rect = manifest.walls[wall][cell];
    const m = wallCellTransform(cell);
    drawQuad(
      [x + origin[0], (level + 1) * LEVEL_HEIGHT, z + origin[1]],
      [right[0], 0, right[1]],
      [0, -LEVEL_HEIGHT, 0],
      sheets.walls,
      (s, t) => [
        rect.x + Math.floor(m.m00 * s + m.m01 * t + m.offsetX),
        rect.y + Math.floor(m.m10 * s + m.m11 * t + m.offsetY),
      ],
    );
  }
  return { width: BUFFER_WIDTH, height: BUFFER_HEIGHT, data };
}

const countDifferences = (a, b) => diffRgb(a.data, b.data, BUFFER_WIDTH);

function assertSameImage(actual, expected, label) {
  assert.deepEqual(countDifferences(actual, expected), { count: 0, first: null }, label);
}

// --- scenes and surfaces -----------------------------------------------

test('every scene is made of supported blocks on the floor', () => {
  assert.deepEqual(SCENES.map(({ name }) => name), ['floor', 'block', 'building']);
  for (const { name, blocks } of SCENES) {
    const keys = new Set(blocks.map(({ x, z, level }) => `${x},${z},${level}`));
    assert.equal(keys.size, blocks.length, `${name} has a duplicate block`);
    for (const { x, z, level } of blocks) {
      const label = `${name} ${x},${z},${level}`;
      assert.ok(x >= 0 && x < FLOOR_SIZE && z >= 0 && z < FLOOR_SIZE, label);
      assert.ok(level === 0 || keys.has(`${x},${z},${level - 1}`), `${label} floats`);
    }
  }
});

test('one block adds a roof and four walls to the ground', () => {
  const { floors, walls } = surfacesOf([block(3, 4)]);
  assert.equal(floors.length, 65);
  assert.ok(floors.slice(0, 64).every(({ level }) => level === 0));
  assert.deepEqual(floors[64], { x: 3, z: 4, level: 1, tile: tileNames.indexOf('stone') });
  assert.deepEqual(walls.map(({ face }) => face).sort(), ['+x', '+z', '-x', '-z']);
  assert.ok(walls.every((w) => w.x === 3 && w.z === 4 && w.level === 0 && w.wall === 'brick'));
});

test('surfaces between touching blocks are left out', () => {
  const beside = surfacesOf([block(3, 4), block(4, 4)]);
  assert.equal(beside.walls.length, 6);
  assert.equal(beside.floors.length, 66);

  const stacked = surfacesOf([block(3, 4), block(3, 4, 1)]);
  assert.equal(stacked.walls.length, 8);
  assert.equal(stacked.floors.length, 65);
  assert.equal(stacked.floors[64].level, 2);
});

test('sceneSurfaces rejects an unknown roof', () => {
  assert.throws(() => surfacesOf([{ ...block(3, 4), roof: 'thatch' }]), /unknown roof tile: thatch/);
});

// --- origins -----------------------------------------------------------

test('cellOrigin rises 12 pixels per level', () => {
  for (const { view, cameraView, label } of snappedViews()) {
    const { rect } = viewCell(manifest, 'stone', view.azimuth);
    const ground = cellOrigin(cameraView, rect, 3, 4);
    const raised = cellOrigin(cameraView, rect, 3, 4, 1);
    assert.deepEqual(cellOrigin(cameraView, rect, 3, 4, 0), ground, label);
    assert.ok(Math.abs(raised.x - ground.x) < 1e-3, label);
    assert.ok(Math.abs(ground.y - raised.y - 12) < 1e-3, label);
  }
});

test('wall cells sit against their roof cell', () => {
  const expected = { front: [0, 7], left: [0, 5], right: [10, 5] };
  for (const { view, cameraView, label } of snappedViews()) {
    const { rect } = viewCell(manifest, 'stone', view.azimuth);
    const roof = cellOrigin(cameraView, rect, 3, 4, 1);
    for (const face of Object.keys(WALL_FACES)) {
      const cell = wallCell(face, view.azimuth);
      if (cell === null) continue;
      const wall = wallOrigin(cameraView, { x: 3, z: 4, level: 0, face }, cell);
      const [dx, dy] = expected[cell];
      assert.ok(Math.abs(wall.x - roof.x - dx) < 1e-3, `${label} ${face} x`);
      assert.ok(Math.abs(wall.y - roof.y - dy) < 1e-3, `${label} ${face} y`);
    }
  }
});

// --- composeScene ------------------------------------------------------

test('the floor scene equals composeFloor', () => {
  const surfaces = surfacesOf(blocksOf('floor'));
  for (const { cameraView, label } of snappedViews()) {
    assertSameImage(
      compose(surfaces, cameraView),
      composeFloor({ manifest, sheets, tileNames, layout, cameraView }),
      label,
    );
  }
});

test('composeScene matches a CPU depth-buffer renderer at every pixel', () => {
  for (const { name, blocks } of SCENES) {
    const surfaces = surfacesOf(blocks);
    for (const { cameraView, label } of snappedViews()) {
      assertSameImage(
        compose(surfaces, cameraView), shadeScene(surfaces, cameraView), `${name} ${label}`,
      );
    }
  }
});

test('reversing the depth test breaks every view', () => {
  for (const name of ['block', 'building']) {
    const surfaces = surfacesOf(blocksOf(name));
    for (const { cameraView, label } of snappedViews()) {
      const reversed = shadeScene(surfaces, cameraView, (depth, best) => depth < best);
      const { count } = countDifferences(compose(surfaces, cameraView), reversed);
      assert.ok(count > 0, `${name} ${label}`);
    }
  }
});

test('composeScene clips a building at the edge of the buffer', () => {
  const surfaces = surfacesOf(blocksOf('building'));
  for (const target of [[-1, 0, -1], [9, 0, 9]]) {
    for (const view of VIEWS) {
      const { cameraView } = placeCamera(view, target);
      assertSameImage(
        compose(surfaces, cameraView), shadeScene(surfaces, cameraView), `${view.azimuth}`,
      );
    }
  }
});
