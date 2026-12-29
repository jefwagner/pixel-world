// Tests for the scene helpers. Run with: node --test tests/scene.test.mjs

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { PATTERNS, WALL_PATTERNS, buildTileset } from '../tools/tileset.mjs';
import {
  INSTANCE_FLOATS, cellOrigin, floorInstances, tileRects,
} from '../www/floor.mjs';
import {
  BUFFER_WIDTH, BUFFER_HEIGHT, VIEWS, createCamera, placeCamera,
} from '../www/projection.mjs';
import { composeScene, sceneSurfaces } from '../www/scene.mjs';
import { diffRgb, summarise } from '../www/snapshotPixels.mjs';
import {
  sceneParams, tileNames as namesOf, validateManifest, viewCell, viewNameForAzimuth,
  wallNames as wallNamesOf,
} from '../www/tiles.mjs';
import {
  LEVEL_HEIGHT, WALL_FACES, WALL_INSTANCE_FLOATS,
  wallCell, wallCells, wallInstances, wallOrigin,
} from '../www/walls.mjs';
import { parseWorld } from '../www/world.mjs';
import { readWorld, resolveFromWorlds, worldFiles } from './worldFiles.mjs';

const { manifest, sheets } = buildTileset('basic', PATTERNS, WALL_PATTERNS);
const tileNames = namesOf(manifest);
const wallNames = wallNamesOf(manifest);
const worldNames = Object.keys(worldFiles);
const worldOf = (name) => readWorld(name, manifest);
const layout = worldOf('floor');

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

const surfacesOf = (blocks) => sceneSurfaces(blocks, layout, tileNames);
const compose = (surfaces, cameraView) => composeScene({
  manifest, sheets, tileNames, surfaces, cameraView,
});
const surfacesOfWorld = (name) => {
  const world = worldOf(name);
  return sceneSurfaces(world.blocks, world, tileNames);
};
const block = (x, z, level = 0) => ({ x, z, level, wall: 'brick', roof: 'stone' });

// A CPU version of the scene pass with a depth buffer, reading the same buffers
// as the GPU. Each surface is a real quad: a corner, and two edges a and b.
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
  const floors = floorInstances(surfaces.floors);
  for (let i = 0; i < floors.length; i += INSTANCE_FLOATS) {
    const [x, height, z, tile] = floors.subarray(i, i + INSTANCE_FLOATS);
    const [u0, v0, u1, v1] = rects.subarray(tile * 4, tile * 4 + 4);
    drawQuad([x, height, z], [1, 0, 0], [0, 0, 1], tileSheet, (alongX, alongZ) => {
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

  const cells = wallCells(manifest, wallNames, cameraView.azimuth);
  const walls = wallInstances(surfaces.walls, wallNames);
  for (let i = 0; i < walls.length; i += WALL_INSTANCE_FLOATS) {
    const [x, y, z, rightX, rightZ, index] = walls.subarray(i, i + WALL_INSTANCE_FLOATS);
    const [
      m00, m01, m10, m11, offsetX, offsetY, width, height, u0, v0, u1, v1,
    ] = cells.subarray(index * 12, index * 12 + 12);
    if (width === 0) continue; // the GPU culls these as back faces
    drawQuad([x, y, z], [rightX, 0, rightZ], [0, -LEVEL_HEIGHT, 0], sheets.walls, (s, t) => {
      const cellU = (m00 * s + m01 * t + offsetX) / width;
      const cellV = (m10 * s + m11 * t + offsetY) / height;
      return [
        Math.floor((u0 + (u1 - u0) * cellU) * sheets.walls.width),
        Math.floor((v0 + (v1 - v0) * cellV) * sheets.walls.height),
      ];
    });
  }
  return { width: BUFFER_WIDTH, height: BUFFER_HEIGHT, data };
}

const countDifferences = (a, b) => diffRgb(a.data, b.data, BUFFER_WIDTH);

function assertSameImage(actual, expected, label) {
  assert.deepEqual(countDifferences(actual, expected), { count: 0, first: null }, label);
}

// --- scenes and surfaces -----------------------------------------------

test('every world file is valid and uses the basic tileset', () => {
  const basic = new URL('../www/assets/basic/basic.json', import.meta.url);
  const committed = validateManifest(JSON.parse(readFileSync(basic, 'utf8')));
  for (const name of ['floor', 'block', 'building', 'village']) assert.ok(worldFiles[name], name);
  for (const name of worldNames) {
    const world = readWorld(name, committed);
    assert.equal(world.name, name);
    assert.equal(resolveFromWorlds(world.tileset), basic.href, name);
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

test('the ground can be any rectangle', () => {
  const wide = { name: 'wide', width: 3, depth: 4, tiles: Array.from({ length: 12 }, (_, i) => i) };
  const { floors } = sceneSurfaces([], wide, tileNames);
  assert.deepEqual(floors[7], { x: 1, z: 2, level: 0, tile: 7 });
  const expected = [0, 1, 2, 3].flatMap((z) => [0, 1, 2].map((x) => [x, z]));
  assert.deepEqual(floors.map(({ x, z }) => [x, z]), expected);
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

test('composeScene matches a CPU depth-buffer renderer at every pixel', () => {
  for (const name of worldNames) {
    const surfaces = surfacesOfWorld(name);
    for (const { cameraView, label } of snappedViews()) {
      assertSameImage(
        compose(surfaces, cameraView), shadeScene(surfaces, cameraView), `${name} ${label}`,
      );
    }
  }
});

test('reversing the depth test breaks every view', () => {
  for (const name of ['block', 'building']) {
    const surfaces = surfacesOfWorld(name);
    for (const { cameraView, label } of snappedViews()) {
      const reversed = shadeScene(surfaces, cameraView, (depth, best) => depth < best);
      const { count } = countDifferences(compose(surfaces, cameraView), reversed);
      assert.ok(count > 0, `${name} ${label}`);
    }
  }
});

test('composeScene clips a building at the edge of the buffer', () => {
  const surfaces = surfacesOfWorld('building');
  for (const target of [[-1, 0, -1], [9, 0, 9]]) {
    for (const view of VIEWS) {
      const { cameraView } = placeCamera(view, target);
      assertSameImage(
        compose(surfaces, cameraView), shadeScene(surfaces, cameraView), `${view.azimuth}`,
      );
    }
  }
});

test('blocks with nothing under them match the depth-buffer renderer', () => {
  const world = parseWorld({
    version: 1,
    name: 'bridge',
    tileset: 'basic.json',
    legend: { g: { top: 'grass' }, h: { top: 'stone', wall: 'brick' } },
    terrain: { tiles: new Array(8).fill('gggggggg') },
    buildings: [
      { x: 3, y: 0, z: 1, block: 'h', height: [[24]] },
      { x: 3, y: 0, z: 5, block: 'h', height: [[24]] },
      { x: 3, y: 24, z: 1, block: 'h', height: [[12, 12, 12, 12, 12]] }, // the deck
      { x: 5, y: 36, z: 3, block: 'h', height: [[12]] }, // floating
    ],
  }, manifest);
  const surfaces = sceneSurfaces(world.blocks, world, tileNames);
  for (const { cameraView, label } of snappedViews()) {
    assertSameImage(compose(surfaces, cameraView), shadeScene(surfaces, cameraView), label);
  }
});

test('a world that is not square matches the depth-buffer renderer', () => {
  const world = parseWorld({
    version: 1,
    name: 'long',
    tileset: 'basic.json',
    legend: { g: { top: 'grass' }, d: { top: 'dirt' }, h: { top: 'stone', wall: 'brick' } },
    terrain: { tiles: ['ggggggggd', 'ggggggggg', 'gggdddggg', 'ggggggggg', 'dgggggggg'] },
    buildings: [{ x: 1, y: 0, z: 5, block: 'h', height: [[24, 12], [24, 0]] }],
  }, manifest);
  const surfaces = sceneSurfaces(world.blocks, world, tileNames);
  // Both renderers draw these surfaces, so check where the ground is first.
  const ground = surfaces.floors.filter(({ level }) => level === 0);
  assert.equal(ground.length, 45);
  assert.equal(Math.max(...ground.map(({ x }) => x)), 4);
  assert.equal(Math.max(...ground.map(({ z }) => z)), 8);
  for (const { cameraView, label } of snappedViews()) {
    assertSameImage(compose(surfaces, cameraView), shadeScene(surfaces, cameraView), label);
  }
});

// The full-buffer hashes in notes/snapshot-baselines.md, in the order of VIEWS.
// A deliberate change to the picture must update both.
const BASELINES = {
  floor: [
    '0ad55829', '855f4250', 'b34e9429', 'e2d7a4ae', '1c3821c9', '0367bc30', 'b1508f89', '05f2575e',
  ],
  block: [
    '712c7dd5', 'bdadeece', 'edae6d45', '08ac3b81', 'bf00db6d', '86bc2366', '31e9a405', '9a11d706',
  ],
  village: [
    '39bd575d', 'f377943f', '9ba6b0a5', 'f593fb9f', '20b553a9', 'dcd042ee', 'efde42c5', 'a709f2c0',
  ],
  building: [
    '51875025', 'd33607f3', 'd7b64645', '5b130bca', '2149507d', 'f19e8435', 'eb5996e5', 'e24b374b',
  ],
};

test('the recorded baselines have not changed', () => {
  for (const [name, hashes] of Object.entries(BASELINES)) {
    const { width, depth } = worldOf(name);
    const surfaces = surfacesOfWorld(name);
    const actual = VIEWS.map((view) => {
      const { cameraView } = placeCamera(view, [width / 2, 0, depth / 2]);
      return summarise({ ...compose(surfaces, cameraView), format: 'rgba8unorm' }).hash;
    });
    assert.deepEqual(actual, hashes, name);
  }
});
