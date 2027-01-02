// Tests for the reference scenes. Run with: node --test tests/references.test.mjs

import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';

import { REFERENCE_SCENES, buildReferences } from '../tools/references.mjs';
import { SPRITES } from '../tools/spriteArt.mjs';
import {
  PATTERNS, ROOF_PATTERNS, WALL_PATTERNS, buildTileset,
} from '../tools/tileset.mjs';
import { composeScene, sceneSurfaces } from '../www/scene.mjs';
import { COMPASS_VIEWS, tileNames as namesOf } from '../www/tiles.mjs';
import { findObstacles } from '../www/walking.mjs';
import { decodePng } from '../tools/png.mjs';
import { readWorld, worldFiles } from './worldFiles.mjs';

const tileset = buildTileset('basic', PATTERNS, WALL_PATTERNS, SPRITES, ROOF_PATTERNS);
const { manifest } = tileset;
const tileNames = namesOf(manifest);

const built = buildReferences(tileset, worldFiles);
// What a reader of the files gets: no undefined, no typed arrays.
const references = JSON.parse(JSON.stringify(built.references));
const { pictures } = built;

const DIRECTORY = new URL('../references/', import.meta.url);
const sceneNamed = (name) => {
  const scene = references.scenes.find((each) => each.name === name);
  assert.ok(scene, `there is a scene called ${name}`);
  return scene;
};
const worldNameOf = ({ world }) => /^www\/worlds\/(.+)\.json$/.exec(world)[1];

// A rectangle of an image, as its own tightly packed bytes.
function cut({ width, data }, left, top, wide, high) {
  const out = new Uint8Array(wide * high * 4);
  for (let y = 0; y < high; y++) {
    const from = ((top + y) * width + left) * 4;
    out.set(data.subarray(from, from + wide * 4), y * wide * 4);
  }
  return out;
}

const viewPixels = (scene, { picture }) => cut(
  pictures[scene.picture], picture.x, picture.y,
  references.buffer.width, references.buffer.height,
);

// Written from notes/reference-scenes.md, not shared with the demo's own.
function fnv1a(bytes) {
  let h = 2166136261n;
  for (const byte of bytes) h = ((h ^ BigInt(byte)) * 16777619n) & 0xffffffffn;
  return h.toString(16).padStart(8, '0');
}

// Draw a view from what the JSON and the world file say, and nothing else.
function redraw(scene, view, { objects = scene.objects, bare = false, tiles = tileset } = {}) {
  const world = readWorld(worldNameOf(scene), manifest);
  const [blocks, slopes] = bare ? [[], []] : [world.blocks, world.slopes];
  const { azimuth, elevation, stretchWidth, stretchHeight } = references.views
    .find(({ name }) => name === view.name);
  return composeScene({
    manifest: tiles.manifest,
    sheets: tiles.sheets,
    tileNames,
    surfaces: sceneSurfaces(blocks, world, tileNames, slopes),
    cameraView: { center: view.center, azimuth, elevation, stretchWidth, stretchHeight },
    blocks,
    objects,
  }).data;
}

function pixelsThatDiffer(a, b) {
  let count = 0;
  for (let i = 0; i < a.length; i += 4) {
    if (a[i] !== b[i] || a[i + 1] !== b[i + 1] || a[i + 2] !== b[i + 2]) count++;
  }
  return count;
}

test('the references cover five scenes in all eight views', () => {
  const names = ['floor', 'block', 'building', 'village', 'village-alley'];
  assert.deepEqual(REFERENCE_SCENES.map(({ name }) => name), names);
  assert.deepEqual(references.scenes.map(({ name }) => name), names);
  assert.deepEqual(references.views.map(({ name }) => name), COMPASS_VIEWS);
  for (const scene of references.scenes) {
    assert.deepEqual(scene.views.map(({ name }) => name), COMPASS_VIEWS, scene.name);
  }
  assert.deepEqual(
    [...new Set(references.scenes.map(worldNameOf))].sort(),
    Object.keys(worldFiles).sort(),
    'every world is used',
  );
});

test('the first four scenes match the confirmed baselines', () => {
  const note = readFileSync(new URL('../notes/snapshot-baselines.md', import.meta.url), 'utf8');
  const headings = {
    floor: 'Bare floor', block: 'One block', building: 'Building', village: 'Village',
  };
  for (const [name, heading] of Object.entries(headings)) {
    const section = note.split('\n## ').find((part) => part.startsWith(heading));
    const rows = [...section.matchAll(
      /^\| ([NESW]{1,2})\b[^|]*\| `([0-9a-f]{8})` \|(?: `([0-9a-f]{8})` \|)?$/gm,
    )];
    assert.equal(rows.length, 8, `${heading} has eight rows`);
    const { views } = sceneNamed(name);
    for (const [, viewName, full, inWindow] of rows) {
      const view = views.find((each) => each.name === viewName);
      assert.equal(view.hash, full, `${name} ${viewName}`);
      if (name === 'block') assert.equal(inWindow, undefined, 'the note has gained window hashes');
      else assert.equal(view.windowHash, inWindow, `${name} ${viewName} window`);
    }
  }
});

test("each view's hashes can be worked out from its picture", () => {
  assert.equal(fnv1a(Buffer.from('foobar')), 'bf9cf968', 'a published FNV-1a value');
  const { buffer, window } = references;
  assert.deepEqual([buffer, window], [{ width: 180, height: 150 }, { width: 160, height: 120 }]);
  for (const scene of references.scenes) {
    for (const view of scene.views) {
      const label = `${scene.name} ${view.name}`;
      const pixels = viewPixels(scene, view);
      assert.equal(fnv1a(pixels), view.hash, label);

      const { x, y } = view.window;
      assert.ok(Number.isInteger(x) && Number.isInteger(y), `${label} at whole pixels`);
      assert.ok(x >= 0 && x + window.width <= buffer.width, `${label} fits across`);
      assert.ok(y >= 0 && y + window.height <= buffer.height, `${label} fits down`);
      const seen = cut({ ...buffer, data: pixels }, x, y, window.width, window.height);
      assert.equal(fnv1a(seen), view.windowHash, `${label} window`);
    }
  }
  assert.equal(references.scenes.length, 5);
});

test('the JSON is enough to redraw every view', () => {
  for (const scene of references.scenes) {
    for (const view of scene.views) {
      assert.equal(
        pixelsThatDiffer(redraw(scene, view), viewPixels(scene, view)), 0,
        `${scene.name} ${view.name}`,
      );
    }
  }
  assert.equal(references.scenes.length, 5);
});

// The tileset with one more sprite, 'marked': the hero in a colour that nothing
// else has, so that its pixels can be counted even where the colours would match.
const MARK = [255, 0, 255];
function markedTileset() {
  const { sheet } = manifest.sprites.hero.pictures.N;
  const data = tileset.sheets[sheet].data.slice();
  for (let i = 0; i < data.length; i += 4) if (data[i + 3] > 0) data.set(MARK, i);
  const marked = JSON.parse(JSON.stringify(manifest.sprites.hero), (key, value) => (
    key === 'sheet' ? 'marked' : value
  ));
  return {
    manifest: { ...manifest, sprites: { ...manifest.sprites, marked } },
    sheets: { ...tileset.sheets, marked: { ...tileset.sheets[sheet], data } },
  };
}

function countMarked(data) {
  let count = 0;
  for (let i = 0; i < data.length; i += 4) {
    if (MARK.every((channel, c) => data[i + c] === channel)) count++;
  }
  return count;
}

test('in the alley, the hero is partly hidden in every view but W', () => {
  const scene = sceneNamed('village-alley');
  const world = readWorld('village', manifest);
  const hero = scene.objects[world.player];
  assert.equal(hero.sprite, 'hero');
  assert.ok(hero.walked > 0, 'in mid-step');

  const { radius, blocks, circles } = findObstacles(
    { ...world, objects: scene.objects }, manifest, world.player,
  );
  for (const { x, z } of blocks) {
    const [dx, dz] = [hero.x, hero.z].map((at, i) => (
      at - Math.max([x, z][i], Math.min([x, z][i] + 1, at))
    ));
    assert.ok(Math.hypot(dx, dz) >= radius, `clear of the block at ${x},${z}`);
  }
  for (const circle of circles) {
    assert.ok(Math.hypot(hero.x - circle.x, hero.z - circle.z) >= radius + circle.radius);
  }

  const tiles = markedTileset();
  const marked = { ...hero, sprite: 'marked' };
  const objects = scene.objects.map((object) => (object === hero ? marked : object));
  for (const view of scene.views) {
    const shown = countMarked(redraw(scene, view, { tiles, objects }));
    const whole = countMarked(redraw(scene, view, { tiles, objects: [marked], bare: true }));
    assert.ok(shown > 0, `${view.name} shows some of the hero`);
    if (view.name === 'W') assert.equal(shown, whole, `${view.name} shows it all`);
    else assert.ok(shown < whole, `${view.name} hides some of the hero`);
  }
});

// Equal, but for rounding in the last digits of numbers.
function assertClose(actual, expected, place) {
  if (typeof expected === 'number' && typeof actual === 'number') {
    assert.ok(Math.abs(actual - expected) <= 1e-9, `${place}: ${actual}, expected ${expected}`);
  } else if (expected !== null && typeof expected === 'object') {
    assert.ok(actual !== null && typeof actual === 'object', place);
    assert.equal(Array.isArray(actual), Array.isArray(expected), place);
    assert.deepEqual(Object.keys(actual), Object.keys(expected), place);
    for (const key of Object.keys(expected)) {
      assertClose(actual[key], expected[key], `${place}.${key}`);
    }
  } else {
    assert.equal(actual, expected, place);
  }
}

test('the committed references are up to date', () => {
  const advice = 'run node tools/make-references.mjs';
  assert.ok(existsSync(DIRECTORY), advice);
  const files = references.scenes.map(({ picture }) => picture);
  assert.equal(files.length, 5);
  assert.deepEqual(readdirSync(DIRECTORY).sort(), [...files, 'references.json'].sort(), advice);

  assertClose(
    JSON.parse(readFileSync(new URL('references.json', DIRECTORY), 'utf8')), references,
    `${advice}: references`,
  );
  for (const file of files) {
    const { width, height, data } = decodePng(readFileSync(new URL(file, DIRECTORY)));
    assert.deepEqual([width, height], [pictures[file].width, pictures[file].height], advice);
    assert.ok(Buffer.from(data).equals(Buffer.from(pictures[file].data)), `${file}: ${advice}`);
  }
});
