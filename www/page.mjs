// What the page around the demo needs: the picture's size and the messages.
// Pure, so that Node can test it.

import { SCREEN_HEIGHT, SCREEN_WIDTH } from './projection.mjs';

/**
 * The largest whole-number scale at which the picture fits, and at least 1.
 *
 * The scale counts real screen pixels, so that every art pixel is an equal
 * square on high-density screens and with browser zoom too.
 *
 * @param {Object} room
 * @param {number} room.width       CSS pixels
 * @param {number} room.height      CSS pixels
 * @param {number} room.pixelRatio  screen pixels per CSS pixel
 * @returns {{
 *   scale: number, width: number, height: number, cssWidth: number, cssHeight: number,
 * }} width and height are in screen pixels
 */
export function fitPicture({ width, height, pixelRatio }) {
  const scale = Math.max(1, Math.floor(Math.min(
    width * pixelRatio / SCREEN_WIDTH, height * pixelRatio / SCREEN_HEIGHT,
  )));
  return {
    scale,
    width: SCREEN_WIDTH * scale,
    height: SCREEN_HEIGHT * scale,
    cssWidth: SCREEN_WIDTH * scale / pixelRatio,
    cssHeight: SCREEN_HEIGHT * scale / pixelRatio,
  };
}

/** Thrown when the browser has no usable WebGPU. */
export class NoWebGpuError extends Error {
  name = 'NoWebGpuError';
}

/**
 * What to tell a visitor, in plain words. The details belong in the console.
 *
 * @param {unknown} error
 * @returns {string}
 */
export function failureMessage(error) {
  if (error instanceof NoWebGpuError) {
    return "This demo needs WebGPU, which this browser doesn't offer. " +
      'Try a current version of Chrome, Edge or Safari on a computer.';
  }
  return "The demo couldn't load. Try reloading the page.";
}
