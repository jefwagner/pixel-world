# agentkit migration: in-container checks (2026-12-07)

For control's `brief-2026-12-06-migrate-hand-moved.md`, Outcome 4. Run in
the container rebuilt from `e0d151f` (rendered from `agentkit.toml`,
`FROM agent-base:2026-12-05`), after jef's `agentkit audit` reported
`managed`, 0 findings.

## Results

| Check | Result |
|---|---|
| umask | `022`: a new file is `644`, a new directory `755` |
| `~/wiki` | `index.md` reads; writing fails (`Read-only file system`) |
| Skills, instructions | 7 worker skills listed; `~/.claude/CLAUDE.md` and `~/.pi/agent/AGENTS.md` resolve to `AGENTS.global.md`; instructions and `spend.py` read-only |
| git | `GIT_SSH_COMMAND=/bin/false`, no `ssh` binary; `GIT_ASKPASS` is `.devcontainer/git-askpass.sh`; push over HTTPS authenticates without a prompt |
| outbox | `~/outbox` writable (checked with `test -w`; no message dropped); `notify-jef --help` runs; `spend.py` readable |
| Claude Code | still signed in (login volume `pixel-world-claude-config` kept), 2.1.337 |
| Tests | `node --test` (the command in `README.md`): 109/109 pass |
| Python | postCreate's `setup-python.sh` built `/workspace/.venv`: Python 3.12.3; numpy, scipy, matplotlib and marimo import |
| Rust | rustc 1.100.1; a scratch `cargo new` + `cargo build` runs (the repo has no crate yet) |
| Pi model pin | `~/.pi/agent/settings.json` has the pin from `.devcontainer/Dockerfile.local` |

## The render's differences beyond the brief's expected list

- **`remoteEnv` lost `RUSTUP_HOME`, `CARGO_HOME`, `~/.cargo/bin` on `PATH`,
  `UV_LINK_MODE` and `UV_COMPILE_BYTECODE`.** All five are now set as image
  `ENV` by `agent-base` (agent-kit `image/Dockerfile`). Confirmed in the
  container: all five are present.
- **`postCreateCommand` runs `.devcontainer/setup-python.sh`** (the
  `python-notebook` extra). It writes `pyproject.toml`, `uv.lock` and
  `.venv/` at the repo root on every rebuild.
  - `.venv/` and Python caches are ignored (render commit).
  - `pyproject.toml` and `uv.lock` are ignored too (jef, 2026-12-07):
    pixel-world has no Python code, and a 500 KB lockfile for an
    environment nothing uses would churn on every upgrade. Remove those
    `.gitignore` lines if pixel-world gets Python of its own.
- **The Pi `defaultModel` pin** moved to `.devcontainer/Dockerfile.local`,
  which `render` appends verbatim; `agent-base` pins no model.

## For agent-kit (not blockers)

- **Decision 6 is only half done.** `$SHELL` is `/usr/bin/zsh`, but the
  `vscode` user's login shell in `/etc/passwd` is still `/bin/bash`, and
  the rendered VS Code `terminal.integrated.defaultProfile.linux` is `bash`.
  Nothing in pixel-world depends on either.
- ~~**`setup-python.sh` has template leftovers.**~~ Fixed in kit 6e42965
  (2026-12-08): the kernel is `pixel-world`. Its `--name` for `uv init`
  only applies on a fresh checkout; an existing `pyproject.toml` keeps
  `name = "workspace"` until it is deleted and the script re-run.
- **`render`'s output names only `devcontainer.json`, `Dockerfile` and
  `git-askpass.sh`**, though it also writes `setup-python.sh`.
- **`libssl-dev`, `cmake` and `ddgr`** are in `agent-base` for every
  repo, so a repo that doesn't need them can't drop them. That's fine
  as a design choice; recorded because pixel-world's own toml review asked.
