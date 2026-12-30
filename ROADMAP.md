# Roadmap — PixelWorld

The plan has two parts: a proof of concept (POC) in vanilla JavaScript and
WebGPU, then a minimum viable product (MVP) in Rust and wgpu. The POC is built
in pair and tdd sessions. The Rust work comes after it and may run
unsupervised.

**POC goal:** a small public demo, and a write-up a person can follow, showing
texel-perfect terrain, buildings and sprites in all eight views.

**Now:** POC steps 1 to 5, the floor grid, vertical walls, world files,
billboards, and walking with a camera that follows, are built. **Next:** POC
step 6, view transitions.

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
  discarded, so nothing is sorted or blended. The art is a placeholder.
- **Walking and camera follow (POC step 5).** The arrow keys walk a hero around the
  village, at the same speed along the ground in every direction. "Up" is up the
  screen in every view. The hero is a circle on the ground that slides along walls
  and round trees, and passes under a gate. It has a four-frame walk.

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
  views stay correct. Press `S` in the demo to see it.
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
- **The crop window.** The scene is drawn into a 180×150 buffer, and a 160×120
  window of it is shown at 4×. The window slides while the tiles stay put. It
  can move by single screen pixels, a quarter of a buffer pixel, and stay
  sharp: every buffer pixel is still 4 screen pixels wide, except where the
  window's edge cuts one off.
- **The UV orientation map.** The quad's UVs turn with the camera, but the cells
  are already turned, so each view first reorients its UVs
  (`viewUvOrientation()` in `www/tiles.mjs`). The UV square is mirrored as seen
  from above, which matters to anything that generates cells.

The cell and manifest format is in `notes/tile-sheet-format.md`. Expected hashes
are in `notes/snapshot-baselines.md`: reproduce the current ones before starting
a step, and record new ones when a step changes the picture on purpose.

---

## The POC

Only horizontal and vertical surfaces are required. Walking and view transitions
are both required.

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

### POC step 6: view transitions

**Goal.** A quick eased turn between neighbouring views, in the style of Fez.

- The camera target stays fixed during the turn.
- Azimuth, elevation, `s_x` and `s_y` are interpolated with easing, such as
  smoothstep, `t²(3 − 2t)`. Azimuth takes the short way round (315° to 0°).
- A 90° turn is two 45° turns, passing through the view between them.
- Terrain and buildings keep sampling their textures as the mesh turns.
  Texel-perfect sampling is not required until the turn ends.
- Billboards stay upright, keep facing the camera in x and z, and swap direction
  halfway.
- Some walls are edge-on in the cardinal view, so they have no cardinal cell.
  Where only one of the two cells exists, use it throughout.
- Each view snaps the camera differently. Ease the snap offset too, or the
  picture can jump by about a pixel at either end.

`~/wiki/kb/View-Transitions.md` differs: it changes azimuth instantly, and
treats the crossfade as settled. This roadmap turns azimuth smoothly and leaves
the crossfade open.

**Verify.** The first and last frames of a turn match the still views' hashes,
and nothing jumps at either end.

### POC step 7: reference scenes and release

- A few fixed scenes with recorded hashes in all eight views. The Rust port is
  checked against these.
- The public demo.
- The write-up, which explains the steps at a high level. The pages in
  `~/wiki/kb/` are a starting point.
- A release from `dev` to `main`.

### Stretch: sloped roofs

With no promise of texel-perfect sampling.

---

## The MVP: Rust and wgpu

Each part gets its own goal or plan later.

1. **Headless check.** Show that wgpu can render the reference scenes in the
   container, which has no GPU, and match the POC's hashes. If software
   rendering differs, decide how to compare before any port starts.
2. **Port the POC**, unsupervised, with the reference scenes as the definition of
   done.
3. **The engine.** It takes a bundle of world description and assets and gives a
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

- **Terrain textures in a transition:** crossfade the cardinal and diagonal
  cells, or swap halfway like the billboards? Control suggests the crossfade;
  jef decides after seeing both.
- **Sizes:** the demo's buffer and window.
- **Hosting:** where the public demo lives.

Longer-range design questions, such as lighting, are in
`notes/open-questions.md`. Lighting is not planned for the POC.
