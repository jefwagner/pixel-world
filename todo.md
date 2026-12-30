# TODO — POC step 5: walking and camera follow

Session goal: walk a hero around the village, with the camera following
(`ROADMAP.md`, POC step 5). Four items, one commit each, in one PR into `dev`
from `agent/walking`. Cleared at the end of the work chunk.

Decided with jef while planning:
- **The hero stays still on screen, and the world scrolls in whole art pixels.**
  The camera aims at where the hero is drawn. The roadmap had it follow the exact
  position, but a simulation showed the hero jumping in every frame, by up to one
  art pixel.
- **Equal speed along the ground in every direction,** about 3 tiles a second,
  not equal speed on screen. It suits a real 3D world, even though many old games
  did it the other way.
- A small walk animation is included, to check that animated sprites work.

## Items

- [x] **1. Give sprites a collision shape in the tileset**, so that every copy of a
  sprite blocks the same way.
  - A circle on the ground, with its radius in pixels: hero 6, tree 3 (just the
    trunk), bush 6. You can walk behind a tree's branches. At 6 px the hero's
    arms just touch a wall and never sink into it.
  - The manifest becomes version 4:
    `"hero": { "radius": 6, "pictures": { "N": … } }`. No picture changes.

- [x] **2. Move and collide, in pure code**, so that it can be tested in Node.
  - New module `www/walking.mjs`. It turns the held arrow keys into a direction
    on the ground for the current view, so "up" is always up the screen, and
    picks the hero's facing from the same angle.
  - Walls, trees, bushes, other characters and the edge of the map stop the hero,
    who slides along them. Walls count only at the hero's height, so you can walk
    under the gate.
  - Tests: every direction in all eight views, sliding, corners, the gate, and no
    slipping through walls after a slow frame.

- [x] **3. Walk in the demo, with the camera following.**
  - One object in a world file can have `"player": true`. In the village, that is
    a hero on the square.
  - The arrow keys walk. `V` still turns the camera, also while walking. In worlds
    without a player, the arrows move the camera as they do now.
  - A test walks the hero in all eight views and checks that it stays on the same
    screen pixel.
  - `verifyScene()` checks the world as it stands, wherever the hero is. The
    village's hashes change, because the camera starts on the hero.
  - Settle the backlog entry about crop offsets, which waits for this step, and
    correct the roadmap's description of the follow.

- [ ] **4. Animate the walk**, so that the hero doesn't glide.
  - Four generated frames per direction, with moving legs and arms. Standing
    still shows today's picture.
  - Done when `verifyAllScenes()` passes in jef's browser, walking looks right to
    jef, the baselines are updated, and `ROADMAP.md` marks POC step 5 as built.

Not in this session: climbing, jumping or changing height; other characters
walking; touch or gamepad controls; smooth turning between views (POC step 6).
