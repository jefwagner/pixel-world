# Changelog

## 2027-01-02 — Zelda Wagner's pixel art

Done with jef in tdd mode on `agent/zelda-art`. Zelda Wagner, jef's daughter, drew the
characters and plants, and her art replaces the generated placeholders in both versions.

- **The hero, tree and bush** are hers. Her files are in `art/`, unchanged, and
  `tools/spriteArt.mjs` cuts them out for the sprite sheet. The hero is 24 pixels tall,
  the most that fits under a gate.
- **Four NPCs** stand in the village in place of the extra heroes. They are only
  numbered for now.
- **Idle animations.** The hero, trees and bushes move while they stand still. The
  tileset format, now version 6, lists the frames and their timing for each sprite.
- **The license** is CC BY 4.0 for her art, and still MIT for the code. `ASSETS.md`, the
  README and the demo page credit her.
- **The references** of the two village scenes are new, and the other three are
  unchanged. They show every sprite's standing picture.
- **In a browser:** jef got 192/192 from `verifyAllScenes()`, and 40 of 40 for both
  hashes from the Rust demo's `verifyReferences()`.
- There are 301 Node tests, up from 286, and 56 Rust tests, up from 53.

## 2026-12-30 — The Rust port: core, renderer and web demo

Done unsupervised on `agent/2026-12-30-rust-port`, for the goal in
`notes/goal-2026-12-30-rust-port.md`. The proof of concept now also exists in Rust and
wgpu. `notes/rust-port.md` describes it.

- **The gate held.** wgpu on lavapipe, a software GPU, drew the floor scene exactly at the
  first try, with `www/shader.wgsl` unchanged.
- **The core** needs no GPU and no browser. It is compared with what the JavaScript modules
  return: cameras, buffers, turns, walks, and the messages for bad files.
- **The renderer** matches all five reference scenes in all eight views: 40 of 40 buffers
  and 40 of 40 windows. The alley scene is among them, and had never been compared with a
  GPU before.
- **Turns** differ from a CPU prediction in 213 pixels of 64 frames, at most 38 of 27,000
  in one. The largest differences are wall edges that pass through pixel centres.
- **The web demo** is built by `cargo run -p xtask -- web`. The wasm file is 743 kB, or
  243 kB compressed. `verifyReferences()` checks the hashes in the browser.
- **In a browser:** jef ran it in Chrome and Firefox. It looks the same as the JavaScript
  version, and `verifyReferences()` gave 40 of 40 for both hashes.
- **Decided:** no CI for the Rust tests until there is something to publish for other
  platforms. The draft waits in `notes/rust-ci.yml`.
- There are 286 Node tests, up from 283, and 53 Rust tests.

## 2026-12-30 — POC step 7: reference scenes, demo page and publishing

Done with jef in tdd mode on `agent/release`. The proof of concept is now built.
The release, from `dev` to `main`, is still to come.

- **Reference scenes.** `references/` holds five scenes in all eight views, as
  pictures and as a JSON file with cameras, objects and hashes, so that the Rust
  port has something to match. `notes/reference-scenes.md` explains them without
  the JavaScript.
- **A page for visitors.** The demo opens on the village, with a line about the
  keys. The picture takes the largest whole-number scale that fits, in real
  screen pixels. Without WebGPU, or if loading fails, the page says so in plain
  words. Snapping moved from `S` to `G`, because visitors who walk with W, A, S
  and D would have broken the seams.
- **Publishing.** `notes/pages.yml` is a GitHub Actions workflow that tests, then
  publishes only `www/`, whenever `main` changes. jef has to move it into place and
  enable Pages, because the agents' token can't: see `notes/publishing.md`.
- **Material for the write-up.** `notes/write-up-material.md` and
  `notes/pictures/`: facts, checked numbers and pictures. The post is jef's to
  write.
- **For control: the old wiki pages.** The material lists eight places where
  `Pixel-Math`, `Pixel-Perfect-Rendering`, `Camera-Snapping-and-Scrolling` and
  `View-Transitions` in `~/wiki/kb/` are wrong or differ. New among them: the
  diagonal floor formula adds 5 where 9-row cells need 4.5, and View-Transitions
  repeats the wrong wall formula.
- **Learned:** seams appear only when the camera is more than about a quarter of a
  pixel off its grid. This comes from a simulation.
- **Decided:** the window stays 160 × 120, the demo lives at
  `https://jefwagner.github.io/pixel-world/`, and the jumpy scrolling stays for
  the public demo.
- **Verification.** jef confirmed in the browser that all 192 combinations of
  world, floor and view match. Not compared in a browser: the fifth reference
  scene, with the hero in an alley. Not tested before the release: the workflow,
  and the demo at its public address.
- There are 283 tests, up from 262.
- Next is the release, then the plan for the Rust MVP.

## 2026-12-30 — POC stretch goal: sloped roofs

Done with jef in tdd mode on `agent/roofs`.

- **Exact after all.** The roadmap promised no texel-perfect sampling for slopes.
  At one pitch it works: when a slope rises one wall level across a tile, 45°,
  every roof tile covers the same pixels in each of the eight views. Most other
  pitches don't repeat from tile to tile.
- **Slate.** The generator draws a dark grey roof with lighter squarish shingles.
  A slope that faces away is hidden, so a roof needs five cells (manifest
  version 5). Their corners are filled in, so turns can't sample a hole.
- **World files.** A building can have a `slopes` map, where arrows point uphill as
  seen in view N. The sides become gables. Slopes hide what is behind them and
  block walking as walls do.
- **The village** has a new slate-roofed house at the west edge of the plaza.
- **Verification.** jef confirmed in the browser that all 192 combinations of
  world, floor and view match. Turns are checked in Node only, with a CPU
  renderer.
- There are 262 tests, up from 235.
- Not included: roofs that meet in an L or slope on all four sides, overhanging
  eaves, and other pitches. They are in `backlog.md`.
- Next is POC step 7, reference scenes and release.

## 2026-12-30 — POC step 6: view transitions

Done with jef in tdd mode on `agent/turning`.

- **Turning.** `Q` and `E` turn the view by 45° in 0.3 s. The hero waits and stays
  on its screen pixel, and both ends of a turn are exactly the still views. `V`
  still jumps, for debugging.
- **Quick presses carry on.** The latest press during a turn is remembered. The
  first version eased each 45° by itself, and jef found that a double tap clearly
  stopped halfway. Now a turn speeds up, and brakes only as it nears the last view
  it's heading for.
- **No holes.** Between views, some samples fall just outside a cell's filled
  shape. The shader moves them to the nearest filled texel, only while turning. A
  wall that is edge-on in one of the two views uses its cell from the other.
- **Dithering.** Each pixel of a 4 × 4 block changes from the old view's cells to
  the new view's at its own moment. jef compared this with a swap halfway and a
  crossfade, and liked it best when slowed down. Every pixel keeps a colour from
  the art. The scene is drawn twice while turning.
- **For the MVP,** `ROADMAP.md` notes jef's idea for a looser link between camera
  and character: a rubber band with a dead zone and a maximum distance.
- **Verification.** jef confirmed in the browser that all 192 combinations of
  world, floor and view match, and that `verifyScene()` passes after turning.
  Pictures in the middle of a turn are checked in Node only, with a CPU renderer.
- There are 235 tests, up from 213.
- Next is POC step 7, reference scenes and release.

## 2026-12-30 — POC step 5: walking and camera follow

Done with jef in tdd mode on `agent/walking`.

- **Walking.** The arrow keys walk a hero around the village. "Up" is up the
  screen in every view, also when the view turns mid-walk. Speed is equal along
  the ground in every direction, not on screen: jef chose that because it suits a
  real 3D world.
- **Collisions.** Each sprite has a radius in the tileset (manifest version 4), a
  circle on the ground. The hero slides along walls and round trees, stays on the
  map, and walks under the gate, because only things at its own height count.
- **Camera follow.** The camera aims at where the hero is drawn, on whole art
  pixels, so the hero stays on one screen pixel. The roadmap had it follow the
  exact position, which a simulation showed would shake the hero in every frame.
  See `notes/camera-follow.md`.
- **Known drawback.** The world scrolls by whole art pixels, which looks jumpy.
  jef kept it for now, and `backlog.md` has an entry to compare the options.
- **Walk animation.** Four generated frames for each direction. The shader didn't
  need to change.
- **World files** can mark one object with `"player": true`. Worlds without one
  keep the free camera.
- **Verification.** jef confirmed in the browser that all 192 combinations of
  world, floor and view match, with the hero at its starting place.
- There are 213 tests, up from 185.
- Next is POC step 6, view transitions.

## 2026-12-30 — POC step 4: billboards

Done with jef in tdd mode on `agent/billboards`.

- **Upright billboards.** Characters, trees and bushes are flat cut-outs that
  stand vertically and turn to face the camera in x and z. The roadmap had
  planned sprites that face the camera fully; jef changed that. Depth now changes
  up a sprite's height as a wall's does, so walls behind it don't cut off its
  head, and one texel is still exactly one pixel in all eight views.
- **No special rules for overlaps.** Sprites stand anywhere in x and z, and the
  depth test decides what is seen. Transparent texels are discarded, so nothing
  is sorted or blended.
- **Two rules against flicker.** Positions are rounded after a nudge of 1/256 px,
  because the middle of a tile falls exactly between two pixel rows. Every object
  also comes forward by a tiny step, the first in the list most, which settles
  equal depths.
- **Art.** The generator draws a placeholder hero in eight directions, a tree and
  a bush, until jef's own art replaces them. Manifest version 3 adds a `sprites`
  section.
- **World files** can list `objects`, described in `notes/world-format.md`. The
  village has 15, with a hero under its gate and one on top.
- **Verification.** `composeScene()` predicts sprites by checking each pixel's
  line of sight to the camera, without depth values. jef confirmed in the browser
  that all 192 combinations of world, floor and view match.
- `README.md` now says why the project exists.
- There are 185 tests, up from 163.
- Next is POC step 5, walking and camera follow. It brings collision shapes,
  which belong with the sprite in the tileset.

## 2026-12-29 — POC step 3: a world description in JSON

Done with jef in tdd mode on `agent/world-json`.

- **World files.** The demo loads its scenes from `www/worlds/`; nothing about
  them is hardcoded any more. `parseWorld()` in `www/world.mjs` checks each file
  against its tileset, and errors name the file and the place in it.
- **The format,** settled with jef and described in `notes/world-format.md`. A
  legend maps one-character keys to what a block is made of (`top`, `wall`).
  Terrain is a map of those keys, laid out like the screen in view N. Buildings
  have a position, a base height `y`, and a height map of their footprint, so
  they can float. A bridge is a building with a raised `y`.
- **Heights are whole pixels.** One pixel of height is an awkward decimal in world
  units (about 0.0825), so the loader converts it. Whole-pixel heights are exact
  in all eight views.
- **In the format but not drawn yet,** and rejected with a clear message: raised
  ground, sunken buildings, and heights between multiples of 12. They are in
  `backlog.md`. `objects` comes with sprites in POC step 4.
- **Village.** A 16×12 world with a gate whose deck floats over the path. It
  needed only a new file and its name in the demo's list. `B` cycles the four
  worlds, and `T` the floors of the current one.
- **Verification.** jef confirmed in the browser that all 192 combinations of
  world, floor and view match the predicted frames. A test now checks 32 recorded
  hashes, so Node catches any change to the predicted picture.
- There are 163 tests, up from 151.
- Next is POC step 4, billboards.

## 2026-12-29 — POC step 2: vertical walls and a depth buffer

Done with jef in tdd mode on `agent/walls`.

- **Walls.** The demo opens on a small L-shaped brick building on the 8×8 floor.
  Walls are a second instanced draw with a depth buffer; roofs are floor tiles
  raised to the wall top. `B` cycles three scenes: the bare floor, one block, and
  the building.
- **For control: the wiki's wall formula is wrong.**
  `~/wiki/kb/Pixel-Perfect-Rendering.md` gives `(p(u+v), V·v)` for diagonal
  walls, but x doesn't depend on height. With `s` left to right as seen from
  outside, `t` down, and V the wall height in pixels: `x = 10·s`, and
  `y = V·t + 5·s − 0.5` for the wall on the left of a block's near corner or
  `y = V·t + 5·(1 − s) − 0.5` for the one on the right. The cell is 10 × (V + 4).
  Checked against the real camera matrix and in the browser.
- **Wall height.** A level is 12 px, so a block is almost a cube. A storey is two
  levels, 24 px, to suit characters about 1 tile wide and 1.5 tall.
- **Depth runs backwards.** In our camera matrix nearer means a larger depth, so
  the depth buffer clears to 0 and keeps the greater value.
- **Manifest version 2** adds a `walls` section and a third sheet. The format is
  in `notes/tile-sheet-format.md`.
- **Verification.** `composeScene()` in `www/scene.mjs` predicts the frame by
  pasting whole cells from far to near, without depth values or the shader's UV
  maths. In Node it matches a CPU depth-buffer renderer at every pixel.
  `verifyScene()` compares the GPU with it: jef saw all views look right in the
  browser, and the 82 of 144 combinations in the pasted output all pass.
- **White seams explained.** With snapping off, transparent texels let the page
  show through. The final pass is now always opaque, so those pixels are black.
- **Not done:** whether a wrong snap shows slivers of wall at the seams wasn't
  measured. It is in `backlog.md`.
- There are 151 tests, up from 124.
- Next is POC step 3, a world description in JSON.

## 2026-12-29 — POC step 1: the instanced floor grid

Done with jef in tdd mode on `agent/floor-grid`.

- **Floor.** The demo draws an 8×8 floor from one shared quad with a single
  instanced call. `T` cycles six layouts: one per tile, then a mix from a fixed
  seed. Turning the camera rewrites only a small buffer of atlas rectangles. The
  sampling maths did not change.
- **Verification.** `composeFloor()` in `www/floor.mjs` predicts the whole frame
  without the shader's UV maths, and `verifyFloor()` compares every pixel with
  it. jef confirmed in the browser that all 48 combinations of layout and view
  pass and that the snapshot hashes match `notes/snapshot-baselines.md`.
- **Snapping.** `S` turns camera snapping off. A flat floor never has gaps;
  unsnapped diagonal views show wrong or empty pixels along the seams instead.
  jef confirmed it in the browser: about 1640 to 1710 wrong pixels in each
  diagonal view, none in cardinal views, and none anywhere with snapping on.
- **Roadmap corrections.** Slivers need walls, so that check moves to POC step 2.
  The crop window can move by single screen pixels and stay sharp, not only by
  whole buffer pixels as the roadmap said. A simulation showed this, and jef
  saw the floor move by less than one of its own pixels.
- **Tests** live in `tests/`, out of the served directory, and one command runs
  them: `node --test tests/*.test.mjs`. There are 124, up from 119.
- Next is POC step 2, vertical walls and a depth buffer.

## 2026-12-29 — MIT license, self-made tiles, and the merged roadmap

Brief: `brief-2026-12-29-license-roadmap.md` (control), done with jef in tdd
mode in two PRs: #14 (license and assets) and `agent/roadmap-rewrite`.

- **License.** `LICENSE` (MIT, Jef Wagner) and `ASSETS.md` now exist at the repo
  root. `ASSETS.md` lists every image with its source and license, and nothing
  is added without a license that allows redistribution. jef made the two gifs
  in `notes/pixelworld-v2/` himself; they are MIT too.
- **Tiles.** The flower sheets, made from a purchased pack, are deleted. History
  is not rewritten, so old commits still have them. `www/assets/basic/` replaces
  them: dirt, grass, stone, water and an orientation test, generated by
  `node tools/make-tiles.mjs` with no dependencies and no source image. The
  manifest stays at version 1, and the sampling code and shader did not change.
- **Tests.** `node --test` passes 119 tests: the previous 109, plus 10 for the
  generator. jef confirmed in the browser that `verifyAllTiles()` passes in all
  eight views and that the snapshot hashes match. The baselines are in
  `notes/snapshot-baselines.md`, which isn't cleared each session.
- **Public repo.** `AGENTS.md` says that the repo is public and everything
  pushed is published. The tailnet hostname is gone from it and the README, and
  their credential details are shorter. The README's containment commands now
  take the token path from `$PAT_FILE`; that form has not been run yet.
- **Roadmap.** `ROADMAP.md` is rewritten: what is built, seven POC steps, then a
  Rust/wgpu MVP, loose ideas and open questions. Next is POC step 1, the
  instanced floor grid.
- **For the wiki**, two points to check: the diagonal wall formula in
  `Pixel-Perfect-Rendering.md` looks wrong and will be derived in POC step 2;
  `View-Transitions.md` changes azimuth instantly and settles on a crossfade,
  while the roadmap turns azimuth smoothly and leaves the crossfade open.

## 2026-12-11 — Started by agentkit up, on the installed kit

Brief: `brief-2026-12-11-rerender-wave.md` (control's re-render wave), done
with jef in pair mode on `agent/rerender-wave`.

- Re-rendered `.devcontainer/` on kit e6c0317. The diff was only what the
  brief expected: `kit:` mounts now come from the installed kit at
  `~/.local/share/agent-kit/` rather than agent-kit's working tree,
  `SHELL=/bin/bash`, the askpass comment names the PAT's real scope, and
  `initializeCommand` refuses a plain `devcontainer up`. `agentkit.toml`
  is unchanged.
- The container now starts with `agentkit up` and is entered with
  `agentkit shell`; `AGENTS.md` and `README.md` say so. `AGENTS.md` also
  records that jef works on the host in a separate clone,
  `~/src/pixel-world`, never in this working tree.
- Checked in the new container: bash shell, read-only kit mounts, wiki
  read-only, outbox and `notify-jef`, venv imports, `node --test` 109/109.
  Details in `notes/2026-12-11-rerender-wave-checks.md`.

## 2026-12-08 — Re-rendered .devcontainer/ on agentkit kit 6e42965

Done by jef on `jef/agentkit-update`, closed in pair mode.

- `agentkit render` with kit 6e42965 changed only the four generated
  `.devcontainer/` files. The meaningful change is in `setup-python.sh`:
  it no longer writes to an existing `pyproject.toml` or `uv.lock` (it
  syncs from the lock and installs the notebook tools into the venv), and
  the Jupyter kernel is now `pixel-world` rather than the template's
  `rust-py-dev`. This fixes one of the four agent-kit issues recorded in
  `notes/2026-12-07-agentkit-migration-checks.md`.
- Checked after the rebuild: `agentkit audit` passes (jef), the venv
  imports all eight notebook tools, the only kernel registered is
  `pixel-world`, and `node --test` passes 109/109.

## 2026-12-07 — The devcontainer is rendered by agentkit

Brief: `brief-2026-12-06-migrate-hand-moved.md` (control's migration wave 2),
done with jef in tdd mode on `agent/migrate-agentkit`.

- Added `agentkit.toml` (project, pi + claude, unsupervised, extras
  `python-notebook` and `rust`) and replaced the hand-written
  `.devcontainer/` with `agentkit render`'s output on `agent-base`. The
  mounts, limits and containment are unchanged; the outbox path no longer
  depends on an unresolved `${localWorkspaceFolderBasename}`, which was the
  repo's only audit finding. `agentkit audit` now reports `managed`, 0
  findings.
- `.devcontainer/` is generated and never hand-edited (`AGENTS.md` says so).
  The one repo-specific image step, pi's startup-model pin, lives in
  `.devcontainer/Dockerfile.local`, which render appends.
- `git-askpass.sh` moved from the repo root into `.devcontainer/`.
- The login shell is zsh. postCreate builds a Python venv in `.venv/` (the
  `python-notebook` extra); it and the `pyproject.toml`/`uv.lock` it writes
  are git-ignored, since pixel-world has no Python of its own.
- Checked from inside the rebuilt container: every check in the brief passes
  (`notes/2026-12-07-agentkit-migration-checks.md`, which also lists four
  small agent-kit issues to send upstream).

## 2026-11-28 — The wiki is control's catalog: stop proposals, rename the roadmap

Two briefs from control, applied in pair mode with jef:
`brief-2026-11-28-stop-wiki-proposals.md` and
`brief-2026-11-28-rename-roadmap.md`.

- Retired wiki proposals. `AGENTS.md` no longer asks for them in any mode: the
  modes intro, the containment bullet and the whole Wiki section now describe
  `~/wiki/` as the orchestrator's catalog, and say lasting knowledge goes in
  `notes/` or the unsupervised summary's "For the catalog" section. "Never
  write to `~/wiki/`" survives in all three places. `notes/wiki-proposals/`
  keeps its three files until catalog migration step 3 absorbs them.
- Renamed `roadmap.md` to `ROADMAP.md` with `git mv`, updating the references in
  `AGENTS.md` and `README.md`. agentd's snapshot allowlist matches the
  top-level name exactly, so the lowercase file was never copied and control's
  catalog card could not see the next roadmap step.
- Tidied `AGENTS.md`'s System layout: dropped the `notes/wiki-proposals/` entry
  and the ingestion-procedure pointer (proposals are retired; the three files
  on disk stay until catalog migration step 3 absorbs them), and replaced the
  retired `color-squares.png` with the current module and spritesheet list.
  The Project summary now says the renderer covers all eight views.

## 2026-11-01 — Roadmap Step 3: authored tile sampling

- Adopted the flower generator output: 16 variants × 8 compass views, with
  cardinal 14×7 cells and diagonal 20×9 cells, plus manifest loading and
  validation in `www/tiles.mjs`.
- Corrected the diagonal geometry: 20×10 is the theoretical outline; the
  authored cell is 9 rows, and the transform is `(10(u+v), 4.5+5(u−v))`.
- Added the per-view dihedral UV orientation (`viewUvOrientation` /
  `orientedCellTransform`) so the camera's rotating UVs sample the pre-rotated
  cells unrotated. The rendered cell is pixel-identical to the authored cell.
- Bound both spritesheets and a scene-params uniform; the shader selects the
  current view's authored cell. Retired `color-squares.png`. `T` cycles the 16
  variants.
- Added `verifyTile()` / `verifyAllTiles()` plus RGB crop/bounds/hash helpers.
  All 16 tiles × 8 views verify: bbox 20×9 or 14×7, rendered == authored.
- 109 node tests pass; startup baseline `e1330b15` full / `a42a9c15` window.

## 2026-10-31 — Roadmap Step 2: the camera contract

- Added the eight-view `VIEWS` table with the exact Ch1 parameters, fixed the
  swapped `theta`/`phi` naming (now `elevation`/`azimuth`), and made
  `createOrthoScale` honour the `s_x`/`s_y` stretch terms.
- Derived the snap parity: cardinal `M·c` is integer on both axes; diagonal
  `M·c` is integer x / half-integer y. The half-pixel y offset selects the
  9-row `4,8,12,16,20,16,12,8,4` diamond that tiles cleanly; the 10-row
  `2,6,...,2` shape is the wrong tiling target.
- Added `snapCamera(view, target)` and `placeCamera(view, target)`, with node
  tests for parity, crop remainders, idempotence, same-cell targets, and
  per-view rasterisation.
- Enlarged the internal buffer to 180×150 with a centred 160×120 visible
  window, and made the present pass crop-aware via a window uniform. Added
  crop debug keys and `snapshot({ window: true })`.
- Wired `V` view cycling and a continuous world-space view target. Recorded
  per-view browser fingerprints; startup remains index 1 (azimuth 45) with
  full-buffer `b873fdbd` and window `c8f95a5d`.
- Verified with 65 `node --test` cases and a hard-reload browser pass over all
  eight views (diagonals 9 rows, cardinals 14×7).
