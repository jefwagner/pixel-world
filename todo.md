# TODO — POC step 1: instanced floor grid

Session goal: draw an 8×8 floor from one shared quad, exact in all eight views
(`ROADMAP.md`, POC step 1). Four items, one commit each, in one PR into `dev`
from `agent/floor-grid`. Cleared at the end of the work chunk.

Checked while planning, with a CPU simulation of an 8×8 floor: with the camera
snapped, every pixel is right in all eight views, so the sampling maths should
not need to change. A flat floor never has gaps, even unsnapped. What goes wrong
unsnapped is wrong or black pixels along the seams, in diagonal views only.

- [x] **1. Move the test files out of `www/`**, so that they are no longer
  served over HTTP.
  - All four suites go in `tests/`, including the one in `tools/`. Fix their
    imports, the "run with" comments, and the README's command and layout table.
  - Done when the same 119 tests pass from `tests/`.

- [ ] **2. Add pure floor helpers**, so that the whole picture can be predicted
  in Node.
  - New `www/floor.mjs`: the 8×8 layouts, their instance data (x, z, tile
    number), and each tile's atlas rectangle for a view.
  - Layouts: one filled with each tile type, then a last one that picks tiles
    pseudo-randomly from a fixed seed, so it is the same on every load.
  - `composeFloor()` builds the expected frame by copying whole cells to their
    projected positions. It doesn't use the UV transform, so it is a separate
    check on the shader.
  - Tests: instance layout and stride; rectangles for every view; the random
    layout is repeatable and uses every tile type; no gaps or overlaps between
    cells in all eight views.

- [ ] **3. Draw the floor with one instanced call**, exact in all eight views.
  - An instance buffer (`stepMode: 'instance'`), and a small storage buffer of
    tile rectangles rewritten for the current view. Turning the view doesn't
    change the instance data.
  - `T` cycles the layouts: all dirt, all grass and so on, then the random mix.
    The demo opens on the random mix.
  - Centre the camera target on the floor. The buffer and window sizes stay.
  - Replace `verifyTile()` and `verifyAllTiles()` with `verifyFloor()`, which
    compares the full buffer with `composeFloor()` and reports how many pixels
    differ and where the first one is.
  - Done when `verifyFloor()` reports 0 differences for every layout in all
    eight views, and new baselines are in `notes/snapshot-baselines.md`. jef
    runs the browser check.

- [ ] **4. Add a snap on/off key**, to show why snapping matters.
  - `S` turns camera snapping off and on; the console says which.
  - Done when, on the random mix, `verifyFloor()` fails in diagonal views with
    snapping off and passes again with it on. Record the counts.
  - Correct the sliver wording in `ROADMAP.md` (true slivers need walls, so they
    move to POC step 2), and mark POC step 1 as built.
