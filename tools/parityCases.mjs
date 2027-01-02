// Files that the readers reject, one mistake each, and a few unusual ones that they
// accept. They repeat the cases in tests/world.test.mjs and tests/tiles.test.mjs. The
// expected messages come from the JavaScript, so there are none here.

const copy = (value) => JSON.parse(JSON.stringify(value));

// The base with each change made to its own copy. A change may return a replacement,
// even null.
const changed = (base, changes) => changes.map((change) => {
  const json = copy(base);
  const replacement = change(json);
  return replacement === undefined ? json : replacement;
});

const instead = (value) => () => value;

/** World files, for the demo's own tileset. */
export function worldCases() {
  const base = {
    version: 1,
    name: 'test',
    tileset: '../assets/basic/basic.json',
    legend: { g: { top: 'grass' }, d: { top: 'dirt' }, h: { top: 'stone', wall: 'brick' } },
    terrain: { tiles: ['gggg', 'gggg', 'dggg'] },
    buildings: [{ x: 0, y: 0, z: 0, block: 'h', height: [[12]] }],
  };
  const building = (changes) => (w) => { Object.assign(w.buildings[0], changes); };
  const height = (rows) => (w) => { w.terrain.height = rows; };
  const sloped = (slopes, rows = [[12, 12], [12, 0]]) => (w) => {
    w.legend.h.slope = 'slate';
    Object.assign(w.buildings[0], { height: rows, slopes });
  };
  const buildings = (...list) => (w) => { w.legend.h.slope = 'slate'; w.buildings = list; };
  const hero = { sprite: 'hero', x: 1, y: 0, z: 1, facing: 'S' };
  const tree = { sprite: 'tree', x: 1, y: 0, z: 1 };
  const objects = (...list) => (w) => { w.objects = list; };
  const flat = [0, 0, 0, 0];
  const above = { x: 0, y: 12, z: 0, block: 'h', height: [[12]] };
  const under = { x: 0, y: 0, z: 0, block: 'h', height: [[12]], slopes: ['^'] };

  return changed(base, [
    () => {},
    instead(null), instead([]), instead('world'), instead(3),
    (w) => { w.version = 2; },
    (w) => { w.version = '1'; },
    (w) => { delete w.version; },
    (w) => { delete w.name; },
    (w) => { w.tileset = ''; },
    (w) => { w.colour = 'red'; },

    (w) => { delete w.legend; },
    (w) => { w.legend = {}; },
    (w) => { w.legend.gg = { top: 'grass' }; },
    (w) => { w.legend[''] = { top: 'grass' }; },
    (w) => { w.legend['é'] = { top: 'grass' }; w.terrain.tiles[0] = 'égéé'; },
    (w) => { w.legend.g = 'grass'; },
    (w) => { w.legend.g = {}; },
    (w) => { w.legend.g.top = 'gras'; },
    (w) => { w.legend.g.top = 'toString'; },
    (w) => { w.legend.h.wall = 'brik'; },
    (w) => { w.legend.h.wall = null; },
    (w) => { w.legend.g.side = 'brick'; },
    (w) => { w.legend.h.slope = 'thatch'; },
    (w) => { w.legend.h.slope = 1; },

    (w) => { w.terrain = ['gggg']; },
    (w) => { w.terrain.level = 1; },
    (w) => { w.terrain.tiles = []; },
    (w) => { w.terrain.tiles = 'gggg'; },
    (w) => { w.terrain.tiles[0] = ''; },
    (w) => { w.terrain.tiles[1] = 7; },
    (w) => { w.terrain.tiles[2] = 'dgg'; },
    (w) => { w.terrain.tiles[1] = 'ggqg'; },
    height([flat, flat, flat]),
    height([]),
    height([flat, flat]),
    height([flat, [0, 0, 0], flat]),
    height([flat, '0000', flat]),
    height([flat, flat, [0, 0, 0, 1.5]]),
    height([flat, flat, [0, 0, 0, '12']]),
    height([flat, [0, 12, 0, 0], flat]),

    (w) => { w.buildings = null; },
    (w) => { delete w.buildings; },
    (w) => { w.buildings = {}; },
    (w) => { w.buildings = ['h']; },
    building({ roof: 'stone' }),
    building({ block: 'q' }),
    building({ block: 'hh' }),
    building({ block: 4 }),
    building({ block: 'g' }),
    ...['x', 'y', 'z'].flatMap((axis) => [
      building({ [axis]: 0.5 }),
      building({ [axis]: undefined }),
      building({ [axis]: null }),
      building({ [axis]: [1] }),
    ]),
    building({ height: [] }),
    building({ height: [[]] }),
    building({ height: [[12, 12], [12]] }),
    building({ height: [[-12]] }),
    building({ height: [[0, 0]] }),
    building({ x: 3 }),
    building({ z: -1 }),
    building({ x: 2, height: [[0], [12]] }), // an empty corner may hang over the edge
    building({ y: -12 }),
    building({ y: 6 }),
    building({ height: [[18]] }),
    building({ y: 12, height: [[24, 12], [0, 36]] }),
    (w) => { w.buildings.push({ x: 0, y: 0, z: 0, block: 'h', height: [[12]] }); },
    (w) => { w.buildings.push({ x: 0, y: 12, z: 0, block: 'h', height: [[12]] }); },

    sloped(['^v', '>.']),
    sloped(['<<', '..']),
    sloped('^^'),
    sloped(['^^']),
    sloped(['^^', 3]),
    sloped(['^^', '^']),
    sloped(['^V', '..']),
    sloped(['..', '.^']),
    building({ slopes: ['^'] }),
    building({ slopes: ['.'] }),
    buildings(under, above),
    buildings(above, under),

    (w) => { w.objects = {}; },
    objects('tree'),
    objects({ ...tree, size: 2 }),
    objects({ ...tree, sprite: 'tre' }),
    objects({ ...tree, sprite: undefined }),
    objects({ ...hero, facing: 'Q' }),
    objects({ ...hero, facing: 90 }),
    objects({ ...hero, facing: undefined }),
    objects({ ...tree, facing: 'S' }),
    ...['x', 'z'].flatMap((axis) => [
      objects({ ...tree, [axis]: '1' }),
      objects({ ...tree, [axis]: undefined }),
      objects({ ...tree, [axis]: -0.1 }),
      objects({ ...tree, [axis]: 4 }),
      objects({ ...tree, [axis]: 2.99 }),
    ]),
    objects({ ...tree, y: 0.5 }),
    objects({ ...tree, y: undefined }),
    objects({ ...tree, y: -3 }),
    objects({ ...tree, y: 7 }),
    objects(...['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'].map((facing) => ({ ...hero, facing }))),
    objects(tree, { ...hero, player: true }),
    objects({ ...hero, player: true }, hero, { ...hero, player: true }),
    objects({ ...tree, player: true }),
    ...[false, 'yes', 1, null].map((player) => objects({ ...hero, player })),
  ]);
}

/** Changes to the demo's own manifest, cut down to one of each thing. */
export function manifestCases({ version, spritesheets, tiles, walls, roofs, sprites }) {
  const base = {
    version,
    spritesheets,
    tiles: { grass: tiles.grass },
    walls: { brick: walls.brick },
    roofs: { slate: roofs.slate },
    sprites: {
      bush: { ...sprites.bush, idle: undefined },
      hero: { ...sprites.hero, idle: undefined, walk: undefined },
    },
  };
  const { walk } = sprites.hero;
  const hero = (change) => (m) => { change(m.sprites.hero); };
  const bush = (change) => (m) => { change(m.sprites.bush); };
  // Any cells will do for a walk, so each frame is the standing picture.
  const walking = (change) => hero((s) => {
    s.walk = Object.fromEntries(Object.keys(walk).map((direction) => [
      direction, Array.from({ length: 4 }, () => ({ ...s.pictures[direction] })),
    ]));
    change(s.walk, s);
  });

  // The same for an idle.
  const idling = (change) => hero((s) => {
    s.idle = {
      frameMs: 250,
      frames: Object.fromEntries(Object.keys(walk).map((direction) => [
        direction, Array.from({ length: 3 }, () => ({ ...s.pictures[direction] })),
      ])),
    };
    change(s.idle.frames, s.idle);
  });
  const swaying = (change) => bush((s) => {
    s.idle = { frameMs: 500, frames: { any: [{ ...s.pictures.any }] } };
    change(s.idle);
  });

  return changed(base, [
    () => {},
    instead(null), instead([]), instead('manifest'),
    (m) => { delete m.version; },
    (m) => { m.version = 5; },
    (m) => { m.version = '6'; },
    (m) => { m.spritesheets = []; },
    (m) => { m.spritesheets = {}; },
    (m) => { m.spritesheets[0] = null; },
    (m) => { m.spritesheets[0].name = ''; },
    (m) => { m.spritesheets[1].name = m.spritesheets[0].name; },
    (m) => { delete m.spritesheets[0].file; },
    (m) => { m.spritesheets[0].width = 0; },
    (m) => { m.spritesheets[0].height = 1.5; },

    (m) => { m.tiles = {}; },
    (m) => { m.tiles = []; },
    (m) => { m.tiles.grass = 'grass'; },
    (m) => { delete m.tiles.grass.NW; },
    (m) => { m.tiles.grass.N.sheet = 'missing'; },
    (m) => { delete m.tiles.grass.N.sheet; },
    (m) => { m.tiles.grass.N.x = 50; },
    (m) => { m.tiles.grass.N.y = 1000; },
    (m) => { m.tiles.grass.N.x = -1; },
    (m) => { m.tiles.grass.N.y = 0.5; },
    (m) => { m.tiles.grass.N.width = 0; },

    (m) => { m.walls = {}; m.roofs = {}; m.sprites = {}; },
    (m) => { delete m.walls; },
    (m) => { delete m.walls.brick.left; },
    (m) => { m.walls.brick = null; },
    (m) => { m.walls.brick.front.sheet = 'nope'; },
    (m) => { m.walls.brick.right.x = 25; },
    (m) => { delete m.roofs; },
    (m) => { m.roofs.slate = null; },
    ...['up', 'left', 'right', 'upLeft', 'upRight'].map((cell) => (
      (m) => { delete m.roofs.slate[cell]; }
    )),
    (m) => { m.roofs.slate.up.height = 100; },

    (m) => { delete m.sprites; },
    (m) => { m.sprites.hero = null; },
    hero((s) => { s.speed = 3; }),
    ...[undefined, -1, 2.5, '6'].map((radius) => hero((s) => { s.radius = radius; })),
    hero((s) => { delete s.pictures; }),
    hero((s) => { delete s.pictures.SW; }),
    hero((s) => { s.pictures.any = s.pictures.N; }),
    hero((s) => { s.pictures.E.width = 13; }),
    bush((s) => { s.pictures.back = s.pictures.any; }),
    bush((s) => { s.pictures.any.sheet = 'nope'; }),
    bush((s) => { s.pictures.any.y = 1000; }),
    bush((s) => { s.walk = walk; }),
    walking(() => {}),
    walking((w, s) => { s.walk = []; }),
    walking((w) => { delete w.SW; }),
    walking((w) => { w.E.pop(); }),
    walking((w) => { w.E.push(w.E[0]); }),
    walking((w) => { w.up = w.N; }),
    walking((w) => { w.N[2].height = 20; }),
    walking((w) => { w.N[1].x = 1000; }),

    idling(() => {}),
    idling((f) => { for (const list of Object.values(f)) list.length = 1; }),
    swaying(() => {}),
    walking((w, s) => { s.idle = { frameMs: 1, frames: w }; }),
    ...[[], null, 'sway'].map((idle) => hero((s) => { s.idle = idle; })),
    idling((f, idle) => { idle.speed = 1; }),
    ...[undefined, 0, -250, 2.5, '250'].map((ms) => idling((f, idle) => { idle.frameMs = ms; })),
    idling((f, idle) => { delete idle.frames; }),
    idling((f, idle) => { idle.frames = []; }),
    idling((f) => { f.up = []; }),
    idling((f) => { f.any = f.N; }),
    swaying((idle) => { idle.frames.N = idle.frames.any; }),
    swaying((idle) => { idle.frames = {}; }),
    idling((f) => { delete f.NE; }),
    idling((f) => { f.NE = []; }),
    idling((f) => { f.NE = {}; }),
    idling((f) => { f.E.pop(); }),
    idling((f) => { f.E.push(f.E[0]); }),
    idling((f) => { f.N[2].height = 20; }),
    idling((f) => { f.N[1].sheet = 'nope'; }),
    idling((f) => { f.N[1].x = 1000; }),
  ]);
}
