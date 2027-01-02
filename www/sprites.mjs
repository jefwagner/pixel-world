// Pure helpers for sprites: flat cut-outs that stand upright in the world and
// turn to face the camera in x and z. Which picture to show, where it lands on
// screen, and the data the GPU needs.
//
// One pixel of a sprite's height is LEVEL_HEIGHT / WALL_HEIGHT world units, as
// for walls, so its texels are drawn 1:1 in every view and its depth changes up
// its height.
//
// Deliberately free of WebGPU and DOM calls so Node can import this module.
//
// Run the tests with: node --test tests/sprites.test.mjs

import {
  BUFFER_WIDTH, BUFFER_HEIGHT, CROP_ORIGIN_X, CROP_ORIGIN_Y,
  createCamera, createWindowRect, placeCamera,
} from './projection.mjs';
import {
  COMPASS_VIEWS, WALK_FRAMES, normaliseRect, sheetFor, viewNameForAzimuth,
} from './tiles.mjs';
import { LEVEL_HEIGHT, WALL_HEIGHT } from './walls.mjs';

// Floats per instance: x, height, z, cell index, steps forward.
export const SPRITE_INSTANCE_FLOATS = 5;

// Floats per cell in spriteCells(): the atlas rectangle, size and padding.
const CELL_FLOATS = 8;

// How long each walk frame shows, in seconds.
export const WALK_FRAME_SECONDS = 0.125;

// Cells for each sprite: standing, then every walk frame, each facing eight ways.
export const CELLS_PER_SPRITE = (1 + WALK_FRAMES) * COMPASS_VIEWS.length;

// Every object comes forward by a few of these steps in depth: the last in the
// list by one, and each earlier one by one more. So of two at the same depth the
// first is in front, and a sprite exactly in the plane of a wall is in front of
// it. A step is well above the rounding error of a 32-bit depth, and 100 of them
// are less than half a pixel of height.
export const SPRITE_ORDER_STEP = 2 ** -21;

// Added to the rounding of positions. The middle of a tile falls exactly
// between two pixel rows, where noise could round it either way. Common
// fractions of a tile never land on a tie with this nudge.
export const SPRITE_NUDGE = 1 / 256;

/**
 * The picture that shows an object in a view. One that isn't walking plays its idle,
 * if it has one. All idles follow the same clock.
 *
 * @param {object} manifest
 * @param {import('./world.mjs').WorldObject} object
 * @param {number} azimuth  the view's
 * @param {number} [clock]  in seconds; at 0 every sprite shows its standing picture
 * @returns {{sheet: string, x: number, y: number, width: number, height: number}}
 */
export function spritePicture(manifest, { sprite, facing, walked }, azimuth, clock = 0) {
  const { pictures, idle, walk } = manifest.sprites[sprite];
  const direction = pictures.any ? 'any' : viewNameForAzimuth(facing - azimuth);
  const pose = poseOf(walked);
  if (walk && pose > 0) return walk[direction][pose - 1];
  if (!idle) return pictures[direction];

  // The standing picture is the first frame.
  const frames = idle.frames[direction];
  const frame = Math.floor(clock * 1000 / idle.frameMs) % (1 + frames.length);
  return frame === 0 ? pictures[direction] : frames[frame - 1];
}

// 0 when standing, or 1 more than the walk frame.
function poseOf(walked) {
  if (walked === undefined) return 0;
  return 1 + Math.floor(walked / WALK_FRAME_SECONDS) % WALK_FRAMES;
}

/**
 * Where a sprite's picture starts in the scene buffer, in whole pixels, y down.
 * The feet are at its bottom middle. Halves round up the screen and to the left.
 *
 * @param {import('./projection.mjs').CameraView} cameraView
 * @param {import('./world.mjs').WorldObject} object
 * @param {{width: number, height: number}} rect
 * @returns {{x: number, y: number}}
 */
export function spriteOrigin(cameraView, object, { width, height }) {
  const feet = projectFeet(cameraView, object);
  return {
    x: Math.round(feet.x - width / 2 - SPRITE_NUDGE),
    y: Math.round(feet.y - SPRITE_NUDGE) - height,
  };
}

/**
 * Where an object's feet are in the scene buffer, in pixels, before rounding.
 *
 * @param {import('./projection.mjs').CameraView} cameraView
 * @param {import('./world.mjs').WorldObject} object
 * @returns {{x: number, y: number}}
 */
export function projectFeet(cameraView, { x, y, z }) {
  const camera = createCamera(cameraView);
  const height = worldHeight(y);
  const clipX = camera[0] * x + camera[4] * height + camera[8] * z + camera[12];
  const clipY = camera[1] * x + camera[5] * height + camera[9] * z + camera[13];
  return { x: (clipX + 1) / 2 * BUFFER_WIDTH, y: (1 - clipY) / 2 * BUFFER_HEIGHT };
}

/**
 * Place a view so that one object stays on the same screen pixel, with its feet
 * in the middle of the window, or straight above it if they are off the ground.
 *
 * The camera aims at where the picture is drawn, which is on whole pixels, not
 * at the object's exact position. Aiming at that would shake the object by up
 * to a pixel in every frame. So the window moves by whole pixels.
 *
 * @param {import('./projection.mjs').View} view
 * @param {import('./world.mjs').WorldObject} object
 * @param {object} manifest
 * @param {{snap?: boolean}} [options]  as for placeCamera()
 * @returns {import('./projection.mjs').PlacedCamera}
 */
export function followCamera(view, object, manifest, options) {
  const { cameraView } = placeCamera(view, [object.x, 0, object.z], options);
  // Only the picture's size matters, and a sprite's pictures are all the same size.
  return aimAtObject(cameraView, object, spritePicture(manifest, object, view.azimuth));
}

/**
 * Aim any camera at one object, so that it stays on the same screen pixel.
 *
 * @param {import('./projection.mjs').CameraView} cameraView
 * @param {import('./world.mjs').WorldObject} object
 * @param {{width: number, height: number}} picture  the one it is drawn with
 * @returns {import('./projection.mjs').PlacedCamera}
 */
export function aimAtObject(cameraView, object, picture) {
  const origin = spriteOrigin(cameraView, object, picture);
  const cropOffset = {
    x: origin.x + picture.width / 2 - BUFFER_WIDTH / 2,
    y: origin.y + picture.height + object.y - BUFFER_HEIGHT / 2,
  };
  return {
    cameraView,
    cropOffset,
    windowRect: createWindowRect(CROP_ORIGIN_X + cropOffset.x, CROP_ORIGIN_Y + cropOffset.y),
  };
}

/** How many steps forward an object comes, by its place in the list. */
export const stepsForward = (index, count) => count - index;

/** Pixels of height as world units. */
export function worldHeight(pixels) {
  return pixels * LEVEL_HEIGHT / WALL_HEIGHT;
}

/**
 * Per-instance vertex data. It doesn't depend on the view.
 *
 * @param {import('./world.mjs').WorldObject[]} objects
 * @param {string[]} spriteNames
 * @returns {Float32Array} SPRITE_INSTANCE_FLOATS values per object
 */
export function spriteInstances(objects, spriteNames) {
  return new Float32Array(objects.flatMap(({ sprite, x, y, z, facing, walked }, i) => {
    const number = spriteNames.indexOf(sprite);
    if (number < 0) throw new Error(`unknown sprite: ${sprite}`);
    const cell = number * CELLS_PER_SPRITE
      + poseOf(walked) * COMPASS_VIEWS.length + (facing ?? 0) / 45;
    return [x, worldHeight(y), z, cell, stepsForward(i, objects.length)];
  }));
}

/**
 * What the shader needs to draw every sprite in one view, by cell index:
 * [u0,v0,u1,v1, width,height,0,0]. Each sprite has a cell for
 * every pose and facing; one without a walk shows its idle or standing picture.
 *
 * @param {object} manifest
 * @param {string[]} spriteNames
 * @param {number} azimuth
 * @param {number} [clock]  as for spritePicture()
 * @returns {Float32Array}
 */
export function spriteCells(manifest, spriteNames, azimuth, clock = 0) {
  return new Float32Array(spriteNames.flatMap((sprite) => (
    Array.from({ length: CELLS_PER_SPRITE }).flatMap((_, i) => {
      const pose = Math.floor(i / COMPASS_VIEWS.length);
      const rect = spritePicture(manifest, {
        sprite,
        facing: (i % COMPASS_VIEWS.length) * 45,
        walked: pose === 0 ? undefined : (pose - 0.5) * WALK_FRAME_SECONDS,
      }, azimuth, clock);
      const sheet = sheetFor(manifest, rect.sheet);
      const cell = new Array(CELL_FLOATS).fill(0);
      cell.splice(0, 6, ...normaliseRect(rect, sheet.width, sheet.height), rect.width, rect.height);
      return cell;
    })
  )));
}
