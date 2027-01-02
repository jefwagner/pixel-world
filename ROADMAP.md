# Roadmap — PixelWorld

The plan has two parts: a proof of concept (POC) in vanilla JavaScript and
WebGPU, then a minimum viable product (MVP) in Rust and wgpu. The POC is built
in pair and tdd sessions. The Rust work comes after it and may run
unsupervised.

**POC goal:** a small public demo, and a write-up a person can follow, showing
texel-perfect terrain, buildings and sprites in all eight views.

**Now:** the POC is built. **Next:** its release, from `dev` to `main`, which puts
the demo on GitHub Pages (`notes/publishing.md`), and jef's write-up. The first two
parts of the Rust MVP are built as well.

## Built so far

Small worlds of tiled floors, brick buildings and sprites, loaded from JSON files
and drawn exactly in all eight views.

- **Render loop and readback.** GPU resources are created once, and each frame
  only encodes and submits. `snapshot()` reads the internal buffer back as a
  hash.
- **Camera.** `VIEWS` holds the eight views. `placeCamera()` snaps the camera to
  the view's pixel grid and returns the leftover as a crop offset.
- **1:1 sampling.** Each view samples its own pre-drawn cell from a tilesheet.
- **The floor grid (POC step 1).** One instanced call draws every floor tile from
  a shared quad. An instance is a position and a tile number; a small buffer,
  rewritten for each view, gives every tile's place in the sheet.
- **Walls and depth (POC step 2).** Walls are a second instanced draw, with a
  depth buffer to hide what is behind them. Roofs are floor tiles at a higher
  level. `verifyScene()` compares each pixel with a frame that `composeScene()`
  builds by pasting whole cells from far to near, without the shader's UV maths
  or any depth values.
- **World files (POC step 3).** Each file in `www/worlds/` gives a tileset, a
  terrain map and buildings, and `parseWorld()` checks it. Heights are whole
  pixels, and buildings may float. `notes/world-format.md` describes the format
  and what isn't supported yet, such as raised ground.
- **Billboards (POC step 4).** Characters, trees and bushes are flat cut-outs that
  stand upright and turn to face the camera in x and z. A third instanced draw
  places them, showing one of eight pictures or a single one. They go anywhere in
  x and z, and the depth test settles every overlap. Transparent texels are
  discarded, so nothing is sorted or blended. The art is by Zelda
  Wagner.
- **Walking and camera follow (POC step 5).** The arrow keys walk a hero around the
  village, at the same speed along the ground in every direction. "Up" is up the
  screen in every view. The hero is a circle on the ground that slides along walls
  and round trees, and passes under a gate. It has a four-frame walk.
- **Idling.** The hero, trees and bushes move a little while they stand still. All
  follow one clock, so the plants sway together. At time 0 every sprite shows its
  standing picture, and the references are drawn then.
- **View transitions (POC step 6).** `Q` and `E` turn the view by 45° in 0.3 s. A
  second press during a turn carries on through the view between without
  stopping. Both ends are exactly the still views. The hero waits meanwhile, and
  stays on its screen pixel.
- **Sloped roofs (stretch goal).** A building can have slopes that rise one level
  across a tile, with gables at the sides. They have their own instanced draw and
  a slate texture. Gables are half walls, drawn as one triangle each.

Later steps rely on these facts:

- **Snap parity.** In buffer pixels, cardinal views put the camera centre on
  whole x and whole y; diagonal views put it on whole x and *half*-pixel y.
- **The 9-row diamond.** With that parity a diagonal tile rasterises as rows of
  4, 8, 12, 16, 20, 16, 12, 8, 4 pixels, which tile cleanly. The 20×10 diamond
  is only the theoretical outline, so diagonal cells are 20×9. Whole-pixel y
  gives a 10-row shape instead, which doesn't tile cleanly.
- **Unsnapped seams.** A flat floor never has gaps, because neighbouring tiles
  share exact edges. In diagonal views an unsnapped camera instead samples
  outside the cells, which puts wrong or empty pixels along the seams. Cardinal
  views stay correct. Press `G` in the demo to see it.
- **Wall cells.** With `s` left to right as seen from outside and `t` down, a
  wall V pixels tall maps to its cell like this. Cardinal, 14 × V: `x = 14·s`,
  `y = V·t`. Diagonal, 10 × (V + 4): `x = 10·s`, and `y = V·t + 5·s − 0.5` for
  the wall on the left of a corner or `y = V·t + 5·(1 − s) − 0.5` for the one on
  the right. The formula in `~/wiki/kb/Pixel-Perfect-Rendering.md`,
  `(p(u+v), V·v)`, is wrong: x doesn't depend on height.
- **Wall height.** A level is 12 px, so a block is almost a cube, and a
  building's storey is two levels, 24 px. That suits characters about 1 tile
  wide and 1.5 tall. A wall V pixels tall is `V / (14·cos 30°)` world units in
  every view, and walls keep the same snap as floors.
- **Roof pitch.** A slope that rises 12 px per tile, 45°, covers the same pixels on
  every tile in all eight views. Most other pitches don't. A slope that faces away
  is hidden, so a roof texture has five cells. Their corners are filled in, so
  nothing in them is empty during a turn.
- **Depth runs backwards.** In our camera matrix nearer means a *larger* depth,
  so the depth buffer clears to 0 and keeps the greater value.
- **Upright sprites.** One pixel of a sprite's height is one pixel of a wall's, so
  its depth changes up its height. Giving it all the depth of its feet would let
  walls behind it cut off its head.
- **Sprite snapping.** The middle of a tile falls exactly between two pixel rows,
  so a sprite's position is rounded after a nudge of 1/256 px. Halves then always
  go up the screen, and rounding noise can't move the sprite.
- **Equal depths.** Every object comes forward by a tiny step, the first in the
  list most. So the first of two at the same depth is in front, and a sprite
  exactly in the plane of a wall is visible.
- **Following the drawn position.** The hero is drawn on whole art pixels, so the
  camera aims there. The hero stays on one screen pixel, and the world scrolls by
  whole art pixels. Aiming at the exact position would shake the hero in every
  frame. The scrolling is visibly jumpy, so `backlog.md` has an entry to compare
  the options.
- **Dithering between views.** During a turn, each pixel of a 4 × 4 block changes
  from the old view's cells to the new view's at its own moment. jef compared this
  with swapping everything halfway and with a crossfade. At full speed they were
  hard to tell apart; slowed down, dithering looked best. It is gradual, yet every
  pixel keeps a colour from the art, which a crossfade doesn't. The scene is drawn
  twice while turning, with sprites changing picture halfway.
- **Samples during a turn.** Between views, 1 or 2 pixels in 100 sample just
  outside a cell's filled shape. The shader moves them to the nearest filled
  texel. A wall that is edge-on in one of the two views uses its cell from the
  other.
- **`~/wiki/kb/View-Transitions.md` differs:** it changes azimuth instantly, uses
  smoothstep and settles on a crossfade. Here azimuth turns smoothly, the turn
  speeds up and brakes, and the pixels dither.
- **The crop window.** The scene is drawn into a 180×150 buffer, and a 160×120
  window of it is shown at the largest whole-number scale that fits. The window
  slides while the tiles stay put. It can move by single screen pixels, a quarter
  of a buffer pixel at 4×, and stay sharp: every buffer pixel still covers the
  same number of screen pixels, except where the window's edge cuts one off.
- **The UV orientation map.** The quad's UVs turn with the camera, but the cells
  are already turned, so each view first reorients its UVs
  (`viewUvOrientation()` in `www/tiles.mjs`). The UV square is mirrored as seen
  from above, which matters to anything that generates cells.

The cell and manifest format is in `notes/tile-sheet-format.md`. Expected hashes
are in `notes/snapshot-baselines.md`: reproduce the current ones before starting
a step, and record new ones when a step changes the picture on purpose.

---

## The POC

Only horizontal and vertical surfaces are required; sloped roofs were a stretch
goal. Walking and view transitions are both required.

### POC step 1: instanced floor grid (built 2026-12-29)

See "Built so far".

### POC step 2: vertical walls and a depth buffer (built 2026-12-29)

See "Built so far".

### POC step 3: world description in JSON (built 2026-12-29)

See "Built so far".

### POC step 4: billboards (built 2026-12-30)

See "Built so far".

### POC step 5: walking and camera follow (built 2026-12-30)

See "Built so far".

### POC step 6: view transitions (built 2026-12-30)

See "Built so far".

### POC step 7: reference scenes and release (built 2026-12-30, not released yet)

- **Reference scenes:** five fixed scenes in all eight views, with pictures and
  hashes in `references/`. The Rust port is checked against these.
  `notes/reference-scenes.md` explains them.
- **The demo page** opens on the village and is ready for visitors.
- **Still to do:** the release from `dev` to `main`, which publishes the demo. jef
  sets up GitHub Pages first, following `notes/publishing.md`.
- **The write-up** is a post on jef's blog, in jef's words.
  `notes/write-up-material.md` has the facts and pictures for it.

### Stretch: sloped roofs (built 2026-12-30)

See "Built so far". They turned out to be texel-perfect. Still open: roofs that
meet in an L or slope on all four sides, which need triangular roof pieces,
overhanging eaves, and other pitches.

---

## The MVP: Rust and wgpu

Each part gets its own goal or plan later.

1. **Headless check (built 2026-12-30).** wgpu renders in the container with a
   software Vulkan driver, lavapipe, and matches the POC's hashes exactly.
2. **Port the POC (built 2026-12-30),** unsupervised, as a web demo. All 80 hashes of
   the reference scenes match, and turns differ from a CPU prediction in at most 0.14%
   of a frame. See `notes/rust-port.md`. The hashes match in Chrome
   and Firefox too.
3. **The desktop build.** The same demo in a window of its own. It needs only a window
   and an event loop; `notes/rust-port.md` lists what.
4. **The engine.** It takes a bundle of world description and assets and gives a
   simple walking simulator: collision, stairs and levels. The source format is
   readable and diffable, and a packed binary bundle is built from it. TOML and
   msgpack are candidates, not decisions.
   - **Camera and character controller.** The two shouldn't be tied one to one, as
     they are in the POC. jef's first idea is a rubber band: a dead zone where the
     character moves and the camera doesn't, then a pull that brings the camera
     along, up to a maximum distance. It should also settle how the two move while
     the view turns; in the POC the character waits.

The old Rust pages in `~/wiki/projects/pixel-world/` are input to this part, not
a plan to follow.

## Loose ideas, to refine later

- **World editor:** tiles, terrain and buildings in one tool.
- **Sprite editor:** help with making eight-direction sprites, perhaps starting
  as a live eight-view preview beside Aseprite.
- How the engine would plug into other games and tools.

## Open questions

Longer-range design questions, such as lighting, are in
`notes/open-questions.md`. Lighting is not planned for the POC.
