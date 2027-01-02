# TODO — Zelda's pixel art

Session-scoped: 1–4 items, one commit each (see `AGENTS.md` → Modes of work).
Cleared at the end of a work chunk; the next planning session rewrites it.

**Last completed:** 2026-12-30 — POC step 7, reference scenes and
release preparation. The release itself, `dev` to `main`, is still to come. See `changelog.md`.

**Goal:** replace the placeholder sprites with art by Zelda Wagner, in the JavaScript
and Rust versions. Branch `agent/zelda-art`, then a PR to `dev`, before the release.

- [x] **1. Show Zelda's hero, tree and bush** in place of the drawn placeholders.
  - The seven source PNGs go in `art/`, outside `www/`. `make-tiles.mjs` crops them into
    the sprite sheet. Don't commit `zelda_art.tgz`.
  - Cells are 64 × 64. Hero columns 1–4 are idle, 5–8 walk. Rows 1–4 are frames of
    S, E, N, W; rows 5–8 are frames of SE, NE, NW, SW.
  - The first SW walk frame moves up 1 px, to match SE. The hero is then 14 × 24. A test
    shows that it still fits under the 24 px gate.
  - Sprites may use pure black, and keep the art's exact colours. Tiles, walls and roofs
    still may not.
  - Walking plays all four frames. Everything else shows its first idle frame.
  - Tests of the placeholder's arms become tests that every direction and frame comes
    from the right source cell.
  - `ASSETS.md` credits Zelda Wagner, CC BY 4.0, for the sources, the sprite sheet and
    the pictures that show them. The README's license section says so too, and the demo
    page has a credit line.
- [ ] **2. Put the four NPCs in the village,** as `npc1` to `npc4`, in place of the four
  extra heroes and at the same positions. Zelda may name them later.
  - Each source is one row: S, SE, E, NE, N, NW, W, SW. Cropped, they fit 12 × 21.
- [ ] **3. Let a sprite have idle frames:** manifest version 6, with an optional `idle`.
  - The hero has 4 frames for each direction, the tree and the bush 2.
  - JavaScript and Rust both read and check it, with the same error messages.
  - The picture doesn't change yet: every hash stays the same.
- [ ] **4. Play the idle frames** from one clock in the demo's state, in both versions.
  - 0.25 s a frame for the hero and 0.5 s for plants, which sway together. jef tunes
    this by eye.
  - Time 0 shows the first frame. The reference checks hold the clock there, so their
    hashes stay the same as in item 3.

**For every item**

- Regenerate the tiles, references, pictures, parity data and turns when their inputs
  change, and update the notes and hash baselines in the same commit.
- Only the two village scenes may change, in items 1 and 2. The hashes of `floor`, `block`
  and `building` must not.
- The Node and cargo tests, clippy, `cargo fmt --check` and the web check all pass.
- jef looks at it in a browser after items 1, 2 and 4, and at the end runs
  `verifyAllScenes()` and, in the Rust demo, `verifyReferences()`.
