# Roadmap — PixelWorld

The plan has two parts: a proof of concept (POC) in vanilla JavaScript and
WebGPU, then a minimum viable product (MVP) in Rust and wgpu. The POC is built
in pair and tdd sessions. The Rust work comes after it and may run
unsupervised.

**POC goal:** a small public demo, and a write-up a person can follow, showing
texel-perfect terrain, buildings and sprites in all eight views.

**Now:** the foundations below are built. **Next:** POC step 1, the instanced
floor grid.

## Built so far

One textured floor tile, drawn exactly in all eight views.

- **Render loop and readback.** GPU resources are created once, and each frame
  only encodes and submits. `snapshot()` reads the internal buffer back as a
  hash.
- **Camera.** `VIEWS` holds the eight views. `placeCamera()` snaps the camera to
  the view's pixel grid and returns the leftover as a crop offset.
- **1:1 sampling.** Each view samples its own pre-drawn cell from a tilesheet.
  `verifyTile()` compares the rendered cell with the cell in the sheet.

Later steps rely on these facts:

- **Snap parity.** In buffer pixels, cardinal views put the camera centre on
  whole x and whole y; diagonal views put it on whole x and *half*-pixel y.
- **The 9-row diamond.** With that parity a diagonal tile rasterises as rows of
  4, 8, 12, 16, 20, 16, 12, 8, 4 pixels, which tile cleanly. The 20×10 diamond
  is only the theoretical outline, so diagonal cells are 20×9. Whole-pixel y
  gives a 10-row shape instead, which doesn't tile cleanly.
- **The crop window.** The scene is drawn into a 180×150 buffer, and a 160×120
  window of it is shown at 4×. The window slides while the tiles stay put. With
  nearest sampling it can only move by whole buffer pixels (4 screen pixels);
  the fraction is just carried along.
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

### POC step 1: instanced floor grid

**Goal.** Draw many floor tiles from one shared quad.

- One vertex buffer for the unit quad, and one instance buffer
  (`stepMode: 'instance'`) with each tile's position and which tile it is. Check
  the `arrayStride` alignment rules.
- The atlas cell now varies per instance, so it can no longer come only from the
  one scene uniform.
- A small fixed grid, 4×4 or 8×8, mixing tiles from the sheet.

**Verify.** Every tile matches its cell exactly. At snapped camera positions the
seams are clean in all eight views; at unsnapped ones, slivers appear.
`tiled_blocks_odd.gif` (clean) and `tiled_blocks_even.gif` (slivers) in
`~/wiki/kb/assets/` show the difference. `verifyTile()` finds a tile by its
non-black pixels, so it needs another way to find one tile in a grid.

### POC step 2: vertical walls and a depth buffer

**Goal.** One block, then a small building. Walls come early because they are the
largest unproven part.

- Add a depth buffer, so walls and floors hide each other correctly.
- Cardinal wall cells are 14 × V rectangles. Diagonal ones are parallelograms,
  10 px wide and V tall, sheared by 5 px.
- **Derive the diagonal wall transform here.** The formula in
  `~/wiki/kb/Pixel-Perfect-Rendering.md`, `(p(u+v), V·v)`, looks wrong, because
  x should not depend on height. The likely form is `x = p·u`,
  `y = V·v ± q·u`, with the sign set by which way the wall faces. That is a
  guess to test, not a result. Report the answer so the wiki can be corrected.
- Extend the manifest format, and the tile generator, to hold wall cells.
- Decide the wall height V (see Open questions).

**Verify.** Wall cells match exactly, as floor tiles do. Check the edges where
walls meet floors and other walls, in all eight views.

### POC step 3: world description in JSON

**Goal.** A file describes the world, replacing what steps 1 and 2 hardcoded.

- It lists the tilesheets, terrain, buildings and objects.
- Keep it simple. The lasting format is chosen in the MVP.

**Verify.** Loading the file gives the same hashes as the hardcoded scene.
Invalid files are rejected with a clear message, as `validateManifest()` does.

### POC step 4: billboards

**Goal.** Camera-facing sprites for characters, trees and bushes.

- Eight directions per sprite, instanced, drawn 1:1 and snapped to whole buffer
  pixels.
- Alpha-test the sprites: each texel is either drawn or discarded. Depth then
  works without sorting, and there is no blending to choose.
- Watch for sprites cutting into nearby walls, above all in diagonal views.
- The sprite art follows the rule in `ASSETS.md`.

**Verify.** Sprites match their cells exactly in all eight views, with clean
edges, and are hidden correctly by walls in front of them.

### POC step 5: walking and camera follow

**Goal.** A character walks around the world and the camera follows.

- Movement is relative to the screen, so "up" stays up in every view.
- The character's position is continuous; only the camera snaps. The follow
  feeds that position to `placeCamera()`, which already does the snap and crop.
- Simple blocking at walls.

**Verify.** While walking, tiles never change their pixels; the picture slides by
whole buffer pixels. The sprite and the world should not jitter against each
other. Walls stop the character in all eight views.

### POC step 6: view transitions

**Goal.** A quick eased turn between neighbouring views, in the style of Fez.

- The camera target stays fixed during the turn.
- Azimuth, elevation, `s_x` and `s_y` are interpolated with easing, such as
  smoothstep, `t²(3 − 2t)`. Azimuth takes the short way round (315° to 0°).
- A 90° turn is two 45° turns, passing through the view between them.
- Terrain and buildings keep sampling their textures as the mesh turns.
  Texel-perfect sampling is not required until the turn ends.
- Billboards stay camera-facing and swap direction halfway.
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
- **Sizes:** the wall height in pixels, and the demo's buffer and window. A
  larger buffer at a smaller scale also scrolls in finer steps: 320×240 at 2×
  moves by 2 screen pixels, not 4.
- **Hosting:** where the public demo lives.

Longer-range design questions, such as lighting, are in
`notes/open-questions.md`. Lighting is not planned for the POC.
