// Build the reference scenes: pictures and hashes that any renderer of the same
// worlds can be checked against. notes/reference-scenes.md describes the result.

import {
  BUFFER_HEIGHT, BUFFER_WIDTH, CROP_ORIGIN_X, CROP_ORIGIN_Y, PIX_WU, SCREEN_HEIGHT, SCREEN_WIDTH,
  VIEWS, placeCamera,
} from '../www/projection.mjs';
import { composeScene, sceneSurfaces } from '../www/scene.mjs';
import { summarise } from '../www/snapshotPixels.mjs';
import { followCamera } from '../www/sprites.mjs';
import { tileNames as namesOf, viewNameForAzimuth } from '../www/tiles.mjs';
import { parseWorld } from '../www/world.mjs';

// Views in each row of a picture.
const COLUMNS = 4;

/** Each scene's name, its world, and the player's changed fields, if any. */
export const REFERENCE_SCENES = [
  { name: 'floor', world: 'floor' },
  { name: 'block', world: 'block' },
  { name: 'building', world: 'building' },
  { name: 'village', world: 'village' },
  // In mid-step between two houses, and partly hidden in every view but E and W.
  {
    name: 'village-alley',
    world: 'village',
    player: { x: 9.5, z: 1.5, facing: 180, walked: 0.4 },
  },
];

/**
 * Draw every reference scene in all eight views.
 *
 * @param {{manifest: object, sheets: Record<string, import('../www/floor.mjs').Image>}} tileset
 * @param {Record<string, object>} worldFiles  parsed JSON by file name without '.json'
 * @returns {{
 *   references: object,
 *   pictures: Record<string, import('../www/floor.mjs').Image>,
 * }} the contents of references.json, and the pictures by file name
 */
export function buildReferences({ manifest, sheets }, worldFiles) {
  const tileNames = namesOf(manifest);
  const pictures = {};

  const scenes = REFERENCE_SCENES.map(({ name, world: worldName, player }) => {
    const world = parseWorld(worldFiles[worldName], manifest);
    const objects = world.objects.map((object, i) => (
      i === world.player ? { ...object, ...player } : object
    ));
    const surfaces = sceneSurfaces(world.blocks, world, tileNames, world.slopes);
    const sheet = emptySheet();
    const file = `${name}.png`;
    pictures[file] = sheet;

    const views = VIEWS.map((view, i) => {
      const { cameraView, cropOffset } = world.player === null
        ? placeCamera(view, [world.width / 2, 0, world.depth / 2])
        : followCamera(view, objects[world.player], manifest);
      const frame = composeScene({
        manifest, sheets, tileNames, surfaces, cameraView, blocks: world.blocks, objects,
      });
      const picture = {
        x: (i % COLUMNS) * BUFFER_WIDTH, y: Math.floor(i / COLUMNS) * BUFFER_HEIGHT,
      };
      copyRect(frame, { x: 0, y: 0 }, sheet, picture, BUFFER_WIDTH, BUFFER_HEIGHT);

      // Snapping leaves whole pixels, give or take rounding.
      const window = {
        x: Math.round(CROP_ORIGIN_X + cropOffset.x), y: Math.round(CROP_ORIGIN_Y + cropOffset.y),
      };
      const seen = emptyImage(SCREEN_WIDTH, SCREEN_HEIGHT);
      copyRect(frame, window, seen, { x: 0, y: 0 }, SCREEN_WIDTH, SCREEN_HEIGHT);
      return {
        name: viewNameForAzimuth(view.azimuth),
        center: [...cameraView.center],
        picture,
        window,
        hash: hashOf(frame),
        windowHash: hashOf(seen),
      };
    });
    return { name, world: `www/worlds/${worldName}.json`, picture: file, objects, views };
  });

  return {
    references: {
      version: 1,
      buffer: { width: BUFFER_WIDTH, height: BUFFER_HEIGHT },
      window: { width: SCREEN_WIDTH, height: SCREEN_HEIGHT },
      pixelsPerUnit: PIX_WU,
      views: VIEWS.map(({ azimuth, elevation, stretchWidth, stretchHeight }) => ({
        name: viewNameForAzimuth(azimuth), azimuth, elevation, stretchWidth, stretchHeight,
      })),
      scenes,
    },
    pictures,
  };
}

const emptyImage = (width, height) => ({
  width, height, data: new Uint8Array(width * height * 4),
});

const emptySheet = () => emptyImage(
  COLUMNS * BUFFER_WIDTH, Math.ceil(VIEWS.length / COLUMNS) * BUFFER_HEIGHT,
);

const hashOf = (image) => summarise({ ...image, format: 'rgba8unorm' }).hash;

function copyRect(source, from, target, to, width, height) {
  for (let y = 0; y < height; y++) {
    const start = ((from.y + y) * source.width + from.x) * 4;
    target.data.set(
      source.data.subarray(start, start + width * 4),
      ((to.y + y) * target.width + to.x) * 4,
    );
  }
}
