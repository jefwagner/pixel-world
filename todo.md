# TODO — POC stretch goal: sloped roofs

Session goal: buildings with slate roofs that slope, texel-perfect in all eight
views (`ROADMAP.md`, "Stretch: sloped roofs"). Four items, one commit each, in one
PR into `dev` from `agent/roofs`. POC step 7, reference scenes and release, comes
after it. Cleared at the end of the work chunk.

Decided with jef while planning:
- **One pitch: 45°, a rise of 12 px per tile,** which is one wall level. Every roof
  tile then covers the same pixels in a view, so one texel can be one pixel. A
  simulation showed that most other pitches don't repeat from tile to tile.
- **Arrows in world files point uphill,** as seen in view N.
- **A new house in the village** gets the roof.

At this pitch a slope that faces away from the camera is hidden, so a roof texture
needs five cells: one facing the viewer, two sideways and two diagonal.

## Items

- [ ] **1. Slate art and roof cells**, so that a slope has a picture in every view.
  - The generator draws dark slate grey with squarish lighter highlights, in five
    cells. The manifest becomes version 5, with a `roofs` section.
  - Tests prove the pixel match: in all eight views, every slope tile covers the
    same pixels, and each pixel takes its own texel.

- [ ] **2. Slopes in world files.**
  - The legend gains `slope`, a roof name. A building gains an optional `slopes`
    map in rows that match `height`: `^`, `v`, `<` and `>` point uphill, and `.` is
    flat. `height` is the low edge, and the slope rises 12 px from there.
  - Work out the sloped surfaces, the triangular gables, and which walls are
    hidden. Slopes block walking as walls do.
  - Existing worlds don't change. `notes/world-format.md` describes slopes.

- [ ] **3. Predict slopes in Node.**
  - `composeScene()` draws slopes and gables, and hides heroes and trees behind
    them correctly. It matches the depth-buffer renderer at every pixel in all
    eight views.
  - If this grows beyond one commit, stop and replan.

- [ ] **4. Draw slopes on the GPU.**
  - Also during turns, without holes.
  - The village gets a new house with a slate roof, clear of the paths.
  - Done when `verifyAllScenes()` passes in jef's browser, the baselines are
    updated, and `ROADMAP.md` marks the stretch goal as built.

Not in this session: roofs that meet in an L or slope on all four sides (both need
triangular roof pieces), overhanging eaves, other pitches, and walking on roofs.
