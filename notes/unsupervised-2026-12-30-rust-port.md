# Unsupervised run: Rust port, 2026-12-30

**Status: done.** The proof of concept is ported to Rust and wgpu, with a web demo. It
matches all 80 reference hashes on a software GPU. **It has not been run in a real browser:
the container has none.** That is the first thing to do.

## See it

On the host:

```sh
python3 -m http.server -d ~/share/pixel-world/web 8000
```

Open <http://localhost:8000>, walk and turn, and run `await verifyReferences()` in the
console. It should end with "40 of 40 hash, 40 of 40 windowHash".

If the page says that WebGPU is missing in a browser that has it, read the console. wgpu 31
asks for its limits by name, and a browser that doesn't know one of them refuses.

## What was done

- **The gate:** wgpu drew the floor scene exactly in all eight views at the first try, with
  `www/shader.wgsl` unchanged.
- **`crates/core`:** all the logic, without a GPU or a browser. It is compared with what the
  JavaScript modules return for cameras, buffers, turns, 3,033 frames of walking and 182
  good and bad files.
- **`crates/render`:** floors, walls, gables, slopes, sprites, turns and the present pass.
  The `picture` example writes a PNG of any world, view and point in a turn.
- **`crates/web` and `xtask`:** the web demo, built into `~/share/web`. The wasm file is
  743,229 bytes, or about 243 kB with gzip.
- **Docs:** `notes/rust-port.md` is the one to read. `notes/rust-ci.yml` is a draft workflow
  that has not been run.

## Checks

| Check | Result |
|---|---|
| `node --test tests/*.test.mjs` | 286 passed, 0 failed: the 283 base tests and 3 new ones |
| `cargo test --workspace` | 53 passed, 0 failed, none ignored |
| reference scenes, on lavapipe | 40 of 40 `hash`, 40 of 40 `windowHash` |
| parity tests | 13 of 13, within the goal's tolerances |
| turns | 64 frames, 213 pixels differ in all, at most 38 of 27,000 in one (0.14%) |
| clippy, for the workspace and for `crates/web` on wasm | clean |
| `cargo fmt --check` | clean |
| `cargo run -p xtask -- web` | builds from a clean clone into `~/share/web` |
| `node --check` on the page's scripts | accepted |
| `crates/core` | no wgpu and no web crate among its dependencies |
| `www/` and `references/` | unchanged, and only new files in `tests/` and `tools/` |

The new Node tests: the parity data is up to date, the first and last frames of the
predicted turns are the still views, and the picture of the turns is up to date.

Beyond the goal, `tools/check-web.mjs` starts the built page in a pretend browser whose GPU
draws nothing. It shows that the page starts, finds its files, and handles keys, resizing
and failures. It can't show that the picture is right.

## What was learned

- **The alley scene is right.** It had only been predicted, and the GPU agrees in all eight
  views.
- **No mistakes were found in the JavaScript.**
- **`windowHash` is of a window on whole pixels.** In the diagonal views of the three worlds
  without a hero, the demo's own window starts half a pixel off, in both versions. The first
  comparison failed in those 12 views for that reason. The tests now check the recorded
  window against the hash, and the demo's own window against the buffer, pixel by pixel.
- **The turns' largest differences** are two wall edges that pass within 0.001 pixels of a
  column of pixel centres. A GPU's rounding can put such a column on either side.
- **A trap in `wasm-bindgen-cli-support`:** unlike the command-line tool, it leaves out the
  path to the wasm file unless told otherwise. The page would have loaded nothing.

## Current state

- The branch is pushed, with a draft pull request, #26, into `dev`.
- This run took two sittings. The first stopped before step 1 because `~/share` was missing.
  The second took about half an hour of the three, and the branch has 9 of its 14 commits.
- The worktree `worktree/agent-2026-12-30-rust-port` is still there, because the session was
  working inside it. To remove it, in the container at `/workspace`:
  `git worktree remove worktree/agent-2026-12-30-rust-port`
- `/workspace` on `dev` still has jef's uncommitted copies of `agentkit.toml` and
  `.devcontainer/devcontainer.json`. The same change is on this branch, so restore them
  before pulling the merge.
- Spend isn't tracked for this run, as the goal says.

## Next steps

1. Run the web demo in a browser, as above.
2. Review and merge #26.
3. Move `notes/rust-ci.yml` to `.github/workflows/`.
4. Decide what is next: the desktop build (part 3 of the MVP) or the engine. Also when the
   public site changes to Rust.

## For the catalog

- pixel-world has a Rust and wgpu port of its proof of concept: `core`, `render`, `web` and
  `xtask`. It matches the JavaScript version's 80 reference hashes exactly on lavapipe.
- **Headless pixel tests work without a GPU.** wgpu 31 on lavapipe, with
  `mesa-vulkan-drivers` and `libvulkan1`, gives exact results for texel-aligned drawing.
  Between aligned views, expect a few pixels in ten thousand to differ from a prediction.
- The same WGSL file serves the browser and wgpu without changes, including overrides and
  bindings that are used twice.
- For any Rust web build without wasm-pack: `wasm-bindgen-cli-support` as a library in an
  `xtask` works. Call `omit_default_module_path(false)`.
- `~/wiki/projects/pixel-world/` describes the older Rust plans, not this port.
  `notes/rust-port.md` in the repo does.
