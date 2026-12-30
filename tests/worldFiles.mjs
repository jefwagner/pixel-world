// The demo's world files, read from disk for the tests. Not a test itself.

import { readFileSync, readdirSync } from 'node:fs';

import { parseWorld } from '../www/world.mjs';

const WORLDS = new URL('../www/worlds/', import.meta.url);

/** The parsed JSON of every world file, by file name without '.json'. */
export const worldFiles = Object.fromEntries(
  readdirSync(WORLDS).filter((file) => file.endsWith('.json')).map((file) => [
    file.slice(0, -'.json'.length), JSON.parse(readFileSync(new URL(file, WORLDS), 'utf8')),
  ]),
);

/** Where a path inside a world file leads. */
export const resolveFromWorlds = (path) => new URL(path, WORLDS).href;

export const readWorld = (name, manifest) => parseWorld(worldFiles[name], manifest);
