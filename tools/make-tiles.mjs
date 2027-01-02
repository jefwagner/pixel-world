// Write the demo's tile sheets and manifest to www/assets/basic/.
//
// Run with: node tools/make-tiles.mjs

import { mkdirSync, writeFileSync } from 'node:fs';

import { SPRITES } from './spriteArt.mjs';
import {
  PATTERNS, ROOF_PATTERNS, WALL_PATTERNS, buildTileset, encodePng,
} from './tileset.mjs';

const NAME = 'basic';
const outDir = new URL(`../www/assets/${NAME}/`, import.meta.url);

const { manifest, sheets } = buildTileset(
  NAME, PATTERNS, WALL_PATTERNS, SPRITES, ROOF_PATTERNS,
);

mkdirSync(outDir, { recursive: true });
for (const { name, file } of manifest.spritesheets) {
  writeFileSync(new URL(file, outDir), encodePng(sheets[name]));
}
writeFileSync(
  new URL(`${NAME}.json`, outDir),
  `${JSON.stringify(manifest, null, 2)}\n`,
);
console.log(
  `wrote ${Object.keys(manifest.tiles).length} tiles, ` +
  `${Object.keys(manifest.walls).length} walls, ` +
  `${Object.keys(manifest.roofs).length} roofs and ` +
  `${Object.keys(manifest.sprites).length} sprites to ${outDir.pathname}`,
);
