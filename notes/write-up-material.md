# Material for the write-up

Facts, numbers, choices and pictures for jef's post, in the order the ideas build
on each other. These are notes, not text to paste: the words of the post are
jef's.

- Demo: <https://jefwagner.github.io/pixel-world/>
- Built between 2026-12-29 and 2026-12-30 on a first renderer started in
  September. `changelog.md` has each step.

## Numbers

`tests/writeUpMaterial.test.mjs` compares every row with the code. A straight view
is N, E, S or W.

| What | Value |
|---|---|
| Views | 8 |
| Demo worlds | 4 |
| Floor cell, straight views | 14 × 7 px |
| Floor cell, diagonal views | 20 × 9 px |
| Wall cell, straight views | 14 × 12 px |
| Wall cell, diagonal views | 10 × 16 px |
| Pixels per world unit | 14 |
| Camera elevation, straight views | 30° |
| Camera elevation, diagonal views | 30.25° |
| Stretch across, diagonal views | 1.01015 |
| Stretch down, diagonal views | 1.00255 |
| Buffer | 180 × 150 px |
| Window | 160 × 120 px |
| Wall level | 12 px |
| Wall level in world units | 0.9897 |
| Walking speed | 3 tiles/s |
| Walk frames | 4, 0.125 s each |
| One turn of 45° | 0.3 s |

## The aim

- Old top-down games felt like 3D worlds, though they weren't. Modern "HD-2D"
  games are 3D, but lose the sense that every pixel was placed with intention.
  This is jef's own wording, in `README.md`.
- So: a real 3D world, in which every pixel on screen was drawn for the view you
  see it in.
- **What counts as proof:** each screen pixel shows exactly one pixel of the art,
  in all eight views. That can be checked by a program, not only by eye.

**In the demo:** press `Q` or `E` eight times to go all the way round.

## Tile sizes

- One square floor tile, seen from 30° above, is twice as wide as it is high:
  14 × 7. From a corner it's a diamond.
- The diamond of a 14-pixel tile would be 19.8 pixels wide, not a whole number. A
  stretch of about 1% makes it 20. A second, smaller stretch and a slightly steeper
  camera make the height come out whole too, with walls equally tall in every view.
- 14 is the smallest tile size in the wiki's table of good fits.
- **Its rows:** 4, 8, 12, 16, 20, 16, 12, 8 and 4 pixels. That is 9 rows, though
  the outline is 10 high.
- **Code:** `www/projection.mjs` (`VIEWS`), `www/tiles.mjs` (`cellTransform()`).

## One picture per view

- The same tile has a separate small picture, a cell, for each of the eight views.
  Nothing is warped to fit: the shader finds a pixel's place on the tile, and then
  the one texel of the cell that belongs there.
- For a place `(u, v)` on a floor tile, before each view's own rotation:
  - straight: `x = 14u`, `y = 7v`
  - diagonal: `x = 10(u + v)`, `y = 5(u − v) + 4.5`
- The scene is drawn small, at one buffer pixel per art pixel. A second pass
  enlarges it by the largest whole number that fits the browser window.
- **Code:** `www/shader.wgsl` (`fs_scene`, `fs_present`), `www/tiles.mjs`
  (`orientedCellTransform()`), `www/page.mjs` (`fitPicture()`).

## The camera grid

- Tiles only cover the same pixels everywhere if the camera stands on a grid. In
  buffer pixels: whole x and whole y in straight views, whole x and *half* y in
  diagonal views.
- **Why half:** with whole y the diamond gets 10 rows instead of 9, and that shape
  doesn't tile cleanly.
- Without the grid, pixels along the edges of diagonal tiles look for a texel
  outside their cell, and find a neighbouring cell or nothing. Straight views stay
  correct.
- A quarter of a pixel is enough to matter. In a simulation the first seams appear
  between 0.2 and 0.3 pixels off the grid vertically, if x is on it.
- The camera still seems to move freely: the buffer is larger than the window, and
  the window slides by what is left over.

![Snapped on the left, unsnapped on the right](pictures/seams.png)

- **About this picture:** view NE of the bare floor. The left camera is on the
  grid; the right one is 0.05 pixels across and 0.35 pixels down from it. In the
  right half's whole buffer, 631 pixels are wrong.
- It is a simulation in `tools/pictures.mjs`, so a GPU's wrong pixels can differ.
  At the demo's own starting point, half a pixel off the grid, jef counted 1638 to
  1708 in the browser. There, samples fall right on the borders between texels.

**In the demo:** press `B` for the bare floor, then `G`.

**Code:** `www/projection.mjs` (`snapCamera()`, `placeCamera()`).

## Walls, depth and roofs

- **Walls** in a diagonal view are leaning cells, 10 pixels wide. With `s` from
  left to right and `t` down, both from 0 to 1, and V the height in pixels:
  - left of a block's near corner: `x = 10s`, `y = V·t + 5s − 0.5`
  - right of it: `x = 10s`, `y = V·t + 5(1 − s) − 0.5`
- **A level is 12 pixels,** so a block is almost a cube. A storey is two levels,
  which suits characters about 1 tile wide and 1.5 tall.
- **Any whole height works** in all eight views, because of the second stretch.
- **Depth** is the ordinary kind: a depth buffer, and no sorting.
- **Roofs** were meant to be a compromise, without exact pixels. They turned out
  exact, but only at some pitches. A roof tile must cover the same pixels as the
  next one. Rises of 4, 8 and 12 pixels per tile do; most others don't. We use 12,
  which is 45°.
- A slope that faces away is hidden, so a roof needs only five cells.
- **Code:** `www/walls.mjs` (`wallCellTransform()`), `www/roofs.mjs`
  (`roofCellTransform()`), `www/scene.mjs` (`sceneSurfaces()`).

## Sprites

- Characters, trees and bushes are flat cut-outs that stand upright, and turn only
  around the vertical axis. jef chose this over tilting them towards the camera.
- **Why it matters:** a sprite's depth then changes up its height, as a wall's
  does. If it all had the depth of its feet, a wall behind it could cut off its
  head.
- They stand anywhere, not only in the middle of a tile, and need no sorting.
- **Two rules against flicker:**
  - Positions are rounded after a nudge of 1/256 pixel, because the middle of a
    tile falls exactly between two pixel rows.
  - Each object comes forward by a tiny step, the first in the list most, so that
    two at the same depth never fight.
- The hero has eight directions and four walk frames in each. Standing still, it
  plays four idle frames, and trees and bushes sway between two. Zelda Wagner drew
  the characters and plants.
- **Code:** `www/sprites.mjs` (`spriteOrigin()`, `spritePicture()`).

## Walking and following

- "Up" is up the screen in every view.
- Speed is equal along the *ground*, so walking up the screen looks slower than
  walking across it. jef chose that because it suits a real 3D world.
- The hero is a circle on the ground. It slides along walls and round trees, and
  passes under the gate, because only things at its own height count.
- **The surprise:** the plan was for the camera to follow the hero's exact
  position. That would have shaken the hero by up to a pixel in every frame,
  because the hero is drawn on whole pixels. So the camera follows where the hero
  is *drawn*. The hero then never moves on screen.
- **The price:** the world scrolls by whole art pixels, and looks jumpy.
- **Code:** `www/walking.mjs` (`walk()`), `www/sprites.mjs` (`followCamera()`),
  `notes/camera-follow.md`.

## Turning

- The camera really turns; only the ends are on the grid. Both ends are exactly
  the still views.
- In between, each pixel of a 4 × 4 block switches from the old view's cells to
  the new view's at its own moment.
- jef compared three ways. At full speed they were hard to tell apart. Slowed
  down:

  | Way | Result |
  |---|---|
  | Swap everything halfway | a sudden change |
  | Crossfade | gradual, but with mixed colours that aren't in the art |
  | Dither | gradual, and every pixel keeps a colour from the art. Chosen |

- **The double tap:** at first each 45° sped up and braked by itself, and two
  quick presses clearly stopped halfway. Now a turn brakes only near the last view
  it's heading for.
- Mid-turn, 1 or 2 pixels in 100 would look just outside their cell. They take the
  nearest filled texel instead.
- **Code:** `www/turning.mjs` (`turnCamera()`, `advanceTurn()`, `hasSwitched()`).

**In the demo:** tap `E` twice quickly, then once and wait.

## Checking a renderer

- Shaders can't run in the test suite. So the arithmetic lives in plain modules
  that Node can test, and the browser checks the rest.
- **A hash of the frame** says whether anything changed at all.
- **A predicted frame** says what is wrong. `composeScene()` builds each still
  frame in a completely different way, by pasting whole cells from far to near. It
  uses no depth values and none of the shader's arithmetic.
- `verifyAllScenes()` compares every pixel of the GPU's frame with it: 4 worlds ×
  6 floors × 8 views = 192 frames. jef has confirmed 192 of 192.
- Turns can't be predicted that way. They are checked with a renderer written in
  JavaScript for the tests, in Node only.
- **A rare difference:** in 5 of 480,000 random positions, a GPU's 32-bit rounding
  would put the hero one pixel away from the prediction. This is calculated, and
  hasn't been seen.
- **Code:** `www/scene.mjs` (`composeScene()`), `tests/scene.test.mjs`,
  `references/references.json`.

## What isn't solved

- **Lighting,** the point jef wants to stress: a real 3D world invites moving
  lights, but pixel art has its light painted in, and the two contradict each
  other. `notes/open-questions.md` has the options.
- **Scrolling** is jumpy while the camera follows the hero.
- **Roofs** that meet in an L or slope on all four sides, overhanging eaves, and
  other pitches.
- **Touch:** the demo needs a keyboard.
- **The art** comes from a program. Real pixel art is the actual test of the idea.
- **Next:** a version in Rust and wgpu, checked against `references/`.

## Where the old wiki pages are wrong or differ

Checked against both sides on 2026-12-30. The pages are in `~/wiki/kb/`, and only
control changes them. **Wrong** means that the page's own aim fails that way;
**differs** means that we chose something else.

| Page | It says | Here | |
|---|---|---|---|
| Pixel-Perfect-Rendering, View-Transitions | diagonal walls read `(p(u + v), V·v)` | x doesn't depend on height: see "Walls, depth and roofs" | wrong |
| Pixel-Perfect-Rendering, View-Transitions | diagonal floors read `y = q(u − v + 1)`, so 5 is added | 4.5 is added, to suit 9 rows | wrong for our cells |
| Pixel-Math | the artist paints a 20 × 10 diamond | the cell is 20 × 9; 10 is only the outline | wrong |
| Camera-Snapping-and-Scrolling | the sub-pixel offset keeps motion fluid | true for a free camera, but it shakes a character that the camera follows | incomplete |
| Pixel-Perfect-Rendering | the buffer is 320 × 240 | 180 × 150, of which 160 × 120 shows | differs |
| View-Transitions | azimuth jumps, and only pitch and stretch change gradually | azimuth turns too | differs |
| View-Transitions | the two views crossfade | pixels switch one by one | differs |
| View-Transitions | a 90° turn is two turns, each with its own easing | one movement, which brakes only at the end | differs |

## Pictures

The village as visitors see it, 640 × 480, four screen pixels per art pixel.
`node tools/make-pictures.mjs` writes them. They match the reference pictures of
the village, which jef confirmed in the browser with `verifyAllScenes()`.

| | |
|---|---|
| ![View N](pictures/village-n.png) | ![View NE](pictures/village-ne.png) |
| ![View E](pictures/village-e.png) | ![View SE](pictures/village-se.png) |
| ![View S](pictures/village-s.png) | ![View SW](pictures/village-sw.png) |
| ![View W](pictures/village-w.png) | ![View NW](pictures/village-nw.png) |

- Show them at 640 × 480 or a whole multiple, with `image-rendering: pixelated`
  in the page's CSS, or the browser will blur them.
- There is no picture of a turn. A screen recording of the demo would show it.
