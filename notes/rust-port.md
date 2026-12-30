# The Rust port

The proof of concept in `www/`, in Rust and wgpu. It reads the same worlds, sheets and
shader, and draws the same pixels. It is a web demo for now. The public site is still
the JavaScript version.

## Layout

| Crate | What it holds |
|---|---|
| `crates/core` | Everything that needs neither a GPU nor a browser. `demo.rs` holds the demo's state: a key goes down, time passes, what to draw now. |
| `crates/render` | The wgpu renderer. It draws into a small buffer, and presents that into any texture it is given. |
| `crates/web` | The browser's side: canvas, files, keys, frame loop, messages. Empty on anything but wasm. |
| `xtask` | `cargo run -p xtask -- web` builds the web demo. |

The modules in `core` have the names of the JavaScript ones: `projection`, `tiles`,
`floor`, `walls`, `roofs`, `scene`, `world`, `sprites`, `walking`, `turning`, `page`,
and `pixels` for `snapshotPixels`. New ones are `compass` (the eight views), `manifest`,
`bundle` (loads the files), `demo` and `references`.

## Build, test and view

```sh
cargo test --workspace
cargo clippy --workspace --all-targets -- -D warnings
cargo clippy -p pixelworld-web --target wasm32-unknown-unknown -- -D warnings
cargo fmt --check
cargo run -p xtask -- web          # into ~/share/web, or into a folder you name
node tools/check-web.mjs ~/share/web
```

The tests need a Vulkan driver. In the container that is lavapipe, which draws on the
CPU. Without one they fail; they are never skipped.

To view the web demo on the host, serve the folder and open <http://localhost:8000>:

```sh
python3 -m http.server -d ~/share/pixel-world/web 8000
```

`await verifyReferences()` in its console draws the five reference scenes in eight views
on the real GPU, and compares the 80 hashes.

To look at one picture without a browser:

```sh
cargo run -p pixelworld-render --example picture -- village NE out.png --scale 4
cargo run -p pixelworld-render --example picture -- village E out.png --turn next 0.45
```

## How it is checked

- **Reference scenes:** 40 of 40 `hash` and 40 of 40 `windowHash` match exactly on
  lavapipe (LLVM 20.1.2, Mesa 25.2.8). The camera is worked out by `core`, not read from
  the file. This includes the alley, which had never been compared with a GPU.
- **The present pass:** at scale 4, every 4 × 4 block is one colour.
- **The logic:** `tools/make-parity.mjs` runs the JavaScript modules and writes what they
  return to `crates/core/tests/data/`: cameras, surfaces, buffers, turns, 3,033 frames of
  walking, and 182 good and bad files with their exact messages. Run it again if the
  JavaScript changes; `tests/parity.test.mjs` fails until you do.
- **Turns:** see below.
- **The web build:** `tools/check-web.mjs` starts it in a pretend browser whose GPU draws
  nothing. That shows that it starts, finds its files, and handles keys and failures. It
  can't show that the picture is right.

## Turns

Between the views nothing lines up with the pixel grid, so there are no reference
pictures. `tools/turns.mjs` predicts all 16 turns in the village on the CPU, at four
moments each, with a copy of the depth renderer in `tests/scene.test.mjs`.
`node tools/make-turns.mjs` writes them to `crates/render/tests/data/turns.png`.

Pixels of 27,000 that differ on lavapipe:

| Turn | 0.1 | 0.45 | 0.55 | 0.9 |
|---|---|---|---|---|
| N to NE | 2 | 2 | 3 | 0 |
| N to NW | 2 | 0 | 1 | 2 |
| NE to E | 0 | 1 | 0 | 0 |
| NE to N | 0 | 4 | 2 | 2 |
| E to SE | 2 | 38 | 3 | 26 |
| E to NE | 0 | 0 | 1 | 0 |
| SE to S | 0 | 1 | 3 | 2 |
| SE to E | 26 | 3 | 37 | 2 |
| S to SW | 1 | 0 | 2 | 2 |
| S to SE | 2 | 9 | 1 | 0 |
| SW to W | 0 | 4 | 1 | 1 |
| SW to S | 2 | 2 | 0 | 0 |
| W to NW | 0 | 2 | 1 | 2 |
| W to SW | 1 | 1 | 4 | 0 |
| NW to N | 2 | 1 | 0 | 2 |
| NW to W | 2 | 1 | 2 | 0 |

That is 213 pixels in 64 frames, and at most 38 in one, or 0.14%. The limit in the test
is 1%. The larger numbers between E and SE are vertical wall edges that pass almost
exactly through a column of pixel centres: at x = 23.50004 and at x = 112.50068. A GPU
rounds corners to a fine grid before it fills them, so it can put such a column on the
other side. The first and last frame of every turn equal the still views exactly.

## What differs from the JavaScript, and why

- **The small buffer is always RGBA.** The JavaScript uses the canvas's format, which is
  often BGRA. The present pass converts, so the picture is the same.
- **Instance buffers grow** when a world needs more room. The JavaScript sizes them for
  the largest world at the start.
- **One type for the eight views,** `Compass`, instead of angles and indexes.
- **Not ported:** `composeScene()` and its helpers, because the references replace it, and
  with it `verifyScene()` and `verifyAllScenes()`. `verifyReferences()` takes their place.
  `snapshot()` isn't there either.
- **The console says less.** `V`, `T`, `B` and `G` print one line with the whole state.

`www/shader.wgsl` is used unchanged: wgpu's shader compiler takes it as it is.

One thing to know about `windowHash`: it is of a window that starts on a whole pixel. In
the diagonal views of worlds without a hero, the demo's own window starts between two
pixels, in both versions. It is sharp when enlarged, but at scale 1 it isn't the recorded
window. The tests check the two separately.

## Dependencies

Besides the expected ones (wgpu, serde, serde_json, bytemuck, png, wasm-bindgen, web-sys,
js-sys):

- **`wasm-bindgen-futures`** waits for the browser's promises. wgpu needs it anyway.
- **`wasm-bindgen-cli-support`**, only in `xtask`, writes the script that loads the wasm
  file, so no separate tool has to be installed. Its version must equal that of
  `wasm-bindgen` in `Cargo.lock`; change both together.

## In a browser

jef ran it in Chrome and Firefox on 2026-12-30: `verifyReferences()` gave 40 of 40 `hash`
and 40 of 40 `windowHash`. Safari has not been tried.

**Some browsers may refuse the device.** wgpu 31 always asks for a full list of limits by
name, including newer ones such as `maxStorageBuffersInVertexStage`. By the WebGPU
standard, a browser that doesn't know a name must refuse. The page would then say that
WebGPU is missing, and the console would give the reason.

## What a desktop build will need

- A new crate with a window and an event loop. winit is the usual choice.
- A surface for the window, in a format that isn't sRGB, given to `Renderer::new()`. Then
  `Renderer::draw()` and `Renderer::present()` for each frame, as in `crates/web`.
- The window's keys turned into `demo::Key`, with repeats marked, and a call to
  `release_all()` when it loses focus.
- `page::fit_picture()` for the size, with black around the picture: a window, unlike a
  canvas, isn't always a whole multiple of 160 × 120. `present()` fills its target, so it
  needs a viewport.
- `Bundle::from_folder()` for the files, which already works.
- System packages for windows in the container, or a build outside it.
