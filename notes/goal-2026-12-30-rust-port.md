# Goal: port pixel-world's proof of concept to Rust and wgpu

## Approval

Approved by jef, 2026-12-30, in a control session
(`dispatch/pixel-world/goal-2026-12-30-rust-port.md`). Approval covers
this exact text; a changed goal needs approving again, in a new commit.

**Base branch:** `dev`, at or after the merge of the container change (see
"Before the run"). Work on `agent/2026-12-30-rust-port` in
`worktree/agent-2026-12-30-rust-port`, as the `unsupervised-run` skill
says, and add `/worktree/` to `.gitignore` in the first commit. This
replaces the older worktree path and the spend cap in `AGENTS.md`'s
Unsupervised section. Push only that branch. Never merge, and never push
to `dev` or `main`.

Stop at once and report `blocked` if any of these fails on the base:

- `node --test tests/*.test.mjs` passes all 283 tests;
- `ls /usr/share/vulkan/icd.d/` lists a lavapipe driver (`lvp_icd*.json`);
- `rustup target list --installed` includes `wasm32-unknown-unknown`;
- `~/share` is writable, and `gh` is available.

**Agent: Claude Code (jef's plan). No spend tracking:** `spend.py` doesn't
measure it. Omit `--spend` from `notify-jef`. The limits are:

- **At most 14 commits** on the branch.
- **Wall clock: 3 hours** from the first commit. When the time is up,
  finish the commit in hand and close.
- **Stall rule:** two failed attempts at one sub-problem means record it in
  the summary and `backlog.md` and move on. If it blocks everything left,
  stop. Step 1 has its own rule.
- If a usage-limit message appears, stop new work, commit, and close.

The steps are in order of value. Steps 1 to 3 without the web demo are a
good stopping point. Don't start step 4 with step 3 unfinished.

## Context

Read first: `AGENTS.md`, `ROADMAP.md`, `notes/reference-scenes.md`,
`notes/world-format.md`, `notes/tile-sheet-format.md`,
`notes/camera-follow.md`, `www/shader.wgsl`, `www/demo.js`, and each
`www/*.mjs` module before porting it.

The proof of concept is vanilla JavaScript and WebGPU, in `www/`. It draws
pixel-art worlds in real 3D, and every screen pixel shows exactly one art
pixel in all eight still views. This run rebuilds it in Rust with wgpu, as
the base that the engine will grow from. The JavaScript version stays, and
is the answer key: `references/` holds pictures and hashes of five scenes.

The container has no GPU and no display. wgpu runs here on lavapipe, a
Vulkan driver that renders on the CPU.

**Look up wgpu, naga and wasm-bindgen in the docs of the versions you
use** (docs.rs, the changelogs, the source in `~/.cargo/registry`). Their
APIs change with each major release, so don't write them from memory.

## Decisions (agreed with jef; don't reopen)

1. **The Rust code lives in this repo,** beside the JavaScript version.
2. **This run makes a web demo only.** A desktop build comes later, on its
   own. So keep everything except the browser glue free of web types, but
   don't build a window.
3. **The gate is part of this run.** If step 1 fails, the run ends there.
4. **The same files are the input:** the worlds, tileset and shader in
   `www/`, read as they are. No new world format.
5. **The answer key doesn't change.** Never edit or regenerate anything in
   `references/`, `www/` or the existing files in `tests/` and `tools/`. If
   you think the JavaScript is wrong, report it.
6. **The public site stays on JavaScript.** Nothing new goes into `www/`,
   which is published whole.

## Layout

A Cargo workspace at the repo root, edition 2024, `publish = false`, MIT,
with `Cargo.lock` committed:

| Crate | What it holds |
|---|---|
| `crates/core` | all the logic that needs no GPU and no browser: parsing, camera, cells, instances, sprites, walking, turning, page scale, hash, and the demo's state |
| `crates/render` | the wgpu renderer: draws into a texture it is given, headless or not |
| `crates/web` | the browser glue only: canvas, fetch, keys, frame loop, messages |
| `xtask` | `cargo run -p xtask -- web` builds the web demo |

Keep dependencies few and permissively licensed: wgpu, serde, serde_json,
bytemuck, png, wasm-bindgen, web-sys and js-sys are expected. Say why for
any other.

`core` holds the demo's state (world, floor layout, heading, hero, held
keys, snapping) with functions such as "key pressed", "let time pass" and
"what to draw". The later desktop build should need only a new window and
event loop.

## Step 1: the gate

Before porting anything else, render the `floor` reference scene headless,
in all eight views, and match all eight full-buffer hashes.

- Use the camera centers in `references.json`, so snapping isn't needed
  yet. Write only what the floor needs.
- Use `www/shader.wgsl` itself. If naga rejects something in it, keep a
  copy in `crates/render` with the smallest possible change, and record
  the change and the reason.
- Draw into an RGBA8 texture that isn't sRGB, with the JavaScript
  version's depth, culling, sampler and blend settings.
- Log the adapter's name and driver. A missing adapter makes the test
  fail; it must never be skipped.

**If a hash doesn't match,** compare with the picture and find out whether
the port or the driver is the cause. Spend at most 45 minutes on this. If
it still doesn't match, stop: commit the work and a note with the number
of differing pixels in each view, where they are, and the likely cause,
then report `blocked`. **Don't continue on an approximate comparison.**

## Step 2: the core

Port the modules, with tests beside each one:

- **Keep the JavaScript's precision.** A `Float32Array` becomes `f32`,
  rounded at the same point; an ordinary number is `f64`. The snapped
  camera center, for example, passes through `f32`. Watch `Math.round`,
  which rounds halves up: Rust's `round` rounds them away from zero.
- **Parsing** checks what `validateManifest()` and `parseWorld()` check,
  and errors name the file and the place in it. Port the JavaScript tests'
  invalid cases.
- **Parity data:** a new script, `tools/make-parity.mjs`, imports the
  JavaScript modules and writes JSON for the Rust tests. It must be
  deterministic, and its output committed under `crates/core/tests/data/`
  (at most 2 MB in all). Cover at least:
  - for all eight views and several targets, snapped and unsnapped: the
    placed camera, matrix and crop window;
  - for every world: the surfaces and every instance and cell buffer, for
    all eight views;
  - all 16 turns at several points, and `advanceTurn` with single, double
    and reversed presses, at more than one frame rate;
  - walks in the village: seeded random headings for at least 2,000 frames,
    with sliding along walls and round trees, and the gate.
- **Tolerance:** 1e-9 for `f64` values and 1e-6 for `f32` ones, absolute or
  relative, whichever is larger. Integers, names and choices match exactly.
- `composeScene()` needn't be ported: the references replace it.

## Step 3: the renderer

- **Everything the JavaScript draws:** floors, walls, gables, slopes,
  sprites, turns with their dithering, and the present pass.
- **All five reference scenes,** in all eight views, match their 40 `hash`
  values, with the camera worked out by `core` and not read from the file.
- **The present pass** is rendered too. At scale 1 it matches the 40
  `windowHash` values. At scale 4, each 4 × 4 block is one color and equals
  the scale-1 pixel.
- **The alley scene** has never been compared on a GPU, only predicted. If
  it alone fails, find out which side is wrong, using the CPU depth
  renderer in `tests/scene.test.mjs`, and report it. That counts as a
  finding, not a failed run. Don't change the reference.
- **Turns** have no reference pictures. `tests/scene.test.mjs` has a CPU
  renderer for them (`shadeScene()` and `villageTurns()`). Copy what is
  needed into a new tool, check that its first and last frames equal
  `composeScene()`, and compare all 16 turns in the village at 0.1, 0.45,
  0.55 and 0.9 of the way.
  - Record the differing pixels for each frame. They need not be zero,
    because samples between views can round differently.
  - More than 1% of a frame (270 pixels) points to a bug: find the cause
    and explain it.
- **A picture tool:** a headless command that writes a PNG of any world,
  view and point in a turn, for looking at while debugging and later.

## Step 4: the web demo

- **The same demo as `www/index.html`:** the same page, text, starting
  world and view, picture scaling, messages when WebGPU is missing or
  loading fails, and keys (arrows, `Q`, `E`, `V`, `B`, `T`, `G`). Behavior
  follows `demo.js`: a held turn key is one press, lost focus releases the
  keys, and a frame moves time by at most 0.1 s.
- **WebGPU only,** with no WebGL fallback.
- **`cargo run -p xtask -- web`** builds in release mode and writes a
  self-contained folder to `~/share/web`: page, script, wasm, and copies of
  the worlds, tileset and sheets. All paths are relative. Use
  `wasm-bindgen-cli-support`, pinned to the `wasm-bindgen` version in
  `Cargo.lock`, so that no separate tool has to be installed.
- Build output is never committed. Report the size of the wasm file.
- **A check for the browser:** a function on `window`, `verifyReferences()`,
  draws all five scenes in all eight views on the real GPU, compares the 80
  hashes, and prints a table. Copy `references.json` into the build for it.
- You can't open the page here. Check what you can: it builds, the files it
  asks for exist, and `node --check` accepts the script. Say plainly in the
  summary that it has not been run in a browser.

## Step 5: the docs

- **`notes/rust-port.md`:** the layout, how to build, test and view it, what
  differs from the JavaScript and why, the turn results, and what the
  desktop build will need.
- **`AGENTS.md`:** Project summary, layout, and the Rust build and test
  commands. **`README.md`:** the current state and how to view the web demo.
- **`ROADMAP.md`:** mark MVP parts 1 and 2 with their results, and list the
  desktop build as its own part before the engine.
- **`changelog.md`** (the entry names this goal), **`backlog.md`**.
- CI doesn't run the Rust tests yet, because the agents' token can't change
  workflows. Draft one in `notes/rust-ci.yml`, with lavapipe installed, for
  jef to move into place.

## Definition of done

| Check | Expect |
|---|---|
| `node --test tests/*.test.mjs` | the 283 base tests pass; any new ones are listed |
| `cargo test --workspace` | 0 failed, none ignored, on lavapipe |
| reference scenes | 40 of 40 `hash` and 40 of 40 `windowHash`, exactly (the alley as described in step 3) |
| parity tests | pass within the tolerances |
| turns | 64 frames compared, every count recorded, any over 1% explained |
| the three crates and `xtask` | `cargo clippy --workspace --all-targets -- -D warnings` is clean, and again for `crates/web` with `--target wasm32-unknown-unknown` |
| `cargo fmt --check` | clean |
| `cargo run -p xtask -- web` | builds from a clean checkout into `~/share/web` |
| `crates/core` | depends on neither wgpu nor any web crate |
| the answer key | `git diff <base> -- www references` is empty, and no existing file in `tests/` or `tools/` changed |
| the docs | step 5 done |

The run is `done` if every check passes. Otherwise send `blocked`, and say
in the subject what's left. A failed gate is `blocked`, with "gate failed"
in the subject.

Also required: the end of the run follows `unsupervised-run`, with the
summary in `notes/unsupervised-2026-12-30-rust-port.md` and its "For the
catalog" section. Open a **draft** pull request into `dev` with `gh`, and
never merge it. Delete the worktree at the close, or say in the summary why
it's still there.

## Constraints

- **Don't touch `.devcontainer/`, `agentkit.toml`, `.github/`, or the
  `abandoned` branch.** Don't install system packages. If one is missing,
  report `blocked`.
- **Out of scope:** a desktop window, a new world format, raised ground,
  stairs, a looser camera, lighting, new art, editors, publishing the web
  build, and faster rendering for its own sake.
- **The repo is public.** No secrets, private hostnames or new images
  without a row in `ASSETS.md`.
- Don't loosen a check or a tolerance to make it pass.
- Comments explain intent, as in the JavaScript. Stage paths explicitly; no
  `git commit -am`.

## Before the run (jef, on the host)

The container needs a software Vulkan driver, the wasm target and a shared
folder. In your clone, on a new branch from `dev`:

1. In `agentkit.toml`, set
   `extras = ["python-notebook", "rust", "gh", "share"]` and add
   `apt = ["mesa-vulkan-drivers", "libvulkan1"]`.
2. Append to `.devcontainer/Dockerfile.local`:

   ```dockerfile
   # The web build's target (control goal 2026-12-30, rust-port)
   RUN runuser -u vscode -- rustup target add wasm32-unknown-unknown
   ```

3. Get it into `dev` with a pull request, together with the re-render
   (`agentkit render`), as in your earlier re-renders. Then rebuild with
   `agentkit up --rebuild`.

## Hand-off (jef, on the host)

```sh
cp ~/tools/control/dispatch/pixel-world/goal-2026-12-30-rust-port.md \
   ~/projects/pixel-world/goal.md
agentkit up ~/projects/pixel-world
tmux new-window -n pixel-world -c ~/projects/pixel-world \
  "agentkit shell ~/projects/pixel-world -- claude"
```

Then run `/unsupervised-run`. Afterwards, look at the web demo:

```sh
python3 -m http.server -d ~/share/pixel-world/web 8000
```

Open `http://localhost:8000`, walk and turn, and run
`await verifyReferences()` in the console. Then read `notes/rust-port.md`,
review the pull request and merge it into `dev`.
