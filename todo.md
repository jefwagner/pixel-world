# TODO — POC step 2: vertical walls and a depth buffer

Session goal: draw one block, then a small building, exact in all eight views
(`ROADMAP.md`, POC step 2). Four items, one commit each, in one PR into `dev`
from `agent/walls`. Cleared at the end of the work chunk.

Decided with jef while planning:
- A wall level is V = 12 px, so a block is almost a cube. A building's storey is
  two levels, 24 px: characters about 1 tile wide and 1.5 tall (as in CrossCode
  and FFVI) then stand slightly shorter than a storey.
- A wall looks the same whichever way it faces, for now.

Checked while planning, with a CPU simulation of wall quads and a depth buffer:
a block and a two-level L-shaped building match whole cells pasted back to
front, at every pixel in all eight views.
- Diagonal wall transform, with `s` left to right as seen from outside and `t`
  down: `x = 10·s`, and `y = V·t + 5·s − 0.5` for the wall on the left of a
  corner, `y = V·t + 5·(1 − s) − 0.5` for the one on the right.
- Wall cells are 14 × V in cardinal views, 10 × (V + 4) in diagonal ones.
- A wall V pixels tall is `V / (14·cos 30°)` world units in every view.
- In our camera matrix nearer means a *larger* depth: clear to 0, keep the
  greater value. The matrix stays as it is.

- [x] **1. Add the wall geometry and cell transform**, so that walls sample 1:1
  as floors do.
  - New `www/walls.mjs`: the four wall directions, which are visible in each
    view, and the UV-to-cell transform above.
  - Tests: the transform agrees with the camera in all eight views; each column
    of a diagonal cell has exactly V texels.

- [x] **2. Add wall art to the tile set**, so that there is something to draw.
  - The generator draws `brick`, and an orientation wall with a different mark
    on each edge. Each wall has three cells: front, left and right.
  - They go in a third sheet, `basic.walls.png`. The manifest gets a `walls`
    section and becomes version 2; update `notes/tile-sheet-format.md`. The
    floor sheets don't change. `ASSETS.md` gets a row.

- [x] **3. Predict the whole scene in Node**, so that the GPU has something to
  match.
  - `composeScene()` extends `composeFloor()` with walls and roofs, pasted back
    to front.
  - Scenes: the floor alone, one block, and a small building one storey (two
    levels) tall.
  - Tests: it matches a CPU version of the shader with a depth buffer, at every
    pixel, in all eight views.

- [ ] **4. Draw walls with a depth buffer**, exact in all eight views.
  - A depth texture, and a second instanced draw for walls. Roofs reuse floor
    tiles, raised to the top of the wall.
  - `B` cycles the scenes. `verifyFloor()` becomes `verifyScene()`.
  - The final pass is always opaque, which should fix the white pixels seen with
    snapping off.
  - Done when every scene passes in all eight views, and new baselines are in
    `notes/snapshot-baselines.md`. jef runs the browser check.
  - `ROADMAP.md`: record the formula and the wall height, and mark POC step 2 as
    built. The changelog reports the formula, so that control can correct the
    wiki.
