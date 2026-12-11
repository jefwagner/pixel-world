# Changelog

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
