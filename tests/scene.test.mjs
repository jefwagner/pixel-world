// Tests for the scene helpers. Run with: node --test tests/scene.test.mjs

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { SPRITES } from '../tools/spriteArt.mjs';
import {
  PATTERNS, ROOF_PATTERNS, WALL_PATTERNS, buildTileset,
} from '../tools/tileset.mjs';
import {
  INSTANCE_FLOATS, cellOrigin, floorInstances, tileRects,
} from '../www/floor.mjs';
import {
  BUFFER_WIDTH, BUFFER_HEIGHT, CROP_ORIGIN_X, CROP_ORIGIN_Y, SCREEN_WIDTH, SCREEN_HEIGHT, VIEWS,
  createCamera, placeCamera,
} from '../www/projection.mjs';
import { nearestRoofTexel, roofCell, roofCells, roofInstances } from '../www/roofs.mjs';
import { composeScene, sceneSurfaces } from '../www/scene.mjs';
import { diffRgb, summarise } from '../www/snapshotPixels.mjs';
import {
  SPRITE_INSTANCE_FLOATS, SPRITE_ORDER_STEP,
  aimAtObject, followCamera, projectFeet, spriteCells, spriteInstances, spriteOrigin, spritePicture,
} from '../www/sprites.mjs';
import {
  nearestFloorTexel, roofNames as roofNamesOf, sceneParams, spriteNames as spriteNamesOf, tileNames as namesOf, validateManifest, viewCell, viewNameForAzimuth,
  wallNames as wallNamesOf,
} from '../www/tiles.mjs';
import {
  LEVEL_HEIGHT, WALL_FACES, WALL_INSTANCE_FLOATS, nearestWallTexel,
  wallCell, wallCells, wallInstances, wallOrigin,
} from '../www/walls.mjs';
import { hasSwitched, turnCamera } from '../www/turning.mjs';
import { parseWorld } from '../www/world.mjs';
import { readWorld, resolveFromWorlds, worldFiles } from './worldFiles.mjs';

const { manifest, sheets } = buildTileset('basic', PATTERNS, WALL_PATTERNS, SPRITES, ROOF_PATTERNS);
const tileNames = namesOf(manifest);
const wallNames = wallNamesOf(manifest);
const roofNames = roofNamesOf(manifest);
const spriteNames = spriteNamesOf(manifest);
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
  return sceneSurfaces(world.blocks, world, tileNames, world.slopes);
};
// The frame composeScene() predicts for a world with its objects.
const composeWorld = (world, cameraView, objects = world.objects, clock = 0) => composeScene({
  manifest,
  sheets,
  tileNames,
  surfaces: sceneSurfaces(world.blocks, world, tileNames, world.slopes),
  cameraView,
  blocks: world.blocks,
  objects,
  clock,
});
const block = (x, z, level = 0) => ({ x, z, level, wall: 'brick', roof: 'stone' });

// A CPU version of the scene pass with a depth buffer, reading the same buffers
// as the GPU. Each surface is a real quad: a corner, and two edges a and b.
//
// objects are drawn as sprites, at the time of clock. isUpright = false gives a whole
// sprite the depth of its feet, which is wrong.
//
// In a turn, cellsFrom is the view whose cells are used, and otherView the one
// that supplies the walls it can't see. picturesFrom is the view for the sprites.
// turning moves samples to filled texels. onTopOf is a picture to draw over, and
// only pixels that have switched by that share of the turn are drawn.
// empty.count adds up the pixels that took an empty texel from a floor or wall,
// and stray.count the ones that took a texel from outside a roof's cell.
function shadeScene(
  surfaces, cameraView, isNearer = (depth, best) => depth > best,
  {
    objects = [], isUpright = true, clock = 0,
    cellsFrom = cameraView.azimuth, otherView = cellsFrom, picturesFrom = cellsFrom,
    turning = false, onTopOf = null, switched = 1,
    empty = { count: 0 }, stray = { count: 0 },
  } = {},
) {
  const C = createCamera(cameraView);
  const project = ([x, y, z]) => [
    (C[0] * x + C[4] * y + C[8] * z + C[12] + 1) / 2 * BUFFER_WIDTH,
    (1 - (C[1] * x + C[5] * y + C[9] * z + C[13])) / 2 * BUFFER_HEIGHT,
    C[2] * x + C[6] * y + C[10] * z + C[14],
  ];
  const data = new Uint8Array(BUFFER_WIDTH * BUFFER_HEIGHT * 4);
  for (let i = 3; i < data.length; i += 4) data[i] = 255;
  if (onTopOf) data.set(onTopOf.data);
  const depths = new Array(BUFFER_WIDTH * BUFFER_HEIGHT).fill(null);

  // isInside(s, t) can cut a quad down to a triangle.
  const drawQuad = (corner, edgeA, edgeB, sheet, texelAt, isInside = () => true) => {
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
        if (s <= 0 || s >= 1 || t <= 0 || t >= 1 || !isInside(s, t)) continue;
        if (!hasSwitched(x, y, switched)) continue;

        const at = y * BUFFER_WIDTH + x;
        const depth = o[2] + s * a[2] + t * b[2];
        if (depths[at] !== null && !isNearer(depth, depths[at])) continue;
        depths[at] = depth;
        const [texelX, texelY] = texelAt(s, t);
        const from = (texelY * sheet.width + texelX) * 4;
        if (sheet.data[from + 3] !== 255) empty.count++;
        data.set(sheet.data.subarray(from, from + 4), at * 4);
      }
    }
  };

  const p = sceneParams(cellsFrom);
  const rects = tileRects(manifest, tileNames, cellsFrom);
  const tileSheet = p[8] > 0.5 ? sheets.diagonal : sheets.cardinal;
  const floors = floorInstances(surfaces.floors);
  for (let i = 0; i < floors.length; i += INSTANCE_FLOATS) {
    const [x, height, z, tile] = floors.subarray(i, i + INSTANCE_FLOATS);
    const [u0, v0, u1, v1] = rects.subarray(tile * 4, tile * 4 + 4);
    drawQuad([x, height, z], [1, 0, 0], [0, 0, 1], tileSheet, (alongX, alongZ) => {
      const u = 1 - alongZ;
      const v = 1 - alongX;
      let cell = { x: p[0] * u + p[1] * v + p[4], y: p[2] * u + p[3] * v + p[5] };
      if (turning) cell = nearestFloorTexel(p[8] > 0.5 ? 'diagonal' : 'cardinal', cell.x, cell.y);
      const cellU = cell.x / p[6];
      const cellV = cell.y / p[7];
      return [
        Math.floor((u0 + (u1 - u0) * cellU) * tileSheet.width),
        Math.floor((v0 + (v1 - v0) * cellV) * tileSheet.height),
      ];
    });
  }

  const cells = wallCells(manifest, wallNames, cellsFrom, otherView);
  const { walls: wholeWalls, gables = [], slopes = [] } = surfaces;
  const walls = wallInstances([...wholeWalls, ...gables], wallNames);
  // A gable is the triangle below a line from its tall side's top.
  const cuts = {
    left: (s, t) => t > s,
    right: (s, t) => t > 1 - s,
  };
  for (let i = 0; i < walls.length; i += WALL_INSTANCE_FLOATS) {
    const [x, y, z, rightX, rightZ, index] = walls.subarray(i, i + WALL_INSTANCE_FLOATS);
    const [
      m00, m01, m10, m11, offsetX, offsetY, width, height, u0, v0, u1, v1,
    ] = cells.subarray(index * 12, index * 12 + 12);
    if (width === 0) continue; // the GPU culls these as back faces
    drawQuad([x, y, z], [rightX, 0, rightZ], [0, -LEVEL_HEIGHT, 0], sheets.walls, (s, t) => {
      let cell = { x: m00 * s + m01 * t + offsetX, y: m10 * s + m11 * t + offsetY };
      if (turning) {
        const name = m10 === 0 ? 'front' : m10 > 0 ? 'left' : 'right';
        cell = nearestWallTexel(name, cell.x, cell.y);
      }
      const cellU = cell.x / width;
      const cellV = cell.y / height;
      return [
        Math.floor((u0 + (u1 - u0) * cellU) * sheets.walls.width),
        Math.floor((v0 + (v1 - v0) * cellV) * sheets.walls.height),
      ];
    }, cuts[gables[i / WALL_INSTANCE_FLOATS - wholeWalls.length]?.tall]);
  }

  // Slopes have the same layout as walls, but lean out towards their low edge.
  const slopeCells = roofCells(manifest, roofNames, cellsFrom, otherView);
  const roofs = roofInstances(slopes, roofNames);
  for (let i = 0; i < roofs.length; i += WALL_INSTANCE_FLOATS) {
    const [x, y, z, rightX, rightZ, index] = roofs.subarray(i, i + WALL_INSTANCE_FLOATS);
    const [
      m00, m01, m10, m11, offsetX, offsetY, width, height, u0, v0, u1, v1,
    ] = slopeCells.subarray(index * 12, index * 12 + 12);
    if (width === 0) continue;
    drawQuad([x, y, z], [rightX, 0, rightZ], [-rightZ, -LEVEL_HEIGHT, rightX], sheets.roofs, (s, t) => {
      let cell = { x: m00 * s + m01 * t + offsetX, y: m10 * s + m11 * t + offsetY };
      if (turning) {
        const { uphill } = slopes[i / WALL_INSTANCE_FLOATS];
        cell = nearestRoofTexel(
          roofCell(uphill, cellsFrom) ?? roofCell(uphill, otherView), cell.x, cell.y,
        );
      }
      if (cell.x < 0 || cell.y < 0 || cell.x >= width || cell.y >= height) {
        stray.count++;
        return [0, 0];
      }
      const cellU = cell.x / width;
      const cellV = cell.y / height;
      return [
        Math.floor((u0 + (u1 - u0) * cellU) * sheets.roofs.width),
        Math.floor((v0 + (v1 - v0) * cellV) * sheets.roofs.height),
      ];
    });
  }

  // Sprites: the feet are projected, and the quad is moved to whole pixels.
  const sheet = sheets.sprites;
  const pictures = spriteCells(manifest, spriteNames, picturesFrom, clock);
  const instances = spriteInstances(objects, spriteNames);
  const snap = (value) => Math.round(value - 1 / 256);
  for (let i = 0; i < instances.length; i += SPRITE_INSTANCE_FLOATS) {
    const [x, y, z, index, steps] = instances.subarray(i, i + SPRITE_INSTANCE_FLOATS);
    const [u0, v0, u1, v1, width, height] = pictures.subarray(index * 8, index * 8 + 6);
    const feet = project([x, y, z]);
    const left = snap(feet[0] - width / 2);
    const bottom = snap(feet[1]);
    const depthPerPixel = isUpright ? C[6] * LEVEL_HEIGHT / 12 : 0;
    for (let row = 0; row < height; row++) {
      for (let column = 0; column < width; column++) {
        const px = left + column;
        const py = bottom - height + row;
        if (px < 0 || py < 0 || px >= BUFFER_WIDTH || py >= BUFFER_HEIGHT) continue;
        if (!hasSwitched(px, py, switched)) continue;
        const texelX = Math.floor((u0 + (u1 - u0) * (column + 0.5) / width) * sheet.width);
        const texelY = Math.floor((v0 + (v1 - v0) * (row + 0.5) / height) * sheet.height);
        const from = (texelY * sheet.width + texelX) * 4;
        if (sheet.data[from + 3] === 0) continue;

        const at = py * BUFFER_WIDTH + px;
        const depth = feet[2] + steps * SPRITE_ORDER_STEP + (height - row - 0.5) * depthPerPixel;
        if (depths[at] !== null && !isNearer(depth, depths[at])) continue;
        depths[at] = depth;
        data.set(sheet.data.subarray(from, from + 4), at * 4);
      }
    }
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

// --- slopes ------------------------------------------------------------

const slope = (x, z, uphill, level = 1) => (
  { x, z, level, uphill, wall: 'brick', roof: 'slate' }
);
const surfacesWith = (blocks, slopes) => sceneSurfaces(blocks, layout, tileNames, slopes);

test('one slope has a tall back and two gables, and no flat top', () => {
  const sides = { // uphill to the gables' faces, by which side is tall
    '+x': { left: '-z', right: '+z' },
    '+z': { left: '+x', right: '-x' },
    '-x': { left: '+z', right: '-z' },
    '-z': { left: '-x', right: '+x' },
  };
  for (const [uphill, { left, right }] of Object.entries(sides)) {
    const made = slope(3, 4, uphill);
    const { floors, walls, slopes, gables } = surfacesWith([block(3, 4)], [made]);
    assert.deepEqual(slopes, [made]);
    assert.equal(floors.filter(({ level }) => level > 0).length, 0, uphill);
    assert.deepEqual(
      walls.filter(({ level }) => level === 1), [{ x: 3, z: 4, level: 1, face: uphill, wall: 'brick' }],
    );
    assert.equal(walls.length, 5, uphill);
    const gable = (face, tall) => ({ x: 3, z: 4, level: 1, face, wall: 'brick', tall });
    const byTall = (a, b) => a.tall.localeCompare(b.tall);
    assert.deepEqual([...gables].sort(byTall), [gable(left, 'left'), gable(right, 'right')], uphill);
  }
});

test('a house has gables at its ends and no walls inside its roof', () => {
  const tiles = [3, 4].flatMap((x) => [2, 3, 4].map((z) => [x, z]));
  const blocks = tiles.map(([x, z]) => block(x, z));
  const roofOf = (near, far) => (
    surfacesWith(blocks, tiles.map(([x, z]) => slope(x, z, x === 3 ? near : far)))
  );
  const inRoof = ({ walls }) => walls.filter(({ level }) => level === 1);

  const house = roofOf('+x', '-x');
  assert.equal(house.slopes.length, 6);
  assert.deepEqual(inRoof(house), []);
  assert.deepEqual(
    house.gables.map(({ x, z, face }) => `${x},${z} ${face}`).sort(),
    ['3,2 -z', '3,4 +z', '4,2 -z', '4,4 +z'],
  );

  // A valley: the tall backs are on the outside.
  const valley = roofOf('-x', '+x');
  assert.equal(valley.gables.length, 4);
  assert.deepEqual(
    inRoof(valley).map(({ x, z, face }) => `${x},${z} ${face}`).sort(),
    ['3,2 -x', '3,3 -x', '3,4 -x', '4,2 +x', '4,3 +x', '4,4 +x'],
  );
});

test('a surface is left out only if solid things cover all of it', () => {
  let seed = 11;
  const random = () => {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return seed / 2147483648;
  };
  const DIRECTIONS = Object.keys(WALL_FACES);
  const STEPS = 6;
  let leftOut = 0;

  for (let world = 0; world < 200; world++) {
    const blocks = [];
    const slopes = [];
    const at = new Map();
    for (let i = 0; i < 27; i++) {
      const [x, z, level] = [i % 3, Math.floor(i / 3) % 3, Math.floor(i / 9)];
      const kind = random();
      if (kind > 0.7) continue;
      const made = kind < 0.35 ? block(x, z, level)
        : slope(x, z, DIRECTIONS[Math.floor(random() * 4)], level);
      (made.uphill ? slopes : blocks).push(made);
      at.set(`${x},${z},${level}`, made);
    }

    // How high a slope is at a point of its tile, from 0 to 1.
    const rise = ({ uphill }, x, z) => {
      const [nx, nz] = WALL_FACES[uphill].normal;
      const along = nx * x + nz * z;
      return along < 0 ? along + 1 : along;
    };
    const isSolid = (x, y, z) => {
      const [i, j, k] = [x, y, z].map(Math.floor);
      const found = at.get(`${i},${k},${j}`);
      return Boolean(found) && (!found.uphill || y - j < rise(found, x - i, z - k));
    };
    // Look just outside a surface at a grid of points; s and t are in (0, 1).
    const shows = (pointAt) => {
      for (let i = 0; i < STEPS; i++) {
        for (let j = 0; j < STEPS; j++) {
          const point = pointAt((i + 0.5) / STEPS, (j + 0.25) / STEPS);
          if (point && !isSolid(...point)) return true;
        }
      }
      return false;
    };

    const expected = [];
    const consider = (name, pointAt) => {
      if (shows(pointAt)) expected.push(name);
      else leftOut++;
    };
    for (const { x, z, level, uphill } of at.values()) {
      const place = `${x},${z},${level}`;
      if (uphill) expected.push(`slope ${place}`);
      else consider(`top ${place}`, (s, t) => [x + s, level + 1.001, z + t]);
      for (const [face, { normal, origin, right }] of Object.entries(WALL_FACES)) {
        const outside = (s, t) => [
          x + origin[0] + right[0] * s + normal[0] * 0.001,
          level + 1 - t,
          z + origin[1] + right[1] * s + normal[1] * 0.001,
        ];
        const slant = uphill
          && right[0] * WALL_FACES[uphill].normal[0] + right[1] * WALL_FACES[uphill].normal[1];
        if (!uphill || face === uphill) consider(`wall ${place} ${face}`, outside);
        else if (slant !== 0) {
          const tall = slant > 0 ? 'right' : 'left';
          consider(`gable ${place} ${face} ${tall}`, (s, t) => (
            1 - t < (slant > 0 ? s : 1 - s) ? outside(s, t) : null
          ));
        }
      }
    }

    const { floors, walls, slopes: kept, gables } = surfacesWith(blocks, slopes);
    const placeOf = ({ x, z, level }) => `${x},${z},${level}`;
    const found = [
      ...floors.filter(({ level }) => level > 0)
        .map((floor) => `top ${placeOf({ ...floor, level: floor.level - 1 })}`),
      ...walls.map((wall) => `wall ${placeOf(wall)} ${wall.face}`),
      ...kept.map((made) => `slope ${placeOf(made)}`),
      ...gables.map((gable) => `gable ${placeOf(gable)} ${gable.face} ${gable.tall}`),
    ];
    assert.deepEqual(found.sort(), expected.sort(), `world ${world}`);
  }
  assert.ok(leftOut > 1000, `${leftOut} left out`);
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
    const world = worldOf(name);
    const surfaces = surfacesOfWorld(name);
    for (const { cameraView, label } of snappedViews()) {
      const shaded = shadeScene(surfaces, cameraView, undefined, { objects: world.objects });
      assertSameImage(composeWorld(world, cameraView), shaded, `${name} ${label}`);
    }
  }
});

test('the village matches at other times too, and looks different', () => {
  const world = worldOf('village');
  const surfaces = surfacesOfWorld('village');
  const { objects } = world;
  for (const clock of [0.3, 0.6]) {
    for (const { cameraView, label } of snappedViews()) {
      const composed = composeWorld(world, cameraView, objects, clock);
      const shaded = shadeScene(surfaces, cameraView, undefined, { objects, clock });
      assertSameImage(composed, shaded, `${clock} ${label}`);
      const { count } = countDifferences(composed, composeWorld(world, cameraView));
      assert.ok(count > 0, `${clock} ${label} moves`);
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
  const surfaces = sceneSurfaces(world.blocks, world, tileNames, world.slopes);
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
  const surfaces = sceneSurfaces(world.blocks, world, tileNames, world.slopes);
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
    'ee6924c0', '19b1aef0', 'c6bd6f42', 'f6bd7d37', '9f154795', '399e75ef', '0d400702', 'cf41c4a6',
  ],
  building: [
    '51875025', 'd33607f3', 'd7b64645', '5b130bca', '2149507d', 'f19e8435', 'eb5996e5', 'e24b374b',
  ],
};

test('while the hero walks, the picture only moves by whole pixels', () => {
  const world = worldOf('village');
  for (const view of VIEWS) {
    // The visible window, and where a fixed point of the world is in it.
    const see = (step) => {
      const object = {
        sprite: 'hero', x: 8.13 + step * 0.05, y: 0, z: 5.37 + step * 0.03, facing: 0,
      };
      const { cameraView, cropOffset } = followCamera(view, object, manifest);
      const [left, top] = [CROP_ORIGIN_X + cropOffset.x, CROP_ORIGIN_Y + cropOffset.y];
      const point = projectFeet(cameraView, { x: 8, y: 0, z: 5 });
      const { data } = composeWorld(world, cameraView, []);
      const texel = (x, y) => {
        const at = ((top + y) * BUFFER_WIDTH + left + x) * 4;
        return data[at] << 16 | data[at + 1] << 8 | data[at + 2];
      };
      return { x: point.x - left, y: point.y - top, texel };
    };

    const from = see(0);
    let moved = 0;
    for (const step of [1, 2, 3, 7, 20]) {
      const to = see(step);
      const [dx, dy] = [Math.round(to.x - from.x), Math.round(to.y - from.y)];
      assert.ok(Math.hypot(to.x - from.x - dx, to.y - from.y - dy) < 1e-3, 'whole pixels');
      moved += Math.abs(dx) + Math.abs(dy);
      for (let y = Math.max(0, dy); y < SCREEN_HEIGHT + Math.min(0, dy); y++) {
        for (let x = Math.max(0, dx); x < SCREEN_WIDTH + Math.min(0, dx); x++) {
          if (to.texel(x, y) !== from.texel(x - dx, y - dy)) {
            assert.fail(`${view.azimuth} step ${step} at ${x},${y}`);
          }
        }
      }
    }
    assert.ok(moved > 0, `${view.azimuth} never moved`);
  }
});

// Each world as it looks when it's first shown: from the player, or the centre.
test('the recorded baselines have not changed', () => {
  for (const [name, hashes] of Object.entries(BASELINES)) {
    const world = worldOf(name);
    const actual = VIEWS.map((view) => {
      const { cameraView } = world.player === null
        ? placeCamera(view, [world.width / 2, 0, world.depth / 2])
        : followCamera(view, world.objects[world.player], manifest);
      return summarise({ ...composeWorld(world, cameraView), format: 'rgba8unorm' }).hash;
    });
    assert.deepEqual(actual, hashes, name);
  }
});

// --- sprites -----------------------------------------------------------

const field = (objects, buildings = []) => parseWorld({
  version: 1,
  name: 'field',
  tileset: 'basic.json',
  legend: { g: { top: 'grass' }, h: { top: 'stone', wall: 'brick' } },
  terrain: { tiles: new Array(8).fill('gggggggg') },
  buildings,
  objects,
}, manifest);

// The awkward cases, around a gate and a house.
const stagedWorld = () => field([
  { sprite: 'hero', x: 3.5, y: 0, z: 2.5, facing: 'S' }, // under the gate
  { sprite: 'hero', x: 3.5, y: 36, z: 2.25, facing: 'E' }, // on top of it
  { sprite: 'hero', x: 4.2, y: 0, z: 1.5, facing: 'S' }, // close to a pillar, on its far side
  { sprite: 'hero', x: 3.5, y: 0, z: 5.2, facing: 'W' }, // close beside the other pillar
  { sprite: 'hero', x: 2, y: 0, z: 1, facing: 'N' }, // exactly in the plane of its faces
  { sprite: 'bush', x: 4, y: 0, z: 4.5 }, // exactly in the plane of a wall
  { sprite: 'hero', x: 5.95, y: 0, z: 5.5, facing: 'W' }, // against the house
  { sprite: 'hero', x: 6.5, y: 0, z: 4.9, facing: 'N' },
  { sprite: 'tree', x: 5.6, y: 0, z: 6.5 }, // the tree sticks into the house
  { sprite: 'bush', x: 7.2, y: 0, z: 5.3 }, // partly inside the house
  { sprite: 'tree', x: 1.5, y: 0, z: 4.5 }, // three that overlap each other
  { sprite: 'tree', x: 1.5, y: 0, z: 5.25 },
  { sprite: 'hero', x: 1.1, y: 0, z: 4.8, facing: 'SE' },
  { sprite: 'tree', x: 0, y: 0, z: 0 }, // over the edge of the map
  { sprite: 'bush', x: 7.99, y: 5, z: 7.99 },
], [
  { x: 3, y: 0, z: 1, block: 'h', height: [[24, 0, 0, 24]] },
  { x: 3, y: 24, z: 1, block: 'h', height: [[12, 12, 12, 12]] },
  { x: 6, y: 0, z: 5, block: 'h', height: [[12, 24], [24, 24]] },
]);

test('a sprite in the open is copied unchanged', () => {
  const world = field([{ sprite: 'hero', x: 4.3, y: 0, z: 3.8, facing: 'S' }]);
  const [object] = world.objects;
  for (const { view, cameraView, label } of snappedViews()) {
    const frame = composeWorld(world, cameraView);
    const ground = composeWorld(world, cameraView, []);
    const rect = spritePicture(manifest, object, view.azimuth);
    const origin = spriteOrigin(cameraView, object, rect);
    for (let y = -1; y <= rect.height; y++) {
      for (let x = -1; x <= rect.width; x++) {
        const isInside = x >= 0 && y >= 0 && x < rect.width && y < rect.height;
        const from = ((rect.y + y) * sheets.sprites.width + rect.x + x) * 4;
        const at = ((origin.y + y) * BUFFER_WIDTH + origin.x + x) * 4;
        const isOpaque = isInside && sheets.sprites.data[from + 3] === 255;
        const expected = isOpaque
          ? sheets.sprites.data.subarray(from, from + 4) : ground.data.subarray(at, at + 4);
        assert.deepEqual([...frame.data.subarray(at, at + 4)], [...expected], `${label} ${x},${y}`);
      }
    }
  }
});

test('awkwardly placed sprites match the depth-buffer renderer', () => {
  const world = stagedWorld();
  const surfaces = sceneSurfaces(world.blocks, world, tileNames, world.slopes);
  for (const { cameraView, label } of snappedViews()) {
    const shaded = shadeScene(surfaces, cameraView, undefined, { objects: world.objects });
    assertSameImage(composeWorld(world, cameraView), shaded, label);
  }
});

test('sprites at random places in the village match too', () => {
  const world = worldOf('village');
  const surfaces = sceneSurfaces(world.blocks, world, tileNames, world.slopes);
  let seed = 7;
  const random = () => {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return seed / 2147483648;
  };
  const objects = Array.from({ length: 40 }, (_, i) => ({
    sprite: spriteNames[i % 3],
    x: random() * world.width,
    y: Math.floor(random() * 3) * 12,
    z: random() * world.depth,
    facing: spriteNames[i % 3] === 'hero' ? Math.floor(random() * 8) * 45 : null,
  }));
  for (const view of VIEWS) {
    const { cameraView } = placeCamera(view, [world.width / 2, 0, world.depth / 2]);
    assertSameImage(
      composeWorld(world, cameraView, objects),
      shadeScene(surfaces, cameraView, undefined, { objects }),
      `${view.azimuth}`,
    );
  }
});

test('at the same depth, the object listed first is in front', () => {
  const at = { sprite: 'hero', x: 4.5, y: 0, z: 4.5 };
  const pair = field([{ ...at, facing: 'S' }, { ...at, facing: 'E' }]);
  const [first, second] = pair.objects;
  const surfaces = sceneSurfaces([], pair, tileNames);
  for (const { cameraView, label } of snappedViews()) {
    const frames = [[first, second], [second, first]].map((objects) => {
      const frame = composeWorld(pair, cameraView, objects);
      assertSameImage(
        frame, shadeScene(surfaces, cameraView, undefined, { objects }), label,
      );
      // Where the one in front is opaque, it looks as if it were alone.
      const alone = composeWorld(pair, cameraView, [objects[0]]);
      const rect = spritePicture(manifest, objects[0], cameraView.azimuth);
      const origin = spriteOrigin(cameraView, objects[0], rect);
      for (let y = 0; y < rect.height; y++) {
        for (let x = 0; x < rect.width; x++) {
          const from = ((rect.y + y) * sheets.sprites.width + rect.x + x) * 4;
          if (sheets.sprites.data[from + 3] === 0) continue;
          const pixel = ((origin.y + y) * BUFFER_WIDTH + origin.x + x) * 4;
          for (let c = 0; c < 3; c++) assert.equal(frame.data[pixel + c], alone.data[pixel + c], label);
        }
      }
      return frame;
    });
    assert.ok(countDifferences(frames[0], frames[1]).count > 0, label);
  }
});

test('a sprite needs its upright depth to match', () => {
  const world = stagedWorld();
  const surfaces = sceneSurfaces(world.blocks, world, tileNames, world.slopes);
  for (const { cameraView, label } of snappedViews()) {
    const flat = shadeScene(
      surfaces, cameraView, undefined, { objects: world.objects, isUpright: false },
    );
    assert.ok(countDifferences(composeWorld(world, cameraView), flat).count > 0, label);
  }
});

test('a walking hero matches the depth-buffer renderer in every frame', () => {
  const field = worldOf('floor');
  const blocks = [block(4, 4), block(4, 4, 1)];
  const surfaces = sceneSurfaces(blocks, field, tileNames);
  // One hero on each side of a tower, so every view hides part of some of them.
  const heroes = (walked) => [[5.5, 4.2, 0], [3.5, 4.8, 180], [4.2, 5.5, 90], [4.8, 3.5, 270]]
    .map(([x, z, facing]) => ({ sprite: 'hero', x, y: 0, z, facing, walked }));
  for (const view of VIEWS) {
    const { cameraView } = placeCamera(view, [4.5, 0, 4.5]);
    const frames = [0.06, 0.19, 0.31, 0.44].map((walked) => {
      const objects = heroes(walked);
      const actual = composeScene({
        manifest, sheets, tileNames, surfaces, cameraView, blocks, objects,
      });
      const label = `${view.azimuth} after ${walked} s`;
      assertSameImage(actual, shadeScene(surfaces, cameraView, undefined, { objects }), label);
      return actual;
    });
    assert.ok(countDifferences(frames[0], frames[2]).count > 20, `${view.azimuth} strides`);
  }
});

// --- turning -----------------------------------------------------------

// All 16 turns in the village, following its player. frameAt(done) is the scene
// buffer part of the way through: drawn with the old view's cells, then with the
// new view's on top. oldCells and newCells are those two alone, and count is of
// empty texels.
function* villageTurns() {
  const world = worldOf('village');
  const surfaces = surfacesOfWorld('village');
  const player = world.objects[world.player];
  for (const [i, from] of VIEWS.entries()) {
    for (const to of [VIEWS[(i + 1) % 8], VIEWS[(i + 7) % 8]]) {
      const [start, end] = [from, to].map((view) => followCamera(view, player, manifest));
      const frameAt = (done, turning = true) => {
        const near = done < 0.5 ? from : to;
        const picture = spritePicture(manifest, player, near.azimuth);
        const { cameraView } = aimAtObject(
          turnCamera(start, end, done).cameraView, player, picture,
        );
        const empty = { count: 0 };
        const draw = (cells, other, options) => shadeScene(surfaces, cameraView, undefined, {
          objects: world.objects, cellsFrom: cells.azimuth, otherView: other.azimuth,
          picturesFrom: near.azimuth, turning, ...options,
        });
        const oldCells = draw(from, to, { empty });
        const image = draw(to, from, { empty, onTopOf: oldCells, switched: done });
        return { image, oldCells, newCells: () => draw(to, from), count: empty.count };
      };
      yield { world, start, end, frameAt, label: `${from.azimuth} to ${to.azimuth}` };
    }
  }
}

test('no pixel of a floor or wall is empty during a turn', () => {
  for (const { frameAt, label } of villageTurns()) {
    for (const t of [0.05, 0.2, 0.35, 0.45, 0.499, 0.5, 0.6, 0.8, 0.95]) {
      assert.equal(frameAt(t).count, 0, `${label} at ${t}`);
    }
    // Nearly all of the holes come from diagonal cells, so look on both sides of
    // halfway.
    const holes = frameAt(0.45, false).count + frameAt(0.55, false).count;
    assert.ok(holes > 500, `${label} has only ${holes} holes without the fix`);
  }
});

test('each pixel of a turn shows the old cells or the new ones', () => {
  for (const { frameAt, label } of villageTurns()) {
    for (const done of [0.1, 0.45, 0.55, 0.9]) {
      const { image, oldCells, newCells } = frameAt(done);
      const after = newCells();
      let different = 0;
      for (let i = 0; i < image.data.length; i += 4) {
        const at = i / 4;
        const isNew = hasSwitched(at % BUFFER_WIDTH, Math.floor(at / BUFFER_WIDTH), done);
        const expected = isNew ? after : oldCells;
        for (const j of [i, i + 1, i + 2]) {
          if (image.data[j] !== expected.data[j]) assert.fail(`${label} at ${done}, pixel ${at}`);
          if (oldCells.data[j] !== after.data[j]) different++;
        }
      }
      assert.ok(different > 1000, `${label}: the two pictures are nearly the same`);
    }
  }
});

test('a turn shows only colours from the sheets', () => {
  const colourAt = (data, i) => data[i] << 16 | data[i + 1] << 8 | data[i + 2];
  const colours = new Set([0]); // the background
  for (const { data } of Object.values(sheets)) {
    for (let i = 0; i < data.length; i += 4) if (data[i + 3] === 255) colours.add(colourAt(data, i));
  }
  for (const { frameAt, label } of villageTurns()) {
    const { data } = frameAt(0.4).image;
    for (let i = 0; i < data.length; i += 4) {
      if (!colours.has(colourAt(data, i))) assert.fail(`${label}, pixel ${i / 4}`);
    }
  }
});

test('the first and last frames of a turn are the still views', () => {
  for (const { world, start, end, frameAt, label } of villageTurns()) {
    assertSameImage(composeWorld(world, start.cameraView), frameAt(0).image, `${label} start`);
    assertSameImage(composeWorld(world, end.cameraView), frameAt(1).image, `${label} end`);
  }
});

test('moving samples to filled texels changes no still view', () => {
  for (const name of worldNames) {
    const { objects } = worldOf(name);
    const surfaces = surfacesOfWorld(name);
    for (const { cameraView, label } of snappedViews()) {
      const [on, off] = [true, false].map((turning) => (
        shadeScene(surfaces, cameraView, undefined, { objects, turning })
      ));
      assertSameImage(on, off, `${name} ${label}`);
    }
  }
});

// --- drawing slopes ----------------------------------------------------

const UPHILLS = ['+x', '-x', '+z', '-z'];

// Rows of tiles from x 2 and z 2, with a height in levels and maybe a slope.
function build(rows) {
  const blocks = [];
  const slopes = [];
  rows.forEach((row, i) => row.forEach(([levels, uphill], k) => {
    for (let level = 0; level < levels; level++) blocks.push(block(2 + i, 2 + k, level));
    if (uphill) slopes.push(slope(2 + i, 2 + k, uphill, levels));
  }));
  return { blocks, slopes };
}

const sloped = {
  'four single slopes': build([[[1, '+x'], [0], [1, '-x']], [[0], [0], [0]], [[1, '+z'], [0], [1, '-z']]]),
  'a gabled house': build([
    [[2, '+x'], [2, '+x'], [2, '+x']], [[3, '+x'], [3, '+x'], [3, '+x']],
    [[3, '-x'], [3, '-x'], [3, '-x']], [[2, '-x'], [2, '-x'], [2, '-x']],
  ]),
  'a house the other way': build([[[1, '+z'], [1, '-z']], [[1, '+z'], [1, '-z']]]),
  'a valley': build([[[2, '-x'], [2, '-x']], [[2, '+x'], [2, '+x']]]),
  'a roof against a tower': build([[[1, '+x'], [1, '+z']], [[4], [1, '+z']], [[1, '-x'], [2]]]),
};

test('composeScene draws slopes as the depth-buffer renderer does', () => {
  for (const [name, { blocks, slopes }] of Object.entries(sloped)) {
    const surfaces = surfacesWith(blocks, slopes);
    for (const { cameraView, label } of snappedViews()) {
      assertSameImage(compose(surfaces, cameraView), shadeScene(surfaces, cameraView), `${name} ${label}`);
    }
  }
});

function randomNumbers(seed) {
  return () => {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return seed / 2147483648;
  };
}

test('random worlds of blocks and slopes match too', () => {
  const random = randomNumbers(23);
  for (let world = 0; world < 25; world++) {
    const blocks = [];
    const slopes = [];
    for (let i = 0; i < 48; i++) {
      const place = [2 + i % 4, 2 + Math.floor(i / 4) % 4];
      const level = Math.floor(i / 16);
      const kind = random();
      const uphill = UPHILLS[Math.floor(random() * 4)];
      if (kind < 0.3) blocks.push(block(...place, level));
      else if (kind < 0.6) slopes.push(slope(...place, uphill, level));
    }
    const surfaces = surfacesWith(blocks, slopes);
    for (const view of VIEWS) {
      const { cameraView } = placeCamera(view, [4, 0, 4]);
      assertSameImage(
        compose(surfaces, cameraView), shadeScene(surfaces, cameraView), `${world} ${view.azimuth}`,
      );
    }
  }
});

test('a sloped block has no cracks between its surfaces', () => {
  const nothing = { floors: [], walls: [], slopes: [], gables: [] };
  for (const uphill of UPHILLS) {
    const { walls, slopes, gables } = surfacesWith([block(3, 4)], [slope(3, 4, uphill)]);
    const parts = Object.entries({ walls, slopes, gables })
      .flatMap(([list, surfaces]) => surfaces.map((one) => ({ ...nothing, [list]: [one] })));
    assert.equal(parts.length, 8);
    for (const view of VIEWS) {
      const { cameraView } = placeCamera(view, [4, 0, 4]);
      for (const draw of [compose, shadeScene]) {
        const covered = new Uint8Array(BUFFER_WIDTH * BUFFER_HEIGHT);
        for (const part of parts) {
          const { data } = draw(part, cameraView);
          covered.forEach((_, i) => { if (data[i * 4] > 0) covered[i]++; });
        }
        const label = `${uphill} ${view.azimuth} ${draw.name}`;
        assert.ok(covered.includes(1), label);
        assert.ok(!covered.some((count) => count > 1), `${label} overlaps`);
        for (let y = 0; y < BUFFER_HEIGHT; y++) {
          const row = covered.subarray(y * BUFFER_WIDTH, (y + 1) * BUFFER_WIDTH);
          const run = row.lastIndexOf(1) - row.indexOf(1) + 1;
          const count = row.reduce((total, value) => total + value, 0);
          if (count > 0) assert.equal(count, run, `${label} row ${y}`);
        }
      }
    }
  }
});

test('sprites around sloped houses match the depth-buffer renderer', () => {
  const random = randomNumbers(5);
  for (const name of ['a gabled house', 'a house the other way', 'a roof against a tower']) {
    const world = { ...layout, ...sloped[name] };
    const objects = Array.from({ length: 45 }, (_, i) => ({
      sprite: spriteNames[i % 3],
      x: 1 + random() * 6,
      y: Math.floor(random() * 5) * 12,
      z: 1 + random() * 6,
      facing: spriteNames[i % 3] === 'hero' ? Math.floor(random() * 8) * 45 : null,
    }));
    const surfaces = surfacesWith(world.blocks, world.slopes);
    // Without the slopes, for the control below.
    const bare = { ...world, slopes: [] };
    let hidden = 0;
    for (const { cameraView, label } of snappedViews()) {
      const frame = composeWorld(world, cameraView, objects);
      assertSameImage(
        frame, shadeScene(surfaces, cameraView, undefined, { objects }), `${name} ${label}`,
      );
      // Pixels that a sprite would have without the slopes, but not with them.
      const [empty, bareFrame, bareEmpty] = [
        composeWorld(world, cameraView, []),
        composeWorld(bare, cameraView, objects), composeWorld(bare, cameraView, []),
      ];
      for (let i = 0; i < frame.data.length; i += 4) {
        const same = (a, b) => [0, 1, 2].every((k) => a.data[i + k] === b.data[i + k]);
        if (same(frame, empty) && !same(bareFrame, bareEmpty)) hidden++;
      }
    }
    assert.ok(hidden > 500, `${name}: slopes hide ${hidden} pixels`);
  }
});

test('during a turn, slopes take texels only from their own cells', () => {
  const { blocks, slopes } = sloped['a gabled house'];
  const surfaces = surfacesWith(blocks, slopes);
  const stray = { count: 0 };
  const unlimited = { count: 0 };
  for (const [i, from] of VIEWS.entries()) {
    for (const to of [VIEWS[(i + 1) % 8], VIEWS[(i + 7) % 8]]) {
      const [start, end] = [from, to].map((view) => placeCamera(view, [4, 0, 4]));
      for (const done of [0.1, 0.45, 0.55, 0.9]) {
        const { cameraView } = turnCamera(start, end, done);
        for (const [cells, other] of [[from, to], [to, from]]) {
          const options = { cellsFrom: cells.azimuth, otherView: other.azimuth };
          shadeScene(surfaces, cameraView, undefined, { ...options, turning: true, stray });
          shadeScene(surfaces, cameraView, undefined, { ...options, stray: unlimited });
        }
      }
    }
  }
  assert.equal(stray.count, 0);
  assert.ok(unlimited.count > 100, `only ${unlimited.count} without the limit`);
});
