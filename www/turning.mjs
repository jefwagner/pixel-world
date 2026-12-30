// Pure helpers for the turn between two neighbouring views: which turn is under
// way, and where the camera is part of the way through.
//
// Between the views nothing lines up with the pixel grid. At both ends the
// camera is exactly the still view's.
//
// Deliberately free of WebGPU and DOM calls so Node can import this module.
//
// Run the tests with: node --test tests/turning.test.mjs

import { CROP_ORIGIN_X, CROP_ORIGIN_Y, VIEWS, createWindowRect } from './projection.mjs';

// How long a single turn of 45 degrees takes.
export const TURN_SECONDS = 0.3;

// How fast a turn speeds up and brakes, in turns per second squared. Speeding up
// for the first half and braking for the second takes TURN_SECONDS.
const ACCELERATION = 4 / TURN_SECONDS ** 2;

// Motion is worked out in steps of at most this many seconds, so that it doesn't
// depend on the frame rate.
const TIME_STEP = 0.0005;

/**
 * The camera part of the way through a turn, which goes the short way round.
 *
 * The camera's snapped centre and the window's offset differ between the views,
 * so they change gradually too, or the picture would jump at one end. When the camera
 * follows an object, pass the result's cameraView to aimAtObject().
 *
 * @param {import('./projection.mjs').PlacedCamera} from
 * @param {import('./projection.mjs').PlacedCamera} to  a neighbouring view
 * @param {number} done  share of the turn completed; below 0 is 0, above 1 is 1
 * @returns {import('./projection.mjs').PlacedCamera}
 */
export function turnCamera(from, to, done) {
  const [a, b] = [from.cameraView, to.cameraView];
  const turn = ((b.azimuth - a.azimuth + 540) % 360) - 180; // -180 to 180
  if (Math.abs(turn) !== 45) {
    throw new Error(`views must be 45 degrees apart: ${a.azimuth} and ${b.azimuth}`);
  }
  if (done <= 0) return from;
  if (done >= 1) return to;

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

/**
 * Which way the camera looks: a still view, or a turn under way.
 *
 * @typedef {Object} Heading
 * @property {number} viewIndex  the view it's in, or that the turn started from
 * @property {number} step       1 or -1 while turning to a neighbour, 0 when still
 * @property {number} done       share of the turn completed
 * @property {number} speed      turns per second
 * @property {number} next       the remembered press: 1, -1, or 0 for none
 */

/** Looking at one view, with no turn under way. */
export const stillAt = (viewIndex) => ({ viewIndex, step: 0, done: 0, speed: 0, next: 0 });

/**
 * Start a turn, or remember the press if one is under way. Only the latest press
 * is remembered, so the view doesn't go on turning long after the keys stop.
 *
 * @param {Heading} heading
 * @param {1 | -1} step  1 turns towards the next entry of VIEWS, -1 the previous
 * @returns {Heading}
 */
export function pressTurn(heading, step) {
  return heading.step === 0 ? { ...stillAt(heading.viewIndex), step } : { ...heading, next: step };
}

/**
 * Let time pass. A turn speeds up, and brakes only as it nears the last view it's
 * heading for. So a remembered press the same way carries on through the view
 * between without stopping, and one the other way stops there and turns back.
 *
 * @param {Heading} heading
 * @param {number} seconds
 * @returns {Heading}
 */
export function advanceTurn(heading, seconds) {
  let { viewIndex, step, done, speed, next } = heading;
  const steps = Math.ceil(seconds / TIME_STEP);
  const dt = seconds / steps;
  for (let i = 0; i < steps && step !== 0; i++) {
    const left = 1 - done + (next === step ? 1 : 0);
    // Never faster than it can still brake from.
    speed = Math.min(speed + ACCELERATION * dt, Math.sqrt(2 * ACCELERATION * left));
    done += speed * dt;
    if (done < 1) continue;

    viewIndex = neighbour(viewIndex, step);
    if (next === step) {
      done -= 1;
      next = 0;
    } else {
      ({ step, done, speed, next } = { ...stillAt(viewIndex), step: next });
    }
  }
  return { viewIndex, step, done, speed, next };
}

/** The view one step away from another, by index. */
export function neighbour(viewIndex, step) {
  return (viewIndex + step + VIEWS.length) % VIEWS.length;
}

// When each pixel of a 4 x 4 block switches, first to last. Neighbours are far
// apart in time, so the pixels that have switched are always spread out.
const SWITCH_ORDER = [
  0, 8, 2, 10,
  12, 4, 14, 6,
  3, 11, 1, 9,
  15, 7, 13, 5,
];

/**
 * Whether a pixel of the scene buffer shows the new view's cells yet. Each pixel
 * of a 4 x 4 block switches at its own moment, spread evenly over the turn.
 *
 * hasSwitched() in shader.wgsl repeats this.
 *
 * @param {number} x
 * @param {number} y
 * @param {number} done  share of the turn completed
 * @returns {boolean}
 */
export function hasSwitched(x, y, done) {
  return done > (SWITCH_ORDER[(y % 4) * 4 + x % 4] + 0.5) / 16;
}
