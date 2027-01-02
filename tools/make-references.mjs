// Write the reference scenes to references/. Run it after any deliberate change
// to the picture, and update notes/snapshot-baselines.md too.
//
// Run with: node tools/make-references.mjs

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';

import { REFERENCE_SCENES, buildReferences } from './references.mjs';
import { SPRITES } from './spriteArt.mjs';
import {
  PATTERNS, ROOF_PATTERNS, WALL_PATTERNS, buildTileset, encodePng,
} from './tileset.mjs';

const worldsDir = new URL('../www/worlds/', import.meta.url);
const outDir = new URL('../references/', import.meta.url);

const worldFiles = Object.fromEntries(REFERENCE_SCENES.map(({ world }) => [
  world, JSON.parse(readFileSync(new URL(`${world}.json`, worldsDir), 'utf8')),
]));
const { references, pictures } = buildReferences(
  buildTileset('basic', PATTERNS, WALL_PATTERNS, SPRITES, ROOF_PATTERNS), worldFiles,
);

mkdirSync(outDir, { recursive: true });
for (const [file, picture] of Object.entries(pictures)) {
  writeFileSync(new URL(file, outDir), encodePng(picture));
}
writeFileSync(new URL('references.json', outDir), `${JSON.stringify(references, null, 2)}\n`);
console.log(`wrote ${references.scenes.length} scenes to ${outDir.pathname}`);
