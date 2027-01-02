# backlog

Raw ideas and mid-session discoveries. Never directly worked — triaged
(promoted to `todo.md`, merged, or deleted) during planning sessions.
See `AGENTS.md` for the two-file planning model.

- Refresh README's "Verifying containment" block for the rendered
  devcontainer: it still runs a hand-maintained `docker run` (the
  `vsc-pixel-world` image grep, mounts listed by hand). Point it at
  `agentkit audit` and the in-container checks in
  `notes/2026-12-07-agentkit-migration-checks.md` instead.
  Its commands now use `$PAT_FILE` and have not been run in that form.
- Document the nginx `.mjs` MIME requirement in the README — it lives in the
  host config, so a fresh clone does not have it.
- Remember the tailnet URL can 403 after a `www/` inode change because the
  tailscale-router container has a stale mount; restart it before assuming a
  code fault.
- Clarify `kb/Pixel-Perfect-Rendering.md` / `Pixel-Math.md`: the 20×10 diagonal
  is the theoretical outline; the authored/rasterised cell is 20×9. Revisit
  once the authoring format is stable.
- Decide how lighting works. Walls look the same whichever way they face for
  now; shading them by direction needs either more cells per wall or lighting
  in the shader. The options are in `notes/open-questions.md` (Lighting).
- Measure whether walls show slivers at the seams when snapping is off (`G`),
  left over from POC step 2. `tiled_blocks_odd.gif` (clean) and
  `tiled_blocks_even.gif` (slivers) in `~/wiki/kb/assets/` show what to look for.
- Draw the rest of the world format (`notes/world-format.md`): raised ground,
  sunken buildings, and heights between multiples of 12. This needs two rules:
  which end of a wall cell is cut off (probably the bottom, so the top edge looks
  finished), and which surface wins when two meet at the same depth.
- Look again at how the camera and the character should move together. Since POC
  step 5 the hero stays still on screen, but the scene visibly jumps, because it
  scrolls by whole art pixels (4 screen pixels). Following the exact position
  scrolls more smoothly, but shakes the hero (`notes/camera-follow.md`). Compare
  both in the browser. Other options: draw the hero at screen resolution, off the
  art pixel grid; let the camera ease or lag behind; or pick a walking speed that
  scrolls evenly from frame to frame.
- Draw more roof shapes. Roofs that meet in an L or slope on all four sides need
  triangular roof pieces. Overhanging eaves need a rule for surfaces that stick
  out over a tile's edge. Of the other pitches tried, rises of 4 and 8 px per tile
  also repeat exactly, but take three tiles to line up with whole wall levels.
- When publishing for other platforms, set up CI for the Rust version: move
  `notes/rust-ci.yml` to `.github/workflows/`, so that pull requests run its tests. jef
  decided to wait until then. Agents' tokens can't change workflows, and the draft has not
  been run yet.
- Decide when the public site changes from JavaScript to Rust, and what then happens to
  the JavaScript, which the Rust tests are compared with.
- Skip empty draws in both renderers. Scenes without walls, gables, roofs or sprites
  draw 0 instances, and Chrome warns about it. Harmless: the picture is right.
- Ask Zelda whether she wants to name the four NPCs. They are `npc1` to `npc4` in
  `tools/spriteArt.mjs` and `www/worlds/village.json`.
