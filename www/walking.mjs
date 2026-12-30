// Pure helpers for walking: which way the keys point on the ground, and moving
// an object without walking through things.
//
// An object is a circle on the ground. Walls are squares, and other objects are
// circles too. A slope counts as a whole block. Heights only decide what is in the
// way: nothing moves up or down.
//
// Deliberately free of WebGPU and DOM calls so Node can import this module.
//
// Run the tests with: node --test tests/walking.test.mjs

import { PIX_WU } from './projection.mjs';
import { WALL_HEIGHT } from './walls.mjs';

// Tiles per second along the ground, the same in every direction.
export const WALK_SPEED = 3;

// The longest move between two collision checks, in tiles. It must stay well
// under the size of anything solid, or an object could jump through it.
const MAX_STEP = 0.1;

// Overlaps smaller than this count as touching, in tiles.
const TOUCHING = 1e-7;

// How many times one step may be pushed out of something.
const MAX_PUSHES = 8;

/**
 * The compass direction the held keys point to on the ground, in degrees, or
 * null if they cancel out or none is held. "up" is always up the screen.
 *
 * @param {{up?: boolean, down?: boolean, left?: boolean, right?: boolean}} keys
 * @param {number} azimuth  the view's
 * @returns {number | null}
 */
export function walkHeading({ up, down, left, right }, azimuth) {
  const ahead = Number(Boolean(up)) - Number(Boolean(down));
  const across = Number(Boolean(right)) - Number(Boolean(left));
  if (ahead === 0 && across === 0) return null;
  const onScreen = Math.round(Math.atan2(across, ahead) * 180 / Math.PI);
  return (azimuth + onScreen + 360) % 360;
}

/**
 * Everything that can stop one object, in tiles. blocks are the tiles filled at
 * its height, by lowest corner. circles are the other objects.
 *
 * @typedef {Object} Obstacles
 * @property {number} radius  the moving object's own
 * @property {number} width   of the map, along x
 * @property {number} depth   of the map, along z
 * @property {{x: number, z: number}[]} blocks
 * @property {{x: number, z: number, radius: number}[]} circles
 */

/**
 * Find what can stop an object. Its height is that of its picture, so it passes
 * under anything that starts above its head.
 *
 * @param {import('./world.mjs').World} world
 * @param {object} manifest
 * @param {number} objectIndex  the object that will move
 * @returns {Obstacles}
 */
export function findObstacles(world, manifest, objectIndex) {
  const radiusOf = ({ sprite }) => manifest.sprites[sprite].radius / PIX_WU;
  const topOf = ({ sprite, y }) => (
    y + Object.values(manifest.sprites[sprite].pictures)[0].height
  );
  const mover = world.objects[objectIndex];
  const isLevel = (bottom, top) => bottom < topOf(mover) && top > mover.y;

  const blocks = new Map();
  for (const { x, z, level } of [...world.blocks, ...world.slopes]) {
    if (isLevel(level * WALL_HEIGHT, (level + 1) * WALL_HEIGHT)) {
      blocks.set(`${x},${z}`, { x, z }); // once, however tall the wall
    }
  }
  const others = world.objects.filter((object, i) => (
    i !== objectIndex && radiusOf(object) > 0 && isLevel(object.y, topOf(object))
  ));
  return {
    radius: radiusOf(mover),
    width: world.width,
    depth: world.depth,
    blocks: [...blocks.values()],
    circles: others.map((object) => ({ x: object.x, z: object.z, radius: radiusOf(object) })),
  };
}

/**
 * Walk for some seconds, sliding along whatever is in the way. The result's
 * `walked` adds up the time, for the animation. Standing still removes it.
 *
 * @param {import('./world.mjs').WorldObject} object
 * @param {number | null} heading  degrees, or null to stand still
 * @param {number} seconds
 * @param {Obstacles} obstacles
 * @returns {import('./world.mjs').WorldObject} a new object, facing the heading
 */
export function walk(object, heading, seconds, obstacles) {
  if (heading === null) {
    const { walked, ...standing } = object;
    return standing;
  }
  const distance = WALK_SPEED * seconds;
  const steps = Math.ceil(distance / MAX_STEP);
  const radians = heading * Math.PI / 180;
  const stepX = Math.cos(radians) * distance / steps;
  const stepZ = Math.sin(radians) * distance / steps;

  let at = { x: object.x, z: object.z };
  for (let i = 0; i < steps; i++) {
    // Where there is no room at all, stay put.
    at = pushClear({ x: at.x + stepX, z: at.z + stepZ }, obstacles) ?? at;
  }
  return {
    ...object, x: at.x, z: at.z, facing: heading, walked: (object.walked ?? 0) + seconds,
  };
}

// Push a circle out of everything it overlaps, the deepest overlap first. Each
// push is straight out, which leaves the movement along a wall alone. Returns
// null if it can't be cleared.
function pushClear({ x, z }, obstacles) {
  const { radius, width, depth } = obstacles;
  for (let i = 0; i <= MAX_PUSHES; i++) {
    x = Math.max(radius, Math.min(width - radius, x));
    z = Math.max(radius, Math.min(depth - radius, z));
    const overlap = deepestOverlap(x, z, obstacles);
    if (!overlap) return { x, z };
    x += overlap.outX * overlap.by;
    z += overlap.outZ * overlap.by;
  }
  return null;
}

// The deepest overlap of a circle at (x, z), as a direction and a distance that
// clear it, or null if there is none.
function deepestOverlap(x, z, { radius, blocks, circles }) {
  let deepest = null;
  const consider = (outX, outZ, by) => {
    if (by > TOUCHING && by > (deepest?.by ?? 0)) deepest = { outX, outZ, by };
  };

  for (const block of blocks) {
    // From the nearest point of the block to the middle of the circle.
    const dx = x - Math.max(block.x, Math.min(block.x + 1, x));
    const dz = z - Math.max(block.z, Math.min(block.z + 1, z));
    const distance = Math.hypot(dx, dz);
    if (distance > 0) {
      consider(dx / distance, dz / distance, radius - distance);
      continue;
    }
    // The middle is inside the block: leave by the nearest side.
    const sides = [
      [-1, 0, x - block.x], [1, 0, block.x + 1 - x],
      [0, -1, z - block.z], [0, 1, block.z + 1 - z],
    ];
    const [outX, outZ, inside] = sides.reduce((a, b) => (b[2] < a[2] ? b : a));
    consider(outX, outZ, radius + inside);
  }

  for (const circle of circles) {
    const dx = x - circle.x;
    const dz = z - circle.z;
    const distance = Math.hypot(dx, dz);
    const by = radius + circle.radius - distance;
    if (distance > 0) consider(dx / distance, dz / distance, by);
    else consider(1, 0, by); // exactly on top of it: any way out will do
  }
  return deepest;
}
