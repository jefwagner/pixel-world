// Build the pictures for the write-up: stills of the village, and the seams that
// snapping prevents.

import { INSTANCE_FLOATS, floorInstances, tileRects } from '../www/floor.mjs';
import {
  BUFFER_HEIGHT, BUFFER_WIDTH, VIEWS, createCamera, placeCamera,
} from '../www/projection.mjs';
import { composeScene, sceneSurfaces } from '../www/scene.mjs';
import { sceneParams, tileNames as namesOf, viewNameForAzimuth } from '../www/tiles.mjs';
import { parseWorld } from '../www/world.mjs';
import { buildReferences } from './references.mjs';

// Screen pixels per art pixel, in the stills and in the seams picture.
const STILL_SCALE = 4;
const SEAMS_SCALE = 8;

// Where the seams picture looks: a point 0.05 pixels across and 0.35 pixels down
// from the camera's grid. Within about a quarter of a pixel there are no seams.
// At exactly half, samples fall on the borders between texels, where rounding
// decides.
const SEAMS_TARGET = [3.9825, 0, 3.9875];
const SEAMS_VIEW = 'NE';
// The part of the buffer it shows, and the space between its two halves.
const SEAMS_PART = { x: 50, y: 45, width: 80, height: 60 };
const SEAMS_GAP = 2;

/**
 * Every picture, by file name.
 *
 * @param {{manifest: object, sheets: Record<string, import('../www/floor.mjs').Image>}} tileset
 * @param {Record<string, object>} worldFiles  parsed JSON by file name without '.json'
 * @returns {Record<string, import('../www/floor.mjs').Image>}
 */
export function buildPictures(tileset, worldFiles) {
  const { references, pictures } = buildReferences(tileset, worldFiles);
  const village = references.scenes.find(({ name }) => name === 'village');
  const stills = village.views.map(({ name, picture, window }) => [
    `village-${name.toLowerCase()}.png`,
    enlarge(cut(pictures[village.picture], {
      x: picture.x + window.x, y: picture.y + window.y, ...references.window,
    }), STILL_SCALE),
  ]);

  const { snapped, unsnapped } = seamsFrames(tileset, worldFiles.floor);
  const { width, height } = SEAMS_PART;
  const both = {
    width: 2 * width + SEAMS_GAP, height, data: new Uint8Array((2 * width + SEAMS_GAP) * height * 4),
  };
  both.data.fill(255);
  paste(cut(snapped, SEAMS_PART), both, 0);
  paste(cut(unsnapped, SEAMS_PART), both, width + SEAMS_GAP);
  return Object.fromEntries([...stills, ['seams.png', enlarge(both, SEAMS_SCALE)]]);
}

/**
 * The bare floor in a diagonal view, with and without snapping the camera, and
 * the frame that is predicted with snapping. Each is a whole buffer.
 *
 * @param {{manifest: object, sheets: Record<string, import('../www/floor.mjs').Image>}} tileset
 * @param {object} floorFile  parsed JSON of a flat world
 * @returns {Record<'snapped'|'unsnapped'|'predicted', import('../www/floor.mjs').Image>}
 */
export function seamsFrames({ manifest, sheets }, floorFile) {
  const world = parseWorld(floorFile, manifest);
  const tileNames = namesOf(manifest);
  const surfaces = sceneSurfaces([], world, tileNames);
  const view = VIEWS.find(({ azimuth }) => viewNameForAzimuth(azimuth) === SEAMS_VIEW);
  const cameraFor = (snap) => placeCamera(view, SEAMS_TARGET, { snap }).cameraView;
  const sample = (cameraView) => (
    sampleFloor({ manifest, sheets, tileNames, floors: surfaces.floors, cameraView })
  );
  return {
    snapped: sample(cameraFor(true)),
    unsnapped: sample(cameraFor(false)),
    predicted: composeScene({
      manifest, sheets, tileNames, surfaces, cameraView: cameraFor(true),
    }),
  };
}

// A flat floor, sampled as fs_scene in shader.wgsl does it: each pixel finds its
// place in a tile, and that gives the texel. composeScene() can't show an
// unsnapped camera, because it pastes whole cells.
function sampleFloor({ manifest, sheets, tileNames, floors, cameraView }) {
  const camera = createCamera(cameraView);
  const project = (x, z) => [
    (camera[0] * x + camera[8] * z + camera[12] + 1) / 2 * BUFFER_WIDTH,
    (1 - (camera[1] * x + camera[9] * z + camera[13])) / 2 * BUFFER_HEIGHT,
  ];
  const origin = project(0, 0);
  const [alongX, alongZ] = [project(1, 0), project(0, 1)].map((end) => (
    end.map((value, i) => value - origin[i])
  ));
  const det = alongX[0] * alongZ[1] - alongZ[0] * alongX[1];

  const [m00, m01, m10, m11, offsetX, offsetY, width, height, isDiagonal] = sceneParams(
    cameraView.azimuth,
  );
  const sheet = isDiagonal ? sheets.diagonal : sheets.cardinal;
  const rects = tileRects(manifest, tileNames, cameraView.azimuth);
  const instances = floorInstances(floors);
  const tileAt = new Map();
  for (let i = 0; i < instances.length; i += INSTANCE_FLOATS) {
    const [x, , z, tile] = instances.subarray(i, i + INSTANCE_FLOATS);
    tileAt.set(`${x},${z}`, tile);
  }

  const data = new Uint8Array(BUFFER_WIDTH * BUFFER_HEIGHT * 4);
  for (let y = 0; y < BUFFER_HEIGHT; y++) {
    for (let x = 0; x < BUFFER_WIDTH; x++) {
      const at = (y * BUFFER_WIDTH + x) * 4;
      data[at + 3] = 255;
      const [dx, dy] = [x + 0.5 - origin[0], y + 0.5 - origin[1]];
      const worldX = (alongZ[1] * dx - alongZ[0] * dy) / det;
      const worldZ = (alongX[0] * dy - alongX[1] * dx) / det;
      const tile = tileAt.get(`${Math.floor(worldX)},${Math.floor(worldZ)}`);
      if (tile === undefined) continue;

      const u = 1 - (worldZ - Math.floor(worldZ));
      const v = 1 - (worldX - Math.floor(worldX));
      const cellU = (m00 * u + m01 * v + offsetX) / width;
      const cellV = (m10 * u + m11 * v + offsetY) / height;
      const [u0, v0, u1, v1] = rects.subarray(tile * 4, tile * 4 + 4);
      const texelX = clamp(Math.floor((u0 + (u1 - u0) * cellU) * sheet.width), sheet.width);
      const texelY = clamp(Math.floor((v0 + (v1 - v0) * cellV) * sheet.height), sheet.height);
      const from = (texelY * sheet.width + texelX) * 4;
      data.set(sheet.data.subarray(from, from + 3), at); // the page can't show through
    }
  }
  return { width: BUFFER_WIDTH, height: BUFFER_HEIGHT, data };
}

const clamp = (value, size) => Math.max(0, Math.min(size - 1, value));

function cut(image, { x, y, width, height }) {
  const data = new Uint8Array(width * height * 4);
  for (let row = 0; row < height; row++) {
    const start = ((y + row) * image.width + x) * 4;
    data.set(image.data.subarray(start, start + width * 4), row * width * 4);
  }
  return { width, height, data };
}

function paste(image, target, left) {
  for (let y = 0; y < image.height; y++) {
    target.data.set(
      image.data.subarray(y * image.width * 4, (y + 1) * image.width * 4),
      (y * target.width + left) * 4,
    );
  }
}

function enlarge(image, scale) {
  const [width, height] = [image.width * scale, image.height * scale];
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const from = (Math.floor(y / scale) * image.width + Math.floor(x / scale)) * 4;
      data.set(image.data.subarray(from, from + 4), (y * width + x) * 4);
    }
  }
  return { width, height, data };
}
