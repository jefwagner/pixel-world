import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { PATTERNS, WALL_PATTERNS, buildTileset } from "../tools/tileset.mjs";
import {
  COMPASS_VIEWS,
  viewNameForAzimuth,
  validateManifest,
  sheetFor,
  tileNames,
  viewCell,
  normaliseRect,
  cellTransform,
  viewUvOrientation,
  orientedCellTransform,
  nearestFloorTexel,
  roofNames,
  sceneParams,
  spriteNames,
  wallNames,
} from "../www/tiles.mjs";

const AZIMUTHS = [0, 45, 90, 135, 180, 225, 270, 315];

const realManifest = () => JSON.parse(
  readFileSync(new URL("../www/assets/basic/basic.json", import.meta.url), "utf8"),
);

// A minimal but structurally complete manifest, cloned per test.
const makeFixture = () => ({
  version: 6,
  spritesheets: [
    { name: "cardinal", file: "cardinal.png", width: 56, height: 112 },
    { name: "diagonal", file: "diagonal.png", width: 80, height: 144 },
    { name: "walls", file: "walls.png", width: 34, height: 16 },
    { name: "sprites", file: "sprites.png", width: 112, height: 40 },
    { name: "roofs", file: "roofs.png", width: 82, height: 21 },
  ],
  tiles: {
    tile_01: {
      N:  { sheet: "cardinal", x: 0,  y: 0, width: 14, height: 7 },
      E:  { sheet: "cardinal", x: 14, y: 0, width: 14, height: 7 },
      S:  { sheet: "cardinal", x: 28, y: 0, width: 14, height: 7 },
      W:  { sheet: "cardinal", x: 42, y: 0, width: 14, height: 7 },
      NE: { sheet: "diagonal", x: 0,  y: 0, width: 20, height: 9 },
      SE: { sheet: "diagonal", x: 20, y: 0, width: 20, height: 9 },
      SW: { sheet: "diagonal", x: 40, y: 0, width: 20, height: 9 },
      NW: { sheet: "diagonal", x: 60, y: 0, width: 20, height: 9 },
    },
  },
  walls: {
    wall_01: {
      front: { sheet: "walls", x: 0,  y: 0, width: 14, height: 12 },
      left:  { sheet: "walls", x: 14, y: 0, width: 10, height: 16 },
      right: { sheet: "walls", x: 24, y: 0, width: 10, height: 16 },
    },
  },
  roofs: {
    roof_01: {
      up:      { sheet: "roofs", x: 0,  y: 0, width: 14, height: 19 },
      left:    { sheet: "roofs", x: 14, y: 0, width: 14, height: 19 },
      right:   { sheet: "roofs", x: 28, y: 0, width: 14, height: 19 },
      upLeft:  { sheet: "roofs", x: 42, y: 0, width: 20, height: 21 },
      upRight: { sheet: "roofs", x: 62, y: 0, width: 20, height: 21 },
    },
  },
  sprites: {
    walker: {
      radius: 6,
      pictures: Object.fromEntries(COMPASS_VIEWS.map((direction, i) => [
        direction, { sheet: "sprites", x: i * 14, y: 0, width: 14, height: 21 },
      ])),
    },
    shrub: {
      radius: 0,
      pictures: { any: { sheet: "sprites", x: 0, y: 21, width: 16, height: 11 } },
    },
  },
});

// --- COMPASS_VIEWS -----------------------------------------------------

test("COMPASS_VIEWS is the eight-point compass in order", () => {
  assert.deepEqual([...COMPASS_VIEWS], ["N", "NE", "E", "SE", "S", "SW", "W", "NW"]);
});

// --- viewNameForAzimuth ------------------------------------------------

test("viewNameForAzimuth maps every 45-degree azimuth", () => {
  assert.deepEqual(
    AZIMUTHS.map((azimuth) => viewNameForAzimuth(azimuth)),
    ["N", "NE", "E", "SE", "S", "SW", "W", "NW"],
  );
});

test("viewNameForAzimuth normalises out-of-range angles", () => {
  assert.equal(viewNameForAzimuth(360), "N");
  assert.equal(viewNameForAzimuth(-45), "NW");
  assert.equal(viewNameForAzimuth(720), "N");
});

test("viewNameForAzimuth rejects non-multiples of 45", () => {
  for (const azimuth of [30, 22.5, NaN]) {
    assert.throws(() => viewNameForAzimuth(azimuth), /azimuth/);
  }
});

// --- viewUvOrientation -------------------------------------------------

test("viewUvOrientation returns the view's square-UV map", () => {
  const expected = {
    N:  { m00: -1, m01: 0, m10: 0, m11: 1, offsetX: 1, offsetY: 0 },
    E:  { m00: 0, m01: 1, m10: 1, m11: 0, offsetX: 0, offsetY: 0 },
    S:  { m00: 1, m01: 0, m10: 0, m11: -1, offsetX: 0, offsetY: 1 },
    W:  { m00: 0, m01: -1, m10: -1, m11: 0, offsetX: 1, offsetY: 1 },
    NE: { m00: 0, m01: 1, m10: -1, m11: 0, offsetX: 0, offsetY: 1 },
    SE: { m00: 1, m01: 0, m10: 0, m11: 1, offsetX: 0, offsetY: 0 },
    SW: { m00: 0, m01: -1, m10: 1, m11: 0, offsetX: 1, offsetY: 0 },
    NW: { m00: -1, m01: 0, m10: 0, m11: -1, offsetX: 1, offsetY: 1 },
  };

  for (const [viewName, orientation] of Object.entries(expected)) {
    assert.deepEqual(viewUvOrientation(viewName), orientation, viewName);
  }
});

test("viewUvOrientation rejects an unknown view", () => {
  assert.throws(() => viewUvOrientation("UP"), /unknown view/);
});

// --- validateManifest --------------------------------------------------

test("validateManifest accepts the fixture and returns it", () => {
  const manifest = makeFixture();
  assert.equal(validateManifest(manifest), manifest);
});

test("the tile manifest validates", () => {
  const manifest = realManifest();
  assert.equal(validateManifest(manifest), manifest);

  assert.deepEqual(
    manifest.spritesheets.map((sheet) => [sheet.name, sheet.width, sheet.height]),
    [["cardinal", 56, 35], ["diagonal", 80, 45], ["walls", 34, 32], ["roofs", 82, 21],
      ["sprites", 112, 366]],
  );

  const tileNames = Object.keys(manifest.tiles);
  assert.equal(tileNames.length, 5);

  for (const tileName of tileNames) {
    const tile = manifest.tiles[tileName];
    assert.deepEqual([...Object.keys(tile)].sort(), [...COMPASS_VIEWS].sort());

    for (const [viewName, rect] of Object.entries(tile)) {
      const expected = rect.sheet === "cardinal" ? [14, 7] : [20, 9];
      assert.deepEqual([rect.width, rect.height], expected, `${tileName}/${viewName}`);
    }
  }
});

test("validateManifest rejects a missing or unsupported version", () => {
  const missing = makeFixture();
  delete missing.version;
  assert.throws(() => validateManifest(missing), /version/);

  for (const version of [1, 2, 3, 4]) {
    const unsupported = makeFixture();
    unsupported.version = version;
    assert.throws(() => validateManifest(unsupported), /version/);
  }
});

test("validateManifest rejects duplicate sheet names", () => {
  const manifest = makeFixture();
  manifest.spritesheets.push({ ...manifest.spritesheets[0] });
  assert.throws(() => validateManifest(manifest), /duplicate/);
});

test("validateManifest rejects an unknown sheet reference", () => {
  const manifest = makeFixture();
  manifest.tiles.tile_01.N.sheet = "missing";
  assert.throws(() => validateManifest(manifest), /unknown spritesheet/);
});

test("validateManifest rejects a tile missing a compass view", () => {
  const manifest = makeFixture();
  delete manifest.tiles.tile_01.NW;
  assert.throws(() => validateManifest(manifest), /missing view NW/);
});

test("validateManifest rejects cells outside their sheet", () => {
  const manifest = makeFixture();
  manifest.tiles.tile_01.N.x = 50; // 50 + 14 > 56
  assert.throws(() => validateManifest(manifest), /outside sheet/);
});

test("validateManifest rejects negative or non-integer cells", () => {
  const negative = makeFixture();
  negative.tiles.tile_01.N.x = -1;
  assert.throws(() => validateManifest(negative), /invalid rect/);

  const fractional = makeFixture();
  fractional.tiles.tile_01.N.y = 0.5;
  assert.throws(() => validateManifest(fractional), /invalid rect/);
});

test("validateManifest rejects an empty tile set", () => {
  const manifest = makeFixture();
  manifest.tiles = {};
  assert.throws(() => validateManifest(manifest), /tiles/);
});

test("validateManifest accepts an empty wall set", () => {
  const manifest = makeFixture();
  manifest.walls = {};
  assert.equal(validateManifest(manifest), manifest);
});

test("validateManifest rejects bad walls", () => {
  const rejects = (change, message) => {
    const manifest = makeFixture();
    change(manifest);
    assert.throws(() => validateManifest(manifest), message);
  };
  rejects((m) => { delete m.walls; }, /walls/);
  rejects((m) => { delete m.walls.wall_01.left; }, /wall_01 is missing left/);
  rejects((m) => { m.walls.wall_01.front.sheet = "nope"; }, /unknown spritesheet/);
  rejects((m) => { m.walls.wall_01.right.x = 25; }, /outside sheet/);
});

test("validateManifest accepts sprites with eight directions, one picture or none", () => {
  for (const names of [["walker", "shrub"], ["walker"], ["shrub"], []]) {
    const manifest = makeFixture();
    manifest.sprites = Object.fromEntries(names.map((name) => [name, manifest.sprites[name]]));
    assert.equal(validateManifest(manifest), manifest, names.join());
  }
});

test("validateManifest rejects bad sprites", () => {
  const rejects = (change, message) => {
    const manifest = makeFixture();
    change(manifest.sprites, manifest);
    assert.throws(() => validateManifest(manifest), message);
  };
  rejects((s, m) => { delete m.sprites; }, /manifest.sprites must be an object/);
  rejects((s) => { s.walker = null; }, /sprite walker must be an object/);
  rejects((s) => { delete s.walker.pictures.SW; }, /sprite walker is missing SW/);
  rejects((s) => { s.walker.pictures.any = s.shrub.pictures.any; }, /sprite walker has both any and directions/);
  rejects((s) => { s.shrub.pictures.back = s.shrub.pictures.any; }, /sprite shrub has an unknown picture: back/);
  rejects((s) => { s.walker.pictures.E.width = 13; }, /sprite walker has pictures of different sizes/);
  rejects((s) => { s.shrub.pictures.any.sheet = "nope"; }, /sprite shrub\/any references unknown spritesheet/);
  rejects((s) => { s.shrub.pictures.any.y = 30; }, /sprite shrub\/any is outside sheet/);
});

test("validateManifest checks the roofs", () => {
  const change = (edit) => {
    const manifest = makeFixture();
    edit(manifest);
    return () => validateManifest(manifest);
  };
  assert.doesNotThrow(change(() => {}));
  assert.doesNotThrow(change((m) => { m.roofs = {}; }));
  assert.deepEqual(roofNames(makeFixture()), ["roof_01"]);
  assert.deepEqual(roofNames({ roofs: { b: {}, a: {} } }), ["a", "b"]);

  assert.throws(change((m) => { delete m.roofs; }), /manifest.roofs must be an object/);
  assert.throws(change((m) => { m.roofs.roof_01 = null; }), /roof roof_01 is missing up/);
  for (const cell of ["up", "left", "right", "upLeft", "upRight"]) {
    assert.throws(
      change((m) => { delete m.roofs.roof_01[cell]; }), new RegExp(`roof roof_01 is missing ${cell}`),
    );
  }
  assert.throws(
    change((m) => { m.roofs.roof_01.upRight.x = 63; }), /roof roof_01\/upRight is outside sheet/,
  );
});

test("validateManifest checks a sprite's radius and fields", () => {
  const change = (edit) => {
    const manifest = makeFixture();
    edit(manifest.sprites.walker);
    return () => validateManifest(manifest);
  };
  for (const radius of [0, 6]) assert.doesNotThrow(change((s) => { s.radius = radius; }));
  for (const radius of [undefined, -1, 2.5, "6"]) {
    assert.throws(
      change((s) => { s.radius = radius; }),
      /sprite walker needs a radius in whole pixels, 0 or more/,
      String(radius),
    );
  }
  assert.throws(change((s) => { delete s.pictures; }), /sprite walker has no pictures/);
  assert.throws(change((s) => { s.speed = 3; }), /sprite walker has an unknown field: speed/);
});

test("validateManifest checks a sprite's walk", () => {
  const change = (edit) => {
    const manifest = makeFixture();
    const { walker, shrub } = manifest.sprites;
    // Any cells will do, so every frame is the standing picture.
    walker.walk = Object.fromEntries(COMPASS_VIEWS.map((direction) => [
      direction, Array.from({ length: 4 }, () => ({ ...walker.pictures[direction] })),
    ]));
    edit(walker, shrub);
    return () => validateManifest(manifest);
  };
  assert.doesNotThrow(change(() => {}));
  assert.doesNotThrow(change((walker) => { delete walker.walk; }));

  const fails = (message, edit) => assert.throws(change(edit), message);
  fails(/sprite walker has a walk that isn't an object/, (w) => { w.walk = []; });
  fails(/sprite walker needs 4 walk frames for SW/, (w) => { delete w.walk.SW; });
  fails(/sprite walker needs 4 walk frames for E/, (w) => { w.walk.E.pop(); });
  fails(/sprite walker needs 4 walk frames for E/, (w) => { w.walk.E.push(w.walk.E[0]); });
  fails(/sprite walker has an unknown walk direction: up/, (w) => { w.walk.up = w.walk.N; });
  fails(/sprite walker has pictures of different sizes/, (w) => { w.walk.N[2].height = 20; });
  fails(/sprite walker\/walk N 1 is outside sheet/, (w) => { w.walk.N[1].x = 100; });
  fails(/sprite shrub can't walk: it has only one picture/, (w, shrub) => { shrub.walk = w.walk; });
});

test("validateManifest checks a sprite's idle", () => {
  const change = (edit) => {
    const manifest = makeFixture();
    const { walker, shrub } = manifest.sprites;
    walker.idle = {
      frameMs: 250,
      frames: Object.fromEntries(COMPASS_VIEWS.map((direction) => [
        direction, Array.from({ length: 3 }, () => ({ ...walker.pictures[direction] })),
      ])),
    };
    shrub.idle = { frameMs: 500, frames: { any: [{ ...shrub.pictures.any }] } };
    edit(walker, shrub);
    return () => validateManifest(manifest);
  };
  assert.doesNotThrow(change(() => {}));
  assert.doesNotThrow(change((w) => { delete w.idle; }));
  assert.doesNotThrow(change((w) => { for (const list of Object.values(w.idle.frames)) list.length = 1; }));
  assert.doesNotThrow(change((w) => {
    w.walk = Object.fromEntries(COMPASS_VIEWS.map((direction) => [
      direction, new Array(4).fill(w.pictures[direction]),
    ]));
  }));

  const fails = (message, edit) => assert.throws(change(edit), { message });
  for (const idle of [[], null, 'sway']) {
    fails("sprite walker has an idle that isn't an object", (w) => { w.idle = idle; });
  }
  fails('sprite walker/idle has an unknown field: speed', (w) => { w.idle.speed = 1; });
  for (const frameMs of [undefined, 0, -250, 2.5, '250']) {
    fails(
      'sprite walker/idle needs a frameMs in whole milliseconds, 1 or more',
      (w) => { w.idle.frameMs = frameMs; },
    );
  }
  fails('sprite walker/idle has no frames', (w) => { delete w.idle.frames; });
  fails('sprite walker/idle has no frames', (w) => { w.idle.frames = []; });
  fails('sprite walker has an unknown idle direction: up', (w) => { w.idle.frames.up = []; });
  fails('sprite walker has an unknown idle direction: any', (w, shrub) => { w.idle = shrub.idle; });
  fails('sprite shrub has an unknown idle direction: N', (w, shrub) => { shrub.idle = w.idle; });
  fails('sprite walker needs idle frames for NE', (w) => { delete w.idle.frames.NE; });
  fails('sprite walker needs idle frames for NE', (w) => { w.idle.frames.NE = []; });
  fails('sprite walker needs idle frames for NE', (w) => { w.idle.frames.NE = {}; });
  fails('sprite shrub needs idle frames for any', (w, shrub) => { shrub.idle.frames = {}; });
  fails('sprite walker needs as many idle frames for E as for N', (w) => { w.idle.frames.E.pop(); });
  fails('sprite walker has pictures of different sizes', (w) => { w.idle.frames.N[2].height = 20; });
  fails('sprite walker/idle N 1 references unknown spritesheet: nope', (w) => { w.idle.frames.N[1].sheet = 'nope'; });
  fails('sprite walker/idle N 1 is outside sheet sprites', (w) => { w.idle.frames.N[1].x = 100; });
});

test('version 5 is no longer read', () => {
  assert.throws(
    () => validateManifest({ ...makeFixture(), version: 5 }), /unsupported manifest version: 5/,
  );
});

// --- tileNames ---------------------------------------------------------

test("tileNames returns the sorted tile names", () => {
  const names = tileNames(realManifest());
  assert.deepEqual(names, ["dirt", "grass", "orientation", "stone", "water"]);
});

test("tileNames returns a fixture's single tile", () => {
  assert.deepEqual(tileNames(makeFixture()), ["tile_01"]);
});

test("tileNames throws for an empty tile set", () => {
  const manifest = makeFixture();
  manifest.tiles = {};
  assert.throws(() => tileNames(manifest), /tiles/);
});

test("wallNames returns the sorted wall names", () => {
  assert.deepEqual(wallNames(realManifest()), ["brick", "orientation"]);
  const floorOnly = makeFixture();
  floorOnly.walls = {};
  assert.deepEqual(wallNames(floorOnly), []);
});

test("spriteNames returns the sorted sprite names", () => {
  assert.deepEqual(spriteNames(realManifest()), ["bush", "hero", "npc1", "npc2", "npc3", "npc4", "tree"]);
  const plain = makeFixture();
  plain.sprites = {};
  assert.deepEqual(spriteNames(plain), []);
});

// --- sheetFor ----------------------------------------------------------

test("sheetFor returns the named sheet", () => {
  const manifest = makeFixture();
  assert.equal(sheetFor(manifest, "cardinal"), manifest.spritesheets[0]);
});

test("sheetFor throws for an unknown sheet", () => {
  assert.throws(() => sheetFor(makeFixture(), "nope"), /unknown spritesheet/);
});

// --- viewCell ----------------------------------------------------------

test("viewCell selects the compass cell for the azimuth", () => {
  const manifest = realManifest();

  const north = viewCell(manifest, "dirt", 0);
  assert.equal(north.sheet.name, "cardinal");
  assert.deepEqual(
    [north.rect.x, north.rect.y, north.rect.width, north.rect.height],
    [0, 0, 14, 7],
  );

  const northeast = viewCell(manifest, "dirt", 45);
  assert.equal(northeast.sheet.name, "diagonal");
  assert.deepEqual(
    [northeast.rect.x, northeast.rect.y, northeast.rect.width, northeast.rect.height],
    [0, 0, 20, 9],
  );

  const east = viewCell(manifest, "dirt", 90);
  assert.deepEqual(
    [east.rect.x, east.rect.y, east.rect.width, east.rect.height],
    [14, 0, 14, 7],
  );

  const northwest = viewCell(manifest, "dirt", 315);
  assert.equal(northwest.sheet.name, "diagonal");
  assert.deepEqual(
    [northwest.rect.x, northwest.rect.y, northwest.rect.width, northwest.rect.height],
    [60, 0, 20, 9],
  );
});

test("viewCell covers every tile and azimuth", () => {
  const manifest = realManifest();

  for (const tileName of Object.keys(manifest.tiles)) {
    for (const azimuth of AZIMUTHS) {
      const { sheet, rect } = viewCell(manifest, tileName, azimuth);
      assert.equal(rect.sheet, sheet.name, `${tileName}/${azimuth}`);
      assert.ok(rect.x >= 0 && rect.y >= 0, `${tileName}/${azimuth}`);
      assert.ok(rect.x + rect.width <= sheet.width, `${tileName}/${azimuth} x`);
      assert.ok(rect.y + rect.height <= sheet.height, `${tileName}/${azimuth} y`);
    }
  }
});

test("viewCell throws for an unknown tile", () => {
  assert.throws(() => viewCell(realManifest(), "nope", 0), /unknown tile/);
});

// --- normaliseRect -----------------------------------------------------

test("normaliseRect maps a cell to atlas UV", () => {
  const cardinal = normaliseRect({ x: 14, y: 7, width: 14, height: 7 }, 56, 112);
  assert.ok(cardinal instanceof Float32Array);
  assert.equal(cardinal.length, 4);
  assert.deepEqual([...cardinal], [0.25, 0.0625, 0.5, 0.125]);

  const diagonal = normaliseRect({ x: 20, y: 9, width: 20, height: 9 }, 80, 144);
  assert.ok(diagonal instanceof Float32Array);
  assert.equal(diagonal.length, 4);
  assert.deepEqual([...diagonal], [0.25, 0.0625, 0.5, 0.125]);
});

// --- sceneParams -------------------------------------------------------

test("sceneParams packs the cardinal transform", () => {
  const values = sceneParams(0);
  assert.ok(values instanceof Float32Array);
  assert.deepEqual([...values], [-14, 0, 0, 7, 14, 0, 14, 7, 0, 0, 0, 0]);
});

test("sceneParams packs the diagonal transform", () => {
  assert.deepEqual([...sceneParams(45)], [-10, 10, 5, 5, 10, -0.5, 20, 9, 1, 0, 0, 0]);
});

test("sceneParams covers every view", () => {
  for (const azimuth of AZIMUTHS) {
    const values = sceneParams(azimuth);
    assert.equal(values.length, 12);
    assert.ok([...values].every(Number.isFinite), `${azimuth} finite`);
    assert.equal(values[8], azimuth % 90 === 0 ? 0 : 1, `${azimuth} flag`);
  }
});

// --- cellTransform -----------------------------------------------------

const applyTransform = (t, u, v) => [
  t.m00 * u + t.m01 * v + t.offsetX,
  t.m10 * u + t.m11 * v + t.offsetY,
];

test("cellTransform returns the cardinal affine map", () => {
  const t = cellTransform("cardinal");
  assert.deepEqual(t, {
    m00: 14, m01: 0, m10: 0, m11: 7,
    offsetX: 0, offsetY: 0, width: 14, height: 7,
  });
  assert.deepEqual(applyTransform(t, 0, 0), [0, 0]);
  assert.deepEqual(applyTransform(t, 1, 0), [14, 0]);
  assert.deepEqual(applyTransform(t, 1, 1), [14, 7]);
  assert.deepEqual(applyTransform(t, 0, 1), [0, 7]);
  assert.deepEqual(applyTransform(t, 0.5, 0.5), [7, 3.5]);
});

test("cellTransform returns the diagonal 20x9 affine map", () => {
  const t = cellTransform("diagonal");
  assert.deepEqual(t, {
    m00: 10, m01: 10, m10: 5, m11: -5,
    offsetX: 0, offsetY: 4.5, width: 20, height: 9,
  });
  assert.deepEqual(applyTransform(t, 0, 0), [0, 4.5]);
  assert.deepEqual(applyTransform(t, 1, 0), [10, 9.5]);
  assert.deepEqual(applyTransform(t, 1, 1), [20, 4.5]);
  assert.deepEqual(applyTransform(t, 0, 1), [10, -0.5]);
  assert.deepEqual(applyTransform(t, 0.5, 0.5), [10, 4.5]);
});

test("cellTransform rejects an unknown kind", () => {
  assert.throws(() => cellTransform("isometric"), /unknown view kind/);
});

// --- orientedCellTransform ---------------------------------------------

test("orientedCellTransform composes the cardinal orientations", () => {
  const expected = {
    N: { m00: -14, m01: 0, m10: 0, m11: 7, offsetX: 14, offsetY: 0, width: 14, height: 7 },
    E: { m00: 0, m01: 14, m10: 7, m11: 0, offsetX: 0, offsetY: 0, width: 14, height: 7 },
    S: { m00: 14, m01: 0, m10: 0, m11: -7, offsetX: 0, offsetY: 7, width: 14, height: 7 },
    W: { m00: 0, m01: -14, m10: -7, m11: 0, offsetX: 14, offsetY: 7, width: 14, height: 7 },
  };

  for (const [viewName, transform] of Object.entries(expected)) {
    assert.deepEqual(orientedCellTransform("cardinal", viewName), transform, viewName);
  }
});

test("orientedCellTransform composes the diagonal orientations", () => {
  const expected = {
    NE: { m00: -10, m01: 10, m10: 5, m11: 5, offsetX: 10, offsetY: -0.5, width: 20, height: 9 },
    SE: { m00: 10, m01: 10, m10: 5, m11: -5, offsetX: 0, offsetY: 4.5, width: 20, height: 9 },
    SW: { m00: 10, m01: -10, m10: -5, m11: -5, offsetX: 10, offsetY: 9.5, width: 20, height: 9 },
    NW: { m00: -10, m01: -10, m10: -5, m11: 5, offsetX: 20, offsetY: 4.5, width: 20, height: 9 },
  };

  for (const [viewName, transform] of Object.entries(expected)) {
    assert.deepEqual(orientedCellTransform("diagonal", viewName), transform, viewName);
  }
});

test("orientedCellTransform preserves the cell centre", () => {
  for (const viewName of COMPASS_VIEWS) {
    const kind = viewName.length === 1 ? "cardinal" : "diagonal";
    const t = orientedCellTransform(kind, viewName);
    assert.deepEqual(
      applyTransform(t, 0.5, 0.5),
      [t.width / 2, t.height / 2],
      viewName,
    );
  }
});

// --- nearestFloorTexel -------------------------------------------------

test("nearestFloorTexel finds a filled texel in the nearest row", () => {
  const { manifest, sheets } = buildTileset("basic", PATTERNS, WALL_PATTERNS);
  for (const [kind, azimuth] of [["cardinal", 0], ["diagonal", 45]]) {
    const { rect } = viewCell(manifest, "grass", azimuth);
    const isFilled = (column, row) => (
      column >= 0 && column < rect.width && row >= 0 && row < rect.height
      && sheets[kind].data[
        ((rect.y + row) * sheets[kind].width + rect.x + column) * 4 + 3
      ] === 255
    );
    let moved = 0;
    for (let row = -2; row < rect.height + 2; row++) {
      for (let column = -2; column < rect.width + 2; column++) {
        for (const [dx, dy] of [[0.01, 0.01], [0.5, 0.5], [0.99, 0.99]]) {
          const label = `${kind} ${column + dx},${row + dy}`;
          const found = nearestFloorTexel(kind, column + dx, row + dy);
          assert.ok(isFilled(found.x - 0.5, found.y - 0.5), label);
          if (isFilled(column, row)) {
            assert.deepEqual(found, { x: column + 0.5, y: row + 0.5 }, label);
          } else {
            moved++;
            assert.equal(found.y, Math.max(0, Math.min(rect.height - 1, row)) + 0.5, label);
            // No filled texel of that row is closer.
            const distance = Math.abs(found.x - column - 0.5);
            for (let other = 0; other < rect.width; other++) {
              if (isFilled(other, found.y - 0.5)) {
                assert.ok(Math.abs(other - column) >= distance, label);
              }
            }
          }
        }
      }
    }
    assert.ok(moved > 0);
  }
});
