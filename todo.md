# TODO — license and assets, then the merged roadmap

Session goal: license the public repo cleanly, then rewrite `ROADMAP.md`.
Brief: `brief-2026-12-29-license-roadmap.md` (control). Three items, one
commit each, in two PRs into `dev`. Cleared at the end of the work chunk.

## PR 1: `agent/license-assets` (items 1 and 2 merge together)

- [x] **1. Replace the flower sheets with self-made tiles**, so that the repo
  publishes no third-party art.
  - `tools/make-tiles.mjs`: plain Node, no new dependencies, reads no image,
    PNG writer on built-in `zlib`. Lives outside `www/`, so it isn't served.
  - Each tile is a colour function on its own square; each cell texel maps
    back to it through the inverse of `orientedCellTransform`. The UV square
    is mirrored as seen from above, so the generator flips it once.
  - Output in `www/assets/basic/`, manifest version 1: `orientation` (a
    different mark on each edge), `grass`, `dirt`, `stone`, `water`. No opaque
    texel is pure black (`verifyTile()` treats black as empty).
  - Tests first: cell sizes, the 9-row diamond, each edge mark in the right
    place in all eight views, committed sheets match a fresh run.
  - Switch `demo.js`, tests, comments and README; delete
    `www/assets/flowers/`; rename `notes/flowers-output-format.md` to
    `notes/tile-sheet-format.md`. Shader and sampling code should not change;
    if they do, the changelog says why.
  - Record new baselines in `notes/snapshot-baselines.md`; fix the pointers to
    `todo.md` in README, `demo.js` and `projection.mjs`.
  - Done when `node --test` passes (109 before; explain any change) and
    `verifyAllTiles()` passes at all eight views. jef runs the browser check.

- [x] **2. Add the license and publishing rules**, so that others may reuse
  the code and it is clear what may be added.
  - `LICENSE`: standard MIT text, copyright Jef Wagner.
  - `ASSETS.md`: every image with its source and license, all MIT. The new
    tiles are generated here; jef made `even_q.gif` and `odd_q.gif`
    (confirmed 2026-12-29). Rule: nothing is added without a license that
    allows redistribution.
  - `README.md`: a short License section pointing to both files.
  - `AGENTS.md`: the repo is public, so everything committed is published.
  - Both: remove the tailnet hostname (use a placeholder) and shorten the
    credential details. Keep the rules; drop the key's limit and balance and
    the token paths.

## PR 2: `agent/roadmap-rewrite` (after PR 1 merges)

- [x] **3. Rewrite `ROADMAP.md` to the brief's structure**, so that it covers
  the POC, the MVP, loose ideas and open questions.
  - Shorten finished steps 1–3 to a summary, keeping snap parity, the 9-row
    diamond, the crop window and the UV orientation map. Carry useful detail
    from old steps 4–7 into the new steps.
  - The diagonal wall formula is something to derive in POC step 2, not a
    settled result.
  - Match the Project summary in `AGENTS.md` and the current state in
    `README.md`.
  - `git grep -i flower` then finds only history and format notes.

Then `close-chunk`: a changelog entry naming the brief, with test and browser
results and saying that `LICENSE` and `ASSETS.md` exist; clear this file;
delete `notes/from-control/` (untracked, and never committed).
