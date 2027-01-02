// Write the predicted turns that the Rust renderer is compared with.
// tests/turns.test.mjs checks that the committed picture is up to date.
//
// Run it with: node tools/make-turns.mjs

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';

import { parseWorld } from '../www/world.mjs';
import { SPRITES } from './spriteArt.mjs';
import {
  PATTERNS, ROOF_PATTERNS, WALL_PATTERNS, buildTileset, encodePng,
} from './tileset.mjs';
import { buildTurns } from './turns.mjs';

const tileset = buildTileset('basic', PATTERNS, WALL_PATTERNS, SPRITES, ROOF_PATTERNS);
const village = JSON.parse(
  readFileSync(new URL('../www/worlds/village.json', import.meta.url), 'utf8'),
);
const png = encodePng(buildTurns(tileset, parseWorld(village, tileset.manifest)));
const out = new URL('../crates/render/tests/data/', import.meta.url);
mkdirSync(out, { recursive: true });
writeFileSync(new URL('turns.png', out), png);
console.log(`turns.png: ${png.length} bytes`);
