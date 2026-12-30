# TODO — POC step 4: vertical billboards

Session goal: characters, trees and bushes are flat cut-outs that stand
vertically in the world and turn to face the camera in x-z (`ROADMAP.md`, POC
step 4). Four items, one commit each, in one PR into `dev` from
`agent/billboards`. Cleared at the end of the work chunk.

Decided with jef while planning:
- A sprite's quad is vertical, so its depth changes up its height as a wall's
  does. It is `width / (14 × the view's horizontal stretch)` world units wide
  and `height × 0.0825` tall, which makes one texel exactly one pixel in all
  eight views.
- Positions in x and z are any number. Overlaps are resolved by the ordinary
  depth test, with no special rules. A simulation agreed with a line-of-sight
  check at every pixel, for sprites up to 40×48 at random places.
- Two rules prevent flicker. Halves always round the same way, up the screen and
  to the left. Of two sprites at the same depth, the one listed first wins.
- Collision shapes come with walking, in POC step 5. They would belong with the
  sprite in the tileset.

## Items

- [x] **1. Add sprite art to the tile set**, so that there is something to draw.
  - Generated placeholders: a character (14×21, eight directions), a tree (about
    24×34) and a bush (about 16×11). A tree or bush looks the same from every
    side, so it has one picture.
  - A fourth sheet, `basic.sprites.png`, and a `sprites` section in the manifest,
    which becomes version 3. The other sheets don't change. `ASSETS.md` gets a
    row, and `notes/tile-sheet-format.md` describes the section.

- [ ] **2. Place sprites in world files**, so that a world says what stands in it.
  - `"objects": [{ "sprite": "hero", "x": 5.5, "y": 0, "z": 6.25, "facing": "S" }]`
  - `x` and `z` are where the feet are, in tiles, so 5.5 is the middle of tile 5.
    `y` is in whole pixels.
  - `facing` is a compass direction in the world, only for sprites with eight
    directions.
  - Rejects unknown sprites and directions, and feet outside the map. Overlapping
    a building or another object is allowed.

- [ ] **3. Predict sprites in Node**, so that the GPU has something to match.
  - New pure module `www/sprites.mjs`: which picture to show in each view, the
    quad's size and position, and its instance data.
  - `composeScene()` pastes sprites after the blocks, farthest first, and leaves
    out each pixel whose line of sight to the camera meets a block. It uses no
    depth values.
  - Tests compare it with the CPU depth-buffer renderer, including sprites that
    overlap walls and each other.

- [ ] **4. Draw sprites on the GPU**, exact in all eight views.
  - A third instanced draw with the same depth buffer. Transparent texels are
    discarded.
  - The village gets characters, trees and bushes, with someone under the gate
    and someone on top of it.
  - Done when `verifyAllScenes()` passes in jef's browser, the baselines are
    updated (only the village's change), and `ROADMAP.md` describes vertical
    billboards and marks POC step 4 as built.

Not in this session: walking, animation, shadows, or fading what hides a
character.
