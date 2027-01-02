// Pure helpers for drawing a world: the surfaces it is made of, and the frame the scene pass should produce.
//
// Deliberately free of WebGPU and DOM calls so Node can import this module.
// composeScene() is the reference that the GPU's output is compared with, so
// it never uses the depth values or UV transforms that the shader relies on.
//
// Run the tests with: node --test tests/scene.test.mjs

import { cellOrigin, copyCell } from './floor.mjs';
import { BUFFER_WIDTH, BUFFER_HEIGHT, createCamera } from './projection.mjs';
import { isOnGable, isOnSlope, roofCell, roofOrigin } from './roofs.mjs';
import {
  SPRITE_ORDER_STEP, projectFeet, spriteOrigin, spritePicture, stepsForward, worldHeight,
} from './sprites.mjs';
import { viewCell } from './tiles.mjs';
import {
  LEVEL_HEIGHT, WALL_FACES, towardsViewer, wallCell, wallOrigin,
} from './walls.mjs';

/**
 * A unit block: walls on its four sides and a floor tile as its roof.
 *
 * @typedef {Object} Block
 * @property {number} x
 * @property {number} z
 * @property {number} level  0 on the ground; a storey is two levels
 * @property {string} wall   wall name in the manifest
 * @property {string} roof   tile name in the manifest
 */

/**
 * The top of one tile, rising one level from its low edge to its ridge. It has a
 * tall back below the ridge and a gable on either side.
 *
 * @typedef {Object} Slope
 * @property {number} x
 * @property {number} z
 * @property {number} level  the level it rises through, on top of its blocks
 * @property {'+x'|'-x'|'+z'|'-z'} uphill
 * @property {string} wall   wall name, for its back and gables
 * @property {string} roof   roof name in the manifest
 */

/**
 * A wall cell cut along its diagonal. tall is its high side, seen from outside.
 *
 * @typedef {Object} Gable
 * @property {number} x
 * @property {number} z
 * @property {number} level
 * @property {string} face  a key of WALL_FACES
 * @property {string} wall
 * @property {'left'|'right'} tall
 */

/**
 * @typedef {Object} Surfaces
 * @property {{x: number, z: number, level: number, tile: number}[]} floors
 *   the ground, then the roofs; tile is an index into tileNames
 * @property {{x: number, z: number, level: number, face: string, wall: string}[]} walls
 * @property {Slope[]} slopes
 * @property {Gable[]} gables
 */

/**
 * Everything to draw. Surfaces that solid things cover completely are
 * left out.
 *
 * @param {Block[]} blocks
 * @param {import('./floor.mjs').Layout} layout  the ground
 * @param {string[]} tileNames
 * @param {Slope[]} [slopes]
 * @returns {Surfaces}
 */
export function sceneSurfaces(blocks, layout, tileNames, slopes = []) {
  const key = (x, z, level) => `${x},${z},${level}`;
  const occupied = new Set(blocks.map(({ x, z, level }) => key(x, z, level)));
  const slopeAt = new Map(slopes.map((slope) => [key(slope.x, slope.z, slope.level), slope]));

  // Whether a block or a slope's tall back stands against a whole side of a tile.
  // A back does if its slope rises towards that side, so against its normal.
  const isCovered = (x, z, level, { normal }) => {
    const beside = key(x + normal[0], z + normal[1], level);
    const slope = slopeAt.get(beside);
    if (!slope) return occupied.has(beside);
    const rises = WALL_FACES[slope.uphill].normal;
    return rises[0] === -normal[0] && rises[1] === -normal[1];
  };

  const floors = layout.tiles.map((tile, i) => ({
    x: i % layout.width, z: Math.floor(i / layout.width), level: 0, tile,
  }));
  const walls = [];

  for (const { x, z, level, wall, roof } of blocks) {
    const tile = tileNames.indexOf(roof);
    if (tile < 0) throw new Error(`unknown roof tile: ${roof}`);

    const above = key(x, z, level + 1);
    if (!occupied.has(above) && !slopeAt.has(above)) {
      floors.push({ x, z, level: level + 1, tile });
    }
    for (const [face, side] of Object.entries(WALL_FACES)) {
      if (!isCovered(x, z, level, side)) walls.push({ x, z, level, face, wall });
    }
  }

  const gables = [];
  for (const { x, z, level, uphill, wall } of slopes) {
    const rises = WALL_FACES[uphill].normal;
    for (const [face, side] of Object.entries(WALL_FACES)) {
      if (isCovered(x, z, level, side)) continue;
      if (face === uphill) {
        walls.push({ x, z, level, face, wall });
        continue;
      }
      // How the slope rises from left to right along this side.
      const slant = side.right[0] * rises[0] + side.right[1] * rises[1];
      if (slant === 0) continue; // the low edge
      const beside = slopeAt.get(key(x + side.normal[0], z + side.normal[1], level));
      if (beside?.uphill === uphill) continue; // the same roof goes on
      gables.push({ x, z, level, face, wall, tall: slant > 0 ? 'right' : 'left' });
    }
  }
  return { floors, walls, slopes, gables };
}

/**
 * The frame the scene pass should draw: whole cells copied onto opaque black,
 * nearer ones over farther ones. Slopes and gables fill only part of their cells.
 * Then the sprites, farthest first, without the pixels that a block or slope hides.
 *
 * @param {Object} scene
 * @param {object} scene.manifest
 * @param {Record<string, import('./floor.mjs').Image>} scene.sheets
 * @param {string[]} scene.tileNames
 * @param {Surfaces} scene.surfaces
 * @param {import('./projection.mjs').CameraView} scene.cameraView
 * @param {Block[]} [scene.blocks]  what can hide a sprite
 * @param {import('./world.mjs').WorldObject[]} [scene.objects]  drawn as sprites
 * @param {number} [scene.clock]  the time in their idles, in seconds
 * @returns {import('./floor.mjs').Image}
 */
export function composeScene({
  manifest, sheets, tileNames, surfaces, cameraView, blocks = [], objects = [],
  clock = 0,
}) {
  const { azimuth } = cameraView;
  const frame = {
    width: BUFFER_WIDTH,
    height: BUFFER_HEIGHT,
    data: new Uint8Array(BUFFER_WIDTH * BUFFER_HEIGHT * 4),
  };
  for (let i = 3; i < frame.data.length; i += 4) frame.data[i] = 255;

  const paste = (rect, origin, isIncluded) => copyCell(
    sheets[rect.sheet], rect, frame, Math.round(origin.x), Math.round(origin.y), isIncluded,
  );
  const pasteFloor = ({ x, z, level, tile }) => {
    const { rect } = viewCell(manifest, tileNames[tile], azimuth);
    paste(rect, cellOrigin(cameraView, rect, x, z, level));
  };
  const pasteWall = (wall, cell, isIncluded) => {
    paste(manifest.walls[wall.wall][cell], wallOrigin(cameraView, wall, cell), isIncluded);
  };
  const pasteSlope = (slope, cell) => paste(
    manifest.roofs[slope.roof][cell], roofOrigin(cameraView, slope, cell),
    (column, row) => isOnSlope(cell, column, row),
  );

  surfaces.floors.filter(({ level }) => level === 0).forEach(pasteFloor);

  // Then the blocks, farthest column first and each column from the bottom up.
  // A flat roof belongs to the block below it and covers that block's walls. The
  // surfaces of one slope never cover each other.
  const [towardsX, towardsZ] = towardsViewer(azimuth);
  const steps = [];
  for (const wall of surfaces.walls) {
    const cell = wallCell(wall.face, azimuth);
    if (cell === null) continue;
    steps.push({ at: wall, height: wall.level, draw: () => pasteWall(wall, cell) });
  }
  for (const gable of surfaces.gables) {
    const cell = wallCell(gable.face, azimuth);
    if (cell === null) continue;
    const isIncluded = (column, row) => isOnGable(cell, gable.tall, column, row);
    steps.push({ at: gable, height: gable.level, draw: () => pasteWall(gable, cell, isIncluded) });
  }
  for (const slope of surfaces.slopes) {
    const cell = roofCell(slope.uphill, azimuth);
    if (cell === null) continue;
    steps.push({ at: slope, height: slope.level, draw: () => pasteSlope(slope, cell) });
  }
  for (const roof of surfaces.floors) {
    if (roof.level === 0) continue;
    steps.push({ at: roof, height: roof.level - 0.5, draw: () => pasteFloor(roof) });
  }
  const nearness = ({ x, z }) => x * towardsX + z * towardsZ;
  steps
    .sort((a, b) => nearness(a.at) - nearness(b.at) || a.height - b.height)
    .forEach(({ draw }) => draw());

  const { slopes } = surfaces;
  pasteSprites({ manifest, sheets, cameraView, blocks, slopes, objects, clock }, frame);
  return frame;
}

// Paste each object's picture, farthest first. The quads are parallel, so one is
// in front of another wherever they overlap.
function pasteSprites({ manifest, sheets, cameraView, blocks, slopes, objects, clock }, frame) {
  const axes = screenAxes(cameraView);
  const isHidden = sightBlocker(blocks, slopes, axes);
  const placed = objects.map((object, i) => {
    const rect = spritePicture(manifest, object, cameraView.azimuth, clock);
    const origin = spriteOrigin(cameraView, object, rect);
    const feet = projectFeet(cameraView, object);
    const bottom = origin.y + rect.height;

    // How near the quad stands: its distance along the line to the camera, after
    // moving it to whole pixels and coming forward for its place in the list.
    const forward = stepsForward(i, objects.length) * SPRITE_ORDER_STEP;
    const [towardsX, , towardsZ] = axes.towardsCamera;
    const standX = object.x + axes.screenDown[0] * (bottom - feet.y);
    const standZ = object.z + axes.screenDown[2] * (bottom - feet.y);
    const nearness = (standX * towardsX + standZ * towardsZ) / (towardsX ** 2 + towardsZ ** 2)
      + forward;
    return { object, rect, origin, feet, bottom, forward, nearness };
  });
  placed.sort((a, b) => a.nearness - b.nearness);

  for (const { object, rect, origin, feet, bottom, forward } of placed) {
    const sheet = sheets[rect.sheet];
    for (let y = Math.max(0, origin.y); y < Math.min(frame.height, bottom); y++) {
      for (
        let x = Math.max(0, origin.x);
        x < Math.min(frame.width, origin.x + rect.width);
        x++
      ) {
        const from = (
          (rect.y + y - origin.y) * sheet.width + rect.x + x - origin.x
        ) * 4;
        if (sheet.data[from + 3] === 0) continue;
        // The quad stands on the feet, moved a little to fit whole pixels.
        const hidden = isHidden(object, {
          right: x + 0.5 - feet.x,
          down: bottom - feet.y,
          up: bottom - (y + 0.5),
          forward,
        });
        if (hidden) continue;
        frame.data.set(sheet.data.subarray(from, from + 4), (y * frame.width + x) * 4);
      }
    }
  }
}

// How high a slope is at a point of its tile, in levels above its low edge.
function slopeRise({ x, z, uphill }, pointX, pointZ) {
  const [normalX, normalZ] = WALL_FACES[uphill].normal;
  const along = normalX * (pointX - x) + normalZ * (pointZ - z);
  return normalX + normalZ > 0 ? along : along + 1;
}

// Returns a function that says whether a block or slope stands between the camera and a
// point on a sprite. The point is `up` pixels above the object's feet, after
// moving `right` and `down` pixels parallel to the screen and `forward` towards
// the camera.
function sightBlocker(blocks, slopes, { screenRight, screenDown, towardsCamera }) {
  const occupied = new Set(blocks.map(({ x, z, level }) => `${x},${level},${z}`));
  const slopeAt = new Map(slopes.map((slope) => [`${slope.x},${slope.level},${slope.z}`, slope]));
  const top = Math.max(0, ...[...blocks, ...slopes].map(({ level }) => level + 1));

  return (object, { right, down, up, forward }) => {
    // In tiles and levels, so that blocks are unit cubes.
    const toLevels = ([x, y, z]) => [x, y / LEVEL_HEIGHT, z];
    const step = toLevels(towardsCamera);
    const start = toLevels([object.x, worldHeight(object.y + up), object.z].map((value, i) => (
      value + screenRight[i] * right + screenDown[i] * down + towardsCamera[i] * forward
    )));
    const end = (top - start[1]) / step[1]; // above everything solid
    if (end <= 0) return false;

    // Where the line crosses from one unit cube into the next.
    const crossings = [0, end];
    for (let i = 0; i < 3; i++) {
      if (Math.abs(step[i]) < 1e-9) continue;
      const [low, high] = [start[i], start[i] + step[i] * end].sort((a, b) => a - b);
      for (let k = Math.ceil(low); k <= high; k++) {
        const t = (k - start[i]) / step[i];
        if (t > 0 && t < end) crossings.push(t);
      }
    }
    crossings.sort((a, b) => a - b);
    return crossings.some((t, i) => {
      const next = crossings[i + 1];
      if (next === undefined || next - t < 1e-9) return false;
      const at = (time) => start.map((value, j) => value + step[j] * time);
      const cube = at((t + next) / 2).map(Math.floor).join();
      if (occupied.has(cube)) return true;
      // The line is straight, so it enters a slope if either end is below it.
      const slope = slopeAt.get(cube);
      return slope !== undefined && [at(t), at(next)].some(([x, y, z]) => (
        y - slope.level < slopeRise(slope, x, z) - 1e-9
      ));
    });
  };
}

// World directions, from the inverse of the camera's rotation and scale: one
// pixel right and one pixel down parallel to the screen, and straight towards
// the camera.
function screenAxes(cameraView) {
  const c = createCamera(cameraView);
  const rows = [[c[0], c[4], c[8]], [c[1], c[5], c[9]], [c[2], c[6], c[10]]];
  // The rows are at right angles, so each column of the inverse is a scaled row.
  const [across, upwards, inwards] = rows.map((row) => {
    const lengthSquared = row.reduce((total, value) => total + value * value, 0);
    return row.map((value) => value / lengthSquared);
  });
  return {
    screenRight: across.map((value) => value * 2 / BUFFER_WIDTH),
    screenDown: upwards.map((value) => value * -2 / BUFFER_HEIGHT),
    towardsCamera: inwards, // nearer means a larger depth
  };
}
