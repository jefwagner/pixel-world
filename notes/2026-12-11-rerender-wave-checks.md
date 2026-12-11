# Re-render wave checks (2026-12-11)

control's `brief-2026-12-11-rerender-wave.md`, pixel-world's turn. Render from
kit `e6c0317`; commit `3065251` on `agent/rerender-wave` (PR into `dev`).

## Diff review (Outcome 1)

`git diff .devcontainer/` showed only decision 1's changes:
- kit hash `6e42965` → `e6c0317` in all four generated headers;
- `kit:` mounts (instructions, both worker-skills mounts) from
  `~/.local/share/agent-kit/`;
- `"SHELL": "/bin/bash"` in `containerEnv`;
- askpass comment: "scoped to jefwagner/pixel-world only";
- `initializeCommand` starts with the guard refusing a plain `devcontainer up`.

`agentkit.toml` unchanged. The remote is `jefwagner/pixel-world`, matching
`name`, so no `github_repo` field (decision 1's amendment).

## Repo-side edits (Outcome 2)

- `AGENTS.md` Containment and `README.md`: start with `agentkit up`, attach
  with `agentkit shell`; plain `devcontainer up` / "Reopen in Container" is
  refused.
- `AGENTS.md` Git: jef's host clone paragraph (`~/src/pixel-world`).

## Checks in the new container (Outcome 3)

- shell: `$SHELL` and `getent passwd vscode` both `/bin/bash`.
- kit: `~/tools/llm-instructions`, `~/.claude/skills`, `~/.pi/agent/skills`
  are from `.local/share/agent-kit/{instructions,skills/worker}`, `ro`;
  instructions and the seven worker skills resolve.
- umask `0022`; `~/wiki` mounted `ro`, readable, not writable.
- `~/outbox` writable (`rw`, agentd's `pixel-world/new`); `notify-jef --help` runs.
- `node --test` on the three suites: 109/109 pass.
- venv (`/workspace/.venv`, Python 3.12.3) imports ipykernel, jupyter_core,
  numpy, marimo, matplotlib, plotly, scipy, click.
- `git status` clean after creation (only the untracked brief).
- Claude signed in: confirmed by jef (session started with
  `agentkit shell -- claude`, no new login).
- git push over HTTPS: the close commit's push.

## For control

The brief's `findmnt -no SOURCE,OPTIONS ~/tools/llm-instructions
~/.claude/skills` prints nothing: with two paths, findmnt reads them as
source and target. One path per call works (`findmnt -no SOURCE,OPTIONS
~/tools/llm-instructions`, then `~/.claude/skills`).
