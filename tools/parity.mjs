// Build the parity data: what the JavaScript modules compute, for the Rust port's tests
// to compare with. The Rust half is crates/core/tests/parity.rs.
//
// Everything is deterministic. 32-bit numbers are written with 9 digits, which is enough
// to get the same number back.

import { floorInstances, floorLayouts, tileRects } from '../www/floor.mjs';
import { VIEWS, createCamera, placeCamera } from '../www/projection.mjs';
import { roofCells, roofInstances } from '../www/roofs.mjs';
import { sceneSurfaces } from '../www/scene.mjs';
import {
  aimAtObject, followCamera, spriteCells, spriteInstances, spritePicture,
} from '../www/sprites.mjs';
import {
  roofNames, sceneParams, spriteNames, tileNames, validateManifest, wallNames,
} from '../www/tiles.mjs';
import {
  advanceTurn, neighbour, pressTurn, stillAt, turnCamera,
} from '../www/turning.mjs';
import { findObstacles, walk, walkHeading } from '../www/walking.mjs';
import { wallCells, wallInstances } from '../www/walls.mjs';
import { parseWorld } from '../www/world.mjs';
import { manifestCases, worldCases } from './parityCases.mjs';

const float32s = (values) => Array.from(values, (value) => Number(value.toPrecision(9)));

const camera = ({ cameraView, cropOffset, windowRect }) => ({
  center: float32s(cameraView.center),
  angles: [
    cameraView.azimuth, cameraView.elevation, cameraView.stretchWidth, cameraView.stretchHeight,
  ],
  crop: [cropOffset.x, cropOffset.y],
  window: float32s(windowRect),
  matrix: float32s(createCamera(cameraView)),
});

// A small generator with a fixed seed: mulberry32.
function randomNumbers(seed) {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
  };
}

/**
 * @param {object} manifest  validated
 * @param {Record<string, object>} worldFiles  parsed JSON by file name without '.json'
 * @returns {Record<string, object>} the contents of each data file, by name
 */
export function buildParity(manifest, worldFiles) {
  const worlds = Object.fromEntries(['floor', 'block', 'building', 'village'].map((name) => [
    name, parseWorld(worldFiles[name], manifest),
  ]));
  return {
    cameras: buildCameras(),
    cells: buildCells(manifest),
    errors: buildErrors(manifest),
    turns: buildTurns(manifest, worlds.village),
    walks: buildWalks(manifest, worlds.village),
    worlds: buildWorlds(manifest, worlds),
  };
}

// Every view at targets on the grid, between its points, on ties and off the map.
function buildCameras() {
  const targets = [
    [4, 4], [0, 0], [8, 6], [3.5, 4.5], [5.123, 7.891], [2.25, 0.75], [-1.3, 12.07],
    [0.5 / 14, 0.5 / 7], [9.0123456789, 3.3333333333],
  ];
  return VIEWS.flatMap((view, index) => targets.flatMap((target) => (
    [true, false].map((snap) => ({
      view: index, target, snap,
      ...camera(placeCamera(view, [target[0], 0, target[1]], { snap })),
    }))
  )));
}

// A time for each view, in seconds, near the moments when an idle changes frame.
const CLOCKS = [0.249, 0.25, 0.499, 0.5, 0.75, 0.999, 1, 61.3];

// What the shader reads for each view. It depends on the tileset alone, not the world.
function buildCells(manifest) {
  const [walls, roofs] = [wallNames(manifest), roofNames(manifest)];
  return VIEWS.map(({ azimuth }, index) => ({
    params: float32s(sceneParams(azimuth)),
    tiles: float32s(tileRects(manifest, tileNames(manifest), azimuth)),
    sprites: float32s(spriteCells(manifest, spriteNames(manifest), azimuth)),
    clock: CLOCKS[index],
    idling: float32s(spriteCells(manifest, spriteNames(manifest), azimuth, CLOCKS[index])),
    // By itself, and in the turns to the next view and the previous one.
    surfaces: [0, 1, -1].map((step) => {
      const other = VIEWS[neighbour(index, step)].azimuth;
      return {
        step,
        walls: float32s(wallCells(manifest, walls, azimuth, other)),
        roofs: float32s(roofCells(manifest, roofs, azimuth, other)),
      };
    }),
  }));
}

function buildErrors(manifest) {
  const messageOf = (run) => {
    try {
      run();
    } catch (error) {
      return error.message;
    }
    return null;
  };
  // Through JSON, because that is what a file holds: no undefined and no NaN.
  const plain = (value) => JSON.parse(JSON.stringify(value));
  return {
    manifests: manifestCases(manifest).map((json) => ({
      json: plain(json), message: messageOf(() => validateManifest(plain(json))),
    })),
    worlds: worldCases().map((json) => ({
      json: plain(json), message: messageOf(() => parseWorld(plain(json), manifest)),
    })),
  };
}

// The camera in all 16 turns, following the player and free, and how turns move.
function buildTurns(manifest, village) {
  const points = [0, 0.1, 0.25, 0.45, 0.4999, 0.5, 0.55, 0.75, 0.9, 1];
  const player = { ...village.objects[village.player], x: 8.37, z: 5.61 };
  const target = [7.77, 0, 6.13];
  const cameras = VIEWS.flatMap((from, index) => [1, -1].flatMap((step) => {
    const to = VIEWS[neighbour(index, step)];
    return points.map((done) => {
      const pictures = done < 0.5 ? from : to;
      const turned = turnCamera(
        followCamera(from, player, manifest), followCamera(to, player, manifest), done,
      );
      return {
        view: index, step, done,
        followed: camera(aimAtObject(
          turned.cameraView, player, spritePicture(manifest, player, pictures.azimuth),
        )),
        free: camera(turnCamera(placeCamera(from, target), placeCamera(to, target), done)),
      };
    });
  }));

  // Presses by frame number. The frame lengths are those of three common screens, and
  // the longest frame allowed.
  const motions = [
    { name: 'single', presses: { 0: 1 } },
    { name: 'double', presses: { 0: 1, 4: 1 } },
    { name: 'reversed', presses: { 0: 1, 4: -1 } },
    { name: 'double back', presses: { 0: -1, 2: -1 } },
    { name: 'latest wins', presses: { 0: -1, 1: -1, 3: 1, 9: 1 } },
  ].flatMap(({ name, presses }, i) => [1 / 30, 1 / 60, 1 / 144, 0.1].map((seconds) => {
    let heading = stillAt((7 + i) % VIEWS.length);
    const start = heading.viewIndex;
    const frames = [];
    for (let frame = 0; frame < 1.2 / seconds; frame++) {
      if (presses[frame]) heading = pressTurn(heading, presses[frame]);
      heading = advanceTurn(heading, seconds);
      const { viewIndex, step, done, speed, next } = heading;
      frames.push([viewIndex, step, done, speed, next]);
      if (step === 0 && frame > 10) break;
    }
    return { name, start, presses: Object.entries(presses).map(([frame, step]) => [
      Number(frame), step,
    ]), seconds, frames };
  }));
  return { player: { x: player.x, z: player.z }, target: [target[0], target[2]], cameras, motions };
}

const KEYS = ['up', 'down', 'left', 'right'];

// Walks in the village. Each frame is [held keys as bits, x, z, facing, walked], with -1
// while standing.
function buildWalks(manifest, village) {
  const obstacles = findObstacles(village, manifest, village.player);
  const random = randomNumbers(20261230);
  const steps = [1 / 60, 1 / 60, 1 / 30, 1 / 144, 0.1];

  const run = (name, start, legs) => {
    let object = { ...village.objects[village.player], ...start };
    return {
      name,
      start: [object.x, object.z],
      legs: legs.map(({ view, keys, seconds, count }) => {
        const held = Object.fromEntries(KEYS.map((key, i) => [key, Boolean(keys & (1 << i))]));
        const heading = walkHeading(held, VIEWS[view].azimuth);
        const frames = Array.from({ length: count }, () => {
          object = walk(object, heading, seconds, obstacles);
          return [object.x, object.z, object.facing, object.walked ?? -1];
        });
        return { view, keys, seconds, frames };
      }),
    };
  };

  // Random walks all over the village, so that every kind of obstacle is met.
  const starts = [[8.5, 5.25], [2.5, 5.5], [13.2, 5.5], [9.5, 7.2], [3.2, 9.4], [1.5, 8.5]];
  const walks = starts.map(([x, z], i) => run(`random ${i}`, { x, z }, (
    Array.from({ length: 12 }, () => ({
      view: Math.floor(random() * 8),
      keys: 1 + Math.floor(random() * 15),
      seconds: steps[Math.floor(random() * steps.length)],
      count: 20 + Math.floor(random() * 25),
    }))
  )));
  // Bits: 1 is up, 2 down, 4 left, 8 right. In view N, up is +x and right is +z.
  const leg = (keys, count, seconds = 1 / 60) => ({ view: 0, keys, seconds, count });
  walks.push(
    run('through the gate and back', { x: 12.8, z: 6 }, [leg(1, 60), leg(0, 2), leg(2, 60)]),
    run('against a gatepost', { x: 12.8, z: 4.9 }, [leg(1, 60)]),
    run('along a wall', { x: 9.4, z: 1.2 }, [leg(9, 60), leg(1, 20, 0.1)]),
    run('into the corner of the houses', { x: 9.4, z: 3.2 }, [leg(5, 40), leg(1, 40)]),
    run('round a tree', { x: 13.4, z: 8.4 }, [leg(8, 60), leg(10, 40)]),
    run('round a bush', { x: 9.72, z: 3.4 }, [leg(8, 60)]),
    run('along the sloped house', { x: 5.4, z: 0.6 }, [leg(9, 60), leg(1, 20)]),
    run('off the map', { x: 15, z: 11 }, [leg(9, 40, 0.1)]),
  );
  return {
    obstacles: {
      radius: obstacles.radius,
      width: obstacles.width,
      depth: obstacles.depth,
      blocks: obstacles.blocks.map(({ x, z }) => [x, z]),
      circles: obstacles.circles.map(({ x, z, radius }) => [x, z, radius]),
    },
    walks,
  };
}

// What each world file says, and what is drawn for it on each of its floors.
function buildWorlds(manifest, worlds) {
  const [tiles, walls, roofs, sprites] = [
    tileNames(manifest), wallNames(manifest), roofNames(manifest), spriteNames(manifest),
  ];
  return Object.values(worlds).map((world) => {
    const surfaces = sceneSurfaces(world.blocks, world, tiles, world.slopes);
    const gables = (side) => surfaces.gables.filter(({ tall }) => tall === side);
    const place = (view) => (world.player === null
      ? placeCamera(view, [world.width / 2, 0, world.depth / 2])
      : followCamera(view, world.objects[world.player], manifest));
    return {
      world,
      layouts: floorLayouts(world, tiles).map(({ name, tiles: numbers }) => ({
        name, tiles: numbers.join(''),
      })),
      surfaces: {
        walls: surfaces.walls,
        leftGables: gables('left'),
        rightGables: gables('right'),
      },
      floorInstances: float32s(floorInstances(surfaces.floors)),
      wallInstances: float32s(wallInstances(
        [...surfaces.walls, ...gables('left'), ...gables('right')], walls,
      )),
      roofInstances: float32s(roofInstances(surfaces.slopes, roofs)),
      spriteInstances: float32s(spriteInstances(world.objects, sprites)),
      cameras: VIEWS.map((view) => camera(place(view))),
    };
  });
}
