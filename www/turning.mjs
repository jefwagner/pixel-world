// Pure helpers for the turn between two neighbouring views: where the camera is
// part of the way through.
//
// Between the views nothing lines up with the pixel grid. At both ends the
// camera is exactly the still view's.
//
// Deliberately free of WebGPU and DOM calls so Node can import this module.
//
// Run the tests with: node --test tests/turning.test.mjs

import { CROP_ORIGIN_X, CROP_ORIGIN_Y, createWindowRect } from './projection.mjs';

// How long a turn of 45 degrees takes.
export const TURN_SECONDS = 0.3;

/**
 * The camera part of the way through a turn. It starts and stops gently, and
 * goes the short way round.
 *
 * The camera's snapped centre and the window's offset differ between the views,
 * so they ease too, or the picture would jump at one end. When the camera
 * follows an object, pass the result's cameraView to aimAtObject().
 *
 * @param {import('./projection.mjs').PlacedCamera} from
 * @param {import('./projection.mjs').PlacedCamera} to  a neighbouring view
 * @param {number} t  share of the time that has passed; below 0 is 0, above 1 is 1
 * @returns {import('./projection.mjs').PlacedCamera}
 */
export function turnCamera(from, to, t) {
  const [a, b] = [from.cameraView, to.cameraView];
  const turn = ((b.azimuth - a.azimuth + 540) % 360) - 180; // -180 to 180
  if (Math.abs(turn) !== 45) {
    throw new Error(`views must be 45 degrees apart: ${a.azimuth} and ${b.azimuth}`);
  }
  if (t <= 0) return from;
  if (t >= 1) return to;

  const done = t * t * (3 - 2 * t); // smoothstep
  const blend = (start, end) => start + (end - start) * done;
  const cropOffset = {
    x: blend(from.cropOffset.x, to.cropOffset.x),
    y: blend(from.cropOffset.y, to.cropOffset.y),
  };
  return {
    cameraView: {
      center: a.center.map((value, i) => blend(value, b.center[i])),
      azimuth: (a.azimuth + turn * done + 360) % 360,
      elevation: blend(a.elevation, b.elevation),
      stretchWidth: blend(a.stretchWidth, b.stretchWidth),
      stretchHeight: blend(a.stretchHeight, b.stretchHeight),
    },
    cropOffset,
    windowRect: createWindowRect(CROP_ORIGIN_X + cropOffset.x, CROP_ORIGIN_Y + cropOffset.y),
  };
}
