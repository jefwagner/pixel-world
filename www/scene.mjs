// Pure helpers for what stands on the floor: the demo's scenes, the surfaces
// they are made of, and the frame the scene pass should produce.
//
// Deliberately free of WebGPU and DOM calls so Node can import this module.
// composeScene() is the reference that the GPU's output is compared with, so
// it never uses the depth values or UV transforms that the shader relies on.
//
// Run the tests with: node --test tests/scene.test.mjs

import {
  FLOOR_SIZE, cellOrigin, copyCell,
} from './floor.mjs';
import { BUFFER_WIDTH, BUFFER_HEIGHT } from './projection.mjs';
import { viewCell } from './tiles.mjs';
import {
  WALL_FACES, towardsViewer, wallCell, wallOrigin,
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
 * @typedef {Object} Surfaces
 * @property {{x: number, z: number, level: number, tile: number}[]} floors
 *   the ground, then the roofs; tile is an index into tileNames
 * @property {{x: number, z: number, level: number, face: string, wall: string}[]} walls
 */

// Columns of the building, as [x, z, levels]: an L-shaped house one storey
// tall, with a one-level extension.
const HOUSE = [
  [2, 2, 2], [3, 2, 2], [4, 2, 2], [5, 2, 2],
  [2, 3, 2], [3, 3, 2], [4, 3, 2], [5, 3, 2],
  [2, 4, 2], [3, 4, 2],
  [2, 5, 1],
];

/** @type {{name: string, blocks: Block[]}[]} */
export const SCENES = [
  { name: 'floor', blocks: [] },
  {
    name: 'block',
    blocks: [{ x: 3, z: 4, level: 0, wall: 'orientation', roof: 'orientation' }],
  },
  {
    name: 'building',
    blocks: HOUSE.flatMap(([x, z, levels]) => Array.from(
      { length: levels }, (_, level) => ({ x, z, level, wall: 'brick', roof: 'stone' }),
    )),
  },
];

/**
 * Everything to draw. Walls and roofs that another block covers are left out.
 *
 * @param {Block[]} blocks
 * @param {import('./floor.mjs').Layout} layout  the ground
 * @param {string[]} tileNames
 * @returns {Surfaces}
 */
export function sceneSurfaces(blocks, layout, tileNames) {
  const key = (x, z, level) => `${x},${z},${level}`;
  const occupied = new Set(blocks.map(({ x, z, level }) => key(x, z, level)));

  const floors = layout.tiles.map((tile, i) => ({
    x: i % FLOOR_SIZE, z: Math.floor(i / FLOOR_SIZE), level: 0, tile,
  }));
  const walls = [];

  for (const { x, z, level, wall, roof } of blocks) {
    const tile = tileNames.indexOf(roof);
    if (tile < 0) throw new Error(`unknown roof tile: ${roof}`);

    if (!occupied.has(key(x, z, level + 1))) {
      floors.push({ x, z, level: level + 1, tile });
    }
    for (const [face, { normal }] of Object.entries(WALL_FACES)) {
      if (occupied.has(key(x + normal[0], z + normal[1], level))) continue;
      walls.push({ x, z, level, face, wall });
    }
  }
  return { floors, walls };
}

/**
 * The frame the scene pass should draw: whole cells copied onto opaque black,
 * nearer ones over farther ones.
 *
 * @param {Object} scene
 * @param {object} scene.manifest
 * @param {Record<string, import('./floor.mjs').Image>} scene.sheets
 * @param {string[]} scene.tileNames
 * @param {Surfaces} scene.surfaces
 * @param {import('./projection.mjs').CameraView} scene.cameraView
 * @returns {import('./floor.mjs').Image}
 */
export function composeScene({ manifest, sheets, tileNames, surfaces, cameraView }) {
  const { azimuth } = cameraView;
  const frame = {
    width: BUFFER_WIDTH,
    height: BUFFER_HEIGHT,
    data: new Uint8Array(BUFFER_WIDTH * BUFFER_HEIGHT * 4),
  };
  for (let i = 3; i < frame.data.length; i += 4) frame.data[i] = 255;

  const paste = (rect, origin) => copyCell(
    sheets[rect.sheet], rect, frame, Math.round(origin.x), Math.round(origin.y),
  );
  const pasteFloor = ({ x, z, level, tile }) => {
    const { rect } = viewCell(manifest, tileNames[tile], azimuth);
    paste(rect, cellOrigin(cameraView, rect, x, z, level));
  };
  const pasteWall = (wall, cell) => {
    paste(manifest.walls[wall.wall][cell], wallOrigin(cameraView, wall, cell));
  };

  surfaces.floors.filter(({ level }) => level === 0).forEach(pasteFloor);

  // Then the blocks, farthest column first and each column from the bottom up.
  // A roof belongs to the block below it and covers that block's walls.
  const [towardsX, towardsZ] = towardsViewer(azimuth);
  const steps = [];
  for (const wall of surfaces.walls) {
    const cell = wallCell(wall.face, azimuth);
    if (cell === null) continue;
    steps.push({ at: wall, height: wall.level, draw: () => pasteWall(wall, cell) });
  }
  for (const roof of surfaces.floors) {
    if (roof.level === 0) continue;
    steps.push({ at: roof, height: roof.level - 0.5, draw: () => pasteFloor(roof) });
  }
  const nearness = ({ x, z }) => x * towardsX + z * towardsZ;
  steps
    .sort((a, b) => nearness(a.at) - nearness(b.at) || a.height - b.height)
    .forEach(({ draw }) => draw());

  return frame;
}
