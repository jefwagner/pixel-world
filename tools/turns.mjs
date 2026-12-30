// Predict what a turn between two views looks like, for checking a renderer. A turn has no
// reference pictures: between the views nothing lines up with the pixel grid, so a GPU may
// round a few samples differently. notes/rust-port.md says how much that is.
//
// shadeScene() is a copy of the one in tests/scene.test.mjs, without the options that a turn
// doesn't need. It reads the same buffers as the GPU, and has its own depth buffer.

import { INSTANCE_FLOATS, floorInstances, tileRects } from '../www/floor.mjs';
import { BUFFER_HEIGHT, BUFFER_WIDTH, VIEWS, createCamera } from '../www/projection.mjs';
import { nearestRoofTexel, roofCell, roofCells, roofInstances } from '../www/roofs.mjs';
import { sceneSurfaces } from '../www/scene.mjs';
import {
  SPRITE_INSTANCE_FLOATS, SPRITE_ORDER_STEP,
  aimAtObject, followCamera, spriteCells, spriteInstances, spritePicture,
} from '../www/sprites.mjs';
import {
  nearestFloorTexel, roofNames as roofNamesOf, sceneParams, spriteNames as spriteNamesOf,
  tileNames as tileNamesOf, wallNames as wallNamesOf,
} from '../www/tiles.mjs';
import { hasSwitched, neighbour, turnCamera } from '../www/turning.mjs';
import {
  LEVEL_HEIGHT, WALL_INSTANCE_FLOATS, nearestWallTexel, wallCells, wallInstances,
} from '../www/walls.mjs';

/** The moments of each turn in the picture, as shares of the turn. */
export const TURN_POINTS = [0.1, 0.45, 0.55, 0.9];

// Draw a scene part of the way through a turn, on the CPU. Each surface is a real quad: a
// corner, and two edges a and b.
//
// cellsFrom is the view whose cells are used, and otherView the one that supplies the walls
// it can't see. picturesFrom is the view for the sprites. onTopOf is a picture to draw over,
// and only pixels that have switched by that share of the turn are drawn.
function shadeScene(
  { manifest, sheets }, surfaces, cameraView,
  { objects, cellsFrom, otherView, picturesFrom, onTopOf = null, switched = 1 },
) {
  const tileNames = tileNamesOf(manifest);
  const wallNames = wallNamesOf(manifest);
  const roofNames = roofNamesOf(manifest);
  const spriteNames = spriteNamesOf(manifest);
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
        if (depths[at] !== null && depth <= depths[at]) continue;
        depths[at] = depth;
        const [texelX, texelY] = texelAt(s, t);
        const from = (texelY * sheet.width + texelX) * 4;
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
      cell = nearestFloorTexel(p[8] > 0.5 ? 'diagonal' : 'cardinal', cell.x, cell.y);
      const cellU = cell.x / p[6];
      const cellV = cell.y / p[7];
      return [
        Math.floor((u0 + (u1 - u0) * cellU) * tileSheet.width),
        Math.floor((v0 + (v1 - v0) * cellV) * tileSheet.height),
      ];
    });
  }

  const cells = wallCells(manifest, wallNames, cellsFrom, otherView);
  const { walls: wholeWalls, gables, slopes } = surfaces;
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
      const name = m10 === 0 ? 'front' : m10 > 0 ? 'left' : 'right';
      cell = nearestWallTexel(name, cell.x, cell.y);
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
      const { uphill } = slopes[i / WALL_INSTANCE_FLOATS];
      cell = nearestRoofTexel(
        roofCell(uphill, cellsFrom) ?? roofCell(uphill, otherView), cell.x, cell.y,
      );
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
  const pictures = spriteCells(manifest, spriteNames, picturesFrom);
  const instances = spriteInstances(objects, spriteNames);
  const snap = (value) => Math.round(value - 1 / 256);
  for (let i = 0; i < instances.length; i += SPRITE_INSTANCE_FLOATS) {
    const [x, y, z, index, steps] = instances.subarray(i, i + SPRITE_INSTANCE_FLOATS);
    const [u0, v0, u1, v1, width, height] = pictures.subarray(index * 8, index * 8 + 6);
    const feet = project([x, y, z]);
    const left = snap(feet[0] - width / 2);
    const bottom = snap(feet[1]);
    const depthPerPixel = C[6] * LEVEL_HEIGHT / 12;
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
        if (depths[at] !== null && depth <= depths[at]) continue;
        depths[at] = depth;
        data.set(sheet.data.subarray(from, from + 4), at * 4);
      }
    }
  }
  return { width: BUFFER_WIDTH, height: BUFFER_HEIGHT, data };
}

/**
 * All 16 turns in a world, following its player: from each view to the next one, and then
 * to the previous one.
 *
 * @param {{manifest: object, sheets: Record<string, import('../www/floor.mjs').Image>}} tileset
 * @param {import('../www/world.mjs').World} world
 * @returns {{
 *   from: number, step: 1 | -1, start: object, end: object,
 *   frameAt: (done: number) => import('../www/floor.mjs').Image,
 * }[]} start and end are the cameras of the still views
 */
export function turnsIn(tileset, world) {
  const { manifest } = tileset;
  const surfaces = sceneSurfaces(world.blocks, world, tileNamesOf(manifest), world.slopes);
  const player = world.objects[world.player];
  return VIEWS.flatMap((from, index) => [1, -1].map((step) => {
    const to = VIEWS[neighbour(index, step)];
    const [start, end] = [from, to].map((view) => followCamera(view, player, manifest));
    const frameAt = (done) => {
      const near = done < 0.5 ? from : to;
      const { cameraView } = aimAtObject(
        turnCamera(start, end, done).cameraView, player,
        spritePicture(manifest, player, near.azimuth),
      );
      const draw = (cells, other, options) => shadeScene(tileset, surfaces, cameraView, {
        objects: world.objects, cellsFrom: cells.azimuth, otherView: other.azimuth,
        picturesFrom: near.azimuth, ...options,
      });
      return draw(to, from, { onTopOf: draw(from, to), switched: done });
    };
    return { from: index, step, start: start.cameraView, end: end.cameraView, frameAt };
  }));
}

/**
 * One picture of every turn: a row for each, and a column for each of TURN_POINTS.
 *
 * @returns {import('../www/floor.mjs').Image}
 */
export function buildTurns(tileset, world) {
  const turns = turnsIn(tileset, world);
  const width = TURN_POINTS.length * BUFFER_WIDTH;
  const height = turns.length * BUFFER_HEIGHT;
  const data = new Uint8Array(width * height * 4);
  turns.forEach(({ frameAt }, row) => TURN_POINTS.forEach((done, column) => {
    const frame = frameAt(done);
    for (let y = 0; y < BUFFER_HEIGHT; y++) {
      const from = y * BUFFER_WIDTH * 4;
      const to = ((row * BUFFER_HEIGHT + y) * width + column * BUFFER_WIDTH) * 4;
      data.set(frame.data.subarray(from, from + BUFFER_WIDTH * 4), to);
    }
  }));
  return { width, height, data };
}
