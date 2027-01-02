// Write the write-up's pictures to notes/pictures/.
//
// Run with: node tools/make-pictures.mjs

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';

import { buildPictures } from './pictures.mjs';
import { REFERENCE_SCENES } from './references.mjs';
import { SPRITES } from './spriteArt.mjs';
import {
  PATTERNS, ROOF_PATTERNS, WALL_PATTERNS, buildTileset, encodePng,
} from './tileset.mjs';

const worldsDir = new URL('../www/worlds/', import.meta.url);
const outDir = new URL('../notes/pictures/', import.meta.url);

const worldFiles = Object.fromEntries(REFERENCE_SCENES.map(({ world }) => [
  world, JSON.parse(readFileSync(new URL(`${world}.json`, worldsDir), 'utf8')),
]));
const pictures = buildPictures(
  buildTileset('basic', PATTERNS, WALL_PATTERNS, SPRITES, ROOF_PATTERNS), worldFiles,
);

mkdirSync(outDir, { recursive: true });
for (const [file, picture] of Object.entries(pictures)) {
  writeFileSync(new URL(file, outDir), encodePng(picture));
}
console.log(`wrote ${Object.keys(pictures).length} pictures to ${outDir.pathname}`);
