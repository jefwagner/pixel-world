// Checks the predicted turns that the Rust renderer is compared with, in
// crates/render/tests/turns.rs. Run with: node --test tests/turns.test.mjs

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { SPRITES } from '../tools/spriteArt.mjs';
import {
  PATTERNS, ROOF_PATTERNS, WALL_PATTERNS, buildTileset, encodePng,
} from '../tools/tileset.mjs';
import { buildTurns, turnsIn } from '../tools/turns.mjs';
import { BUFFER_WIDTH } from '../www/projection.mjs';
import { composeScene, sceneSurfaces } from '../www/scene.mjs';
import { diffRgb } from '../www/snapshotPixels.mjs';
import { tileNames as namesOf } from '../www/tiles.mjs';
import { readWorld } from './worldFiles.mjs';

const tileset = buildTileset('basic', PATTERNS, WALL_PATTERNS, SPRITES, ROOF_PATTERNS);
const village = readWorld('village', tileset.manifest);

test('the first and last frames of the predicted turns are the still views', () => {
  const tileNames = namesOf(tileset.manifest);
  const surfaces = sceneSurfaces(village.blocks, village, tileNames, village.slopes);
  const compose = (cameraView) => composeScene({
    ...tileset, tileNames, surfaces, cameraView, blocks: village.blocks, objects: village.objects,
  });
  const turns = turnsIn(tileset, village);
  assert.equal(turns.length, 16);
  for (const { from, step, start, end, frameAt } of turns) {
    for (const [camera, done] of [[start, 0], [end, 1]]) {
      assert.deepEqual(
        diffRgb(frameAt(done).data, compose(camera).data, BUFFER_WIDTH),
        { count: 0, first: null }, `view ${from}, step ${step}, at ${done}`,
      );
    }
  }
});

test('the committed picture of the turns is up to date', () => {
  const committed = readFileSync(new URL('../crates/render/tests/data/turns.png', import.meta.url));
  assert.ok(
    committed.equals(encodePng(buildTurns(tileset, village))), 'run node tools/make-turns.mjs',
  );
});
