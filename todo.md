# TODO — POC step 7: reference scenes and release

Session goal: finish the POC with pictures that the Rust port can be checked
against, a demo page fit for visitors, and a release (`ROADMAP.md`, POC step 7).
Four items, one commit each, in one PR into `dev` from `agent/release`. A second PR
from `dev` to `main` is the release. Cleared at the end of the work chunk.

Decided with jef while planning:
- **The window stays 160 × 120 art pixels.**
- **The demo's address** is `https://jefwagner.github.io/pixel-world/`, on this
  repo's own GitHub Pages.
- **jef writes the write-up,** as a post on their blog. This repo only gathers the
  material.
- **The scrolling stays as it is** for the public demo. The MVP's camera takes it up.
- **The backlog keeps every entry.**

## Items

- [x] **1. Save the reference scenes as pictures**, so that the Rust port has
  something to match.
  - Five scenes in all eight views: the four worlds, and the village with the hero
    in an alley between two houses. The village includes the slate roof.
  - `tools/make-references.mjs` writes one PNG per scene, and a JSON file with each
    scene's world, camera, objects and hashes. A test checks that the committed
    files match a fresh build. Each PNG gets a row in `ASSETS.md`.
  - `notes/reference-scenes.md` explains the format and the hash well enough to use
    them without reading the JavaScript.

- [ ] **2. Make the demo page fit for visitors.**
  - It opens on the village. A short line under the picture explains the keys:
    arrows to walk, `Q` and `E` to turn.
  - The picture uses the largest whole-number scale that fits the browser window.
  - Without WebGPU, or if loading fails, the page says so in plain words. The debug
    keys stay, but only the README mentions them.

- [ ] **3. Get ready to publish on GitHub Pages.**
  - The text of a workflow that publishes only `www/`, whenever `main` changes. The
    agent's token can't add workflows, so jef adds the file and sets Pages to
    "GitHub Actions".
  - `README.md` links to the demo and explains how it's published.

- [ ] **4. Gather the material for the write-up.**
  - `notes/write-up-material.md`: the ideas in order, the numbers behind them, the
    choices made and why, and where the old wiki pages are wrong. Facts and
    references, not prose.
  - Still pictures of the village in all eight views, ready for a post.
  - `ROADMAP.md` marks the POC as built.

Not in this session: touch controls, smoother scrolling, more roof shapes, and the
Rust port.
