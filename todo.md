# TODO — migrate to agentkit (wave 2)

Session goal: carry out `notes/from-control/brief-2026-12-06-migrate-hand-moved.md`
for pixel-world. Work on `agent/migrate-agentkit`, reach `dev` by pull request.
Steps marked *jef, host* are jef's (`agentkit` commands, rebuild).

- [x] **Commit `agentkit.toml`, reviewed against the brief's decision 1**, so
  the render starts from a checked config.
  - Matches: `project`, `pi` + `claude`, `unsupervised`, extras
    `python-notebook` + `rust`, `vscode_extensions` live-server + GitHub
    Actions.
  - The commit message gives a reason for every item `import` listed as not
    mapped: `libssl-dev`, `cmake` (rust extra, or `apt`), the UV env vars
    (base image / `python-notebook`), `SHELL` (dropped, decision 6),
    the 17 Dockerfile lines (base image), `ddgr` (dropped), the Pi
    `defaultModel` pin (kept, see next item).
- [ ] **Commit the rendered `.devcontainer/` with the repo-side edits**, so
  the container is generated from `agentkit.toml`. *jef, host:*
  `agentkit render ~/projects/pixel-world --adopt-existing` first.
  - `git diff .devcontainer/` reviewed with jef. Every difference is on
    Outcome 2's expected list, or is explained in the notes.
  - The Pi `defaultModel` pin goes in `.devcontainer/Dockerfile.local`
    (unless the base image already sets it), with the reason given.
  - The root `git-askpass.sh` is deleted, and its references are updated:
    `AGENTS.md` (layout, the "never serve the root" line, Containment) and
    `README.md` (file table, the verification block).
  - `.pi-sessions/` is in `.gitignore`. `AGENTS.md`'s layout says
    `.devcontainer/` is generated from `agentkit.toml` and never hand-edited.
  - Pushed with `GIT_ASKPASS=/workspace/.devcontainer/git-askpass.sh`.
    PR into `dev`.
- [ ] **Record the in-container checks after the rebuild**, so the migration
  is verified from inside. *jef, host:* `agentkit audit` → `managed`, clean;
  `devcontainer build`, then rebuild.
  - Common checks: umask 0644/0755; `~/wiki` readable, not writable; skills
    and instruction links resolve; `GIT_SSH_COMMAND=/bin/false`, and an HTTPS
    push works; `~/outbox` writable; `notify-jef --help`; `spend.py` reads;
    Claude Code still signed in; `node --test` passes.
  - pixel-world: postCreate's `setup-python.sh` builds the Python
    environment, and the Rust toolchain builds.
  - The results go in a short note in `notes/`.
- [ ] **Close the chunk** (`close-chunk`): a `changelog.md` entry naming the
  brief, and `notes/from-control/` deleted in the same commit. Pushed and
  PR'd into `dev`.
