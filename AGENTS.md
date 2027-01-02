# AGENTS.md — PixelWorld

## Project summary

PixelWorld is a 2D-feeling 3D game/world engine that renders through a real 3D
pipeline (WebGPU/WGSL) but looks and feels like a top-down or isometric
pixel-art adventure game (old Zeldas, CrossCode). Its distinguishing feature:
the camera snaps to 8 views (4 cardinal + 4 diagonal) with Fez-style quick
transitions, and every texture is pre-authored per view — the engine samples,
it never warps.

The founding math and design rationale were worked out in a companion explainer
blog (now distilled into the knowledge base, `~/wiki/kb/`); the rendering
concepts live in the wiki fundamentals and the implementation specifics in
`~/wiki/projects/pixel-world/`.

Current state: the WebGPU proof of concept in vanilla JavaScript is built, but
not released yet. It loads small worlds from JSON files and draws their floors,
buildings, sloped roofs and sprites exactly in all eight views, through a
two-stage renderer (internal buffer, then an integer-scale nearest-neighbor
blit). A hero walks around the village, with collisions and a camera that
follows. The characters and plants are Zelda Wagner's pixel art, with idle animations. The view turns smoothly between neighbouring views. Next is the release
from `dev` to `main`, which publishes the demo on GitHub Pages. A Rust/wgpu port of
all of it is built too, as a web demo. It matches every hash in `references/`, in Chrome,
in Firefox and on a software GPU. After that come a desktop build and the engine. See
`ROADMAP.md`.

## System layout

- `www/` — the document root: the only directory that is ever served
- `www/index.html`, `www/demo.js`, `www/shader.wgsl` — the WebGPU renderer
  implementation; `www/tiles.mjs`, `www/projection.mjs`, `www/floor.mjs`,
  `www/walls.mjs`, `www/roofs.mjs`, `www/scene.mjs`, `www/world.mjs`, `www/sprites.mjs`,
  `www/walking.mjs`, `www/turning.mjs`, `www/snapshotPixels.mjs`, `www/page.mjs` are the pure
  modules behind it, and `www/assets/basic/` the per-view spritesheets
- `www/worlds/` — the demo's worlds; `notes/world-format.md` describes the format
- `tools/make-tiles.mjs` — generates those spritesheets from the patterns in
  `tools/tileset.mjs`, and the sprites from Zelda Wagner's pictures in `art/`, which
  `tools/spriteArt.mjs` cuts out. Edit those and re-run it, never the PNGs in `www/`
- `tools/make-pictures.mjs` — writes the write-up's pictures to `notes/pictures/`.
  After a deliberate change to the picture, re-run it and `make-references.mjs`
- `references/` — pictures and hashes of five scenes, written by
  `tools/make-references.mjs`; `notes/reference-scenes.md` explains them
- `tests/` — the Node tests, kept out of `www/` so they aren't served. Run them
  with `node --test tests/*.test.mjs`
- `crates/core`, `crates/render`, `crates/web`, `xtask/` — the Rust port: logic without
  a GPU or browser, the wgpu renderer, the browser's side, and the web build.
  `notes/rust-port.md` explains them. `core` must never depend on wgpu or a web crate
- `tools/make-parity.mjs`, `tools/make-turns.mjs` — write what the JavaScript computes
  and draws, for the Rust tests. Re-run both after changing the JavaScript
- **Never serve the repo root.** `.git` and `.devcontainer/git-askpass.sh`
  (which reads the PAT) live under it; serving the root puts them on the
  network. The only local fallback is `python3 -m http.server --directory www`.
- `ROADMAP.md` — the plan: what is built, the POC steps, then the Rust MVP
- `README.md` — human-facing: how to run it, git workflow, agent credentials, containment
- `agentkit.toml` — the container's definition: profile, agents, extras
- `.devcontainer/` — the containment boundary, **generated from
  `agentkit.toml` by `agentkit render`; never hand-edited**. Change the toml
  (or `.devcontainer/Dockerfile.local`, for a repo-specific image step) and
  re-render. Its `git-askpass.sh` supplies the repo-scoped PAT to git (see
  Containment); its `devcontainer.json` explains each mount
- `notes/` — working scratch: brainstorms, plans, drafts. Volatile; freely
  edited during work. Lasting knowledge stays here; the orchestrator reads
  it through its snapshot and carries it into the wiki catalog.

## Build and test

```sh
node --test tests/*.test.mjs
cargo test --workspace            # needs a Vulkan driver; the container has lavapipe
cargo clippy --workspace --all-targets -- -D warnings
cargo clippy -p pixelworld-web --target wasm32-unknown-unknown -- -D warnings
cargo fmt --check
cargo run -p xtask -- web         # the web demo, into ~/share/web; never commit it
node tools/check-web.mjs ~/share/web
```

The reference hashes must match exactly. Never loosen a check to make it pass.

## Modes of work

Mode switches are explicit — say "pair", "tdd", or "unsupervised" to change modes.
The default, when no mode is stated, is **pair**.

Three nested loops, each with a different unit of approval:

| Mode           | Unit of work              | Writes need approval? |
|----------------|---------------------------|-----------------------|
| `pair`         | single command/change     | yes, per command      |
| `tdd`          | task / commit-sized item  | no                    |
| `unsupervised` | feature / whole goal      | no                    |

The nesting widens the unit of work that may be done unattended: a single command
in pair, a task in tdd, a whole feature or goal in unsupervised. Stepping up is
jef's call, not mine — if a task needs many writes, say so and suggest `tdd`
rather than quietly widening the loop.

Lasting knowledge goes in `notes/`; the orchestrator carries it into the
wiki catalog (see the Wiki section). Work happens inside the devcontainer,
where the containment below is enforced by the environment rather than by
good intentions — see **Containment**.

### Pair mode (default)

Pair-programming at the keyboard. Short back-and-forth, one or two ideas per
interaction — no long essays presenting a pile of options. Every idea and change
gets discussed as we go: a sentence or two saying what I'm about to do and why,
then act. No autopilot — no multi-file refactors or multi-step plans executed
without checking in between steps.

Freely, without asking:

- read files, search the repo (`rg`, `find`, `grep`), read `notes/`, `ROADMAP.md`
  and the wiki
- non-destructive inspection: `ls`, `cat`, `head`, `tail`, `wc`, `git status`,
  `git log`, `git diff`, and the project's read-only checks — look at the
  result in a browser at `https://<tailnet-host>/pixelworld/` (ask jef for the
  host; it is reachable from inside the devcontainer), and read the console
  there

Ask for explicit approval, per command, before:

- writing, editing, creating, moving, or deleting any file — including `notes/`,
  `todo.md`, `backlog.md`, and anything outside this repo
- `git commit`, `push`, `checkout`, `reset`, `clean`, or `stash`
- anything touching `~/wiki/`, including local writes; see the Wiki section
- installing packages, editing config outside the repo, sending mail

Approval is per command, not blanket — "yes, go ahead" for one command does not
authorize the next. One approval covers one file: a multi-hunk edit within a
single file is one atomic change, but two files is two approvals. Never commit
unless asked in that same turn, even if every individual write was approved.

Full rules: read `~/tools/llm-instructions/pair.md`.

### TDD mode (interactive)

Structured mode for larger chunks of work. Two sub-modes:

- **Plan** — read `~/tools/llm-instructions/planning.md` first. Produces 1–4
  one-commit-sized items in `todo.md` and triages `backlog.md`.
- **Implement** — read `~/tools/llm-instructions/implementation.md` first. TDD
  loop with hard STOP gates requiring user approval at the task level.

Writes, edits, and commits are **not** gated per command here — the task-level
STOP gates are the approval unit. Commits remain one-item-per-commit, and I still
state intent before each task, but I don't ask before every `edit`.

### Unsupervised mode

For well-scoped work that jef approves up front and then leaves to run
independently — e.g. an overnight job, or a large translation effort like
"rewrite this in Rust + wgpu".

1. **Goal stage (conversational)**: work with jef to draft `goal.md` at the repo
   root. It must contain: the goal, constraints, a definition of done, and a
   **spend cap in dollars** agreed during the conversation. Write `goal.md` as
   a complete prompt — an agent with no other context should be able to do the
   work from it alone.
2. **Approval gate**: do not start work until jef explicitly approves `goal.md`.
   Revise and re-submit until approved.
3. **Isolate**: create a worktree before doing anything else —
   `git worktree add ../pixel-world-loop -b agent/<date> dev`, and work in
   `../pixel-world-loop`. Never work unattended in the main checkout. This is
   not optional: it is what keeps `~/projects/pixel-world` itself untouched.
4. **Independent work**: once approved, proceed without further check-ins. Track
   spend against the cap with:
   `uv run ~/tools/spend.py --cap <cap from goal.md>`
   (the script prints session spend and exits non-zero once the cap is exceeded).
   Check periodically as you work. It reports rather than interrupts, so treating
   a non-zero exit as a stop signal *is* the enforcement.
5. **Stop and report**: stop when the goal is met, the cap is exceeded, or the
   work is blocked. Push the branch, and write a summary — what was done, what
   was learned, current state, next steps, final spend from
   `uv run ~/tools/spend.py` — as a file in the branch. Also send it with
   `notify-jef --status done|blocked|cap-exceeded --subject "…" --spend <USD>
   --body-file <summary>`: it drops one message in `~/outbox`, and agentd on
   the host validates, rate-limits and mails it. The run is expected to report
   itself that way rather than leave someone to go looking in a branch. Put
   anything the catalog should know in the summary's "For the catalog"
   section.

Never merge the branch, never push to `dev` or `main`, never mark a PR ready.
Leave the branch and stop.

## Containment

**Work inside the devcontainer.** On the host, start it with `agentkit up` in
the repo and attach with `agentkit shell` (`agentkit shell -- claude` or
`agentkit shell -- pi` to start an agent), and do agent sessions there. A plain
`devcontainer up` or VS Code "Reopen in Container" is refused: the container
starts only through `agentkit up`. The containment below is enforced by the container, not by this file — running a
session on the host puts an agent on your personal SSH key and defeats all of
it. If a session is somehow running outside the container, say so before doing
anything else.

### What the container enforces

Verified by building the image and running these checks inside it. They are
properties of the environment, not promises about behaviour.

- **The personal SSH key is not present**, and no `ssh`, `scp`, `sftp`,
  `ssh-agent`, or `rsync` binary exists. Git has no SSH transport at all, so it
  cannot fall back to `~/.ssh/id_ed25519` — not even if the key were somehow
  mounted, and not even if `GIT_SSH_COMMAND` were unset.
- **Three credentials exist; none is the personal key.** (1) the repo-scoped
  PAT, mounted read-only, which git pushes with. (2) the lab-bot OpenRouter
  key, mounted read-only, which pi's model calls go out on. It is shared by
  every agent capable of unsupervised runs and has its own spend limit at
  OpenRouter. (3) the Claude Code login, kept in a named Docker volume, not
  the host `~/.claude`. The other repos' PATs are not mounted and not
  reachable.
- **No `msmtp`, no `~/.msmtprc`, no mail recipient.** The only writable mount
  besides the workspace is this repo's outbox `new/` at `~/outbox`, used by
  `notify-jef` (from `~/tools/bin-container`, read-only).
- **No `~/.aws`, `~/.azure`, or host tool directory**, and of the lab-bot
  config only the one key file above.
- **`~/wiki/` is mounted read-only** — full read access to the project
  catalog, including other projects' cards, with no ability to write. The
  orchestrator maintains it; nothing in this repo writes to it.
- **`~/tools/llm-instructions/`, agent-kit's worker skills and
  `~/tools/spend.py` are mounted read-only**,
  so the rules this session is operating under cannot be edited mid-session.
- `--cap-drop=ALL` and `--security-opt=no-new-privileges:true`.

Together these mean nothing outside this repository is **modifiable**. The
worst realistic outcome of a bad unattended run is therefore **junk commits and
branches inside pixel-world**, plus two things that leave the container without
touching a file: **spend on the shared lab-bot key** — bounded by that key's own
limit, so the failure mode is eating the other agents' budget rather than an
unbounded bill — and **messages sent through `notify-jef`**, which agentd on
the host validates, rate-limits and mails; it is the supported path for
unsupervised summaries. Nothing else outside the repo is reachable.

### Credentials

Agent sessions push as `jefwagner` with a fine-grained PAT scoped to this repo
only. It lives outside the repo, and `.devcontainer/git-askpass.sh` (tracked,
generated) reads it at call time. Setup and the permission list are in
`~/tools/llm-instructions/pat-setup.md`. Model calls use a separate credential
(see above).

`devcontainer.json` sets `GIT_ASKPASS`, `GIT_TERMINAL_PROMPT=0`, and
`GIT_SSH_COMMAND=/bin/false`. If a git command prompts interactively, something
is misconfigured — stop and say so rather than working around it.

Before the first push, the remote must be HTTPS, or git will keep using a
transport that does not exist here and the push will simply fail:

```bash
git remote set-url origin https://github.com/jefwagner/pixel-world.git
```

### Branches

- `dev` is active, `main` is release, `abandoned` is the retired Bevy
  prototype. **Never touch `abandoned`.**
- `dev` and `main` reject force-pushes and require a pull request. That binds
  jef too — nothing lands on `dev` without a PR, from either of us.
- All agent work goes on `agent/<short-desc>` branches. Never commit to `dev`.
- Prefer a worktree for anything unattended (see Unsupervised mode, step 3).

### Residual risk — the honest remainder

The container bounds the *filesystem* and the *credentials*. It does not bound:

- **Spend.** `spend.py` reports and exits non-zero; nothing interrupts. The cap
  is enforced by treating that exit code as a stop signal. The hard backstop is
  OpenRouter's own limit on the shared lab-bot key, not anything in this repo:
  an overrun cannot run away, but it comes out of the other agents' budget.
- **Mail.** `notify-jef` → `~/outbox` → agentd is a real egress path out of
  the container. agentd validates and rate-limits, but once a message is in
  the outbox nothing inside the container can recall it: keep it to what the
  summary would state anyway.
- **Repo damage.** `reset --hard`, `rm`, and a force-push to a non-protected
  branch are all still possible *within* this repo. That is why worktrees and
  branch discipline exist.
- **The agent's judgement.** A container cannot tell a good idea from a
  plausible wrong one. Keep `goal.md` narrow and its definition of done
  checkable.
- **Writes to the repo itself** are the *only* writes that survive the
  container. `~/wiki/` is mounted read-only and every other path lives on the
  container's own filesystem, which is discarded when it stops — so the
  blast radius of a bad run is precisely the contents of this branch.

## Git

- Remote is the **public** repo `jefwagner/pixel-world`: everything committed
  and pushed is published, including `notes/`. Never commit secrets, private
  hostnames, or images without a row in `ASSETS.md`.
- Pushes use the agent PAT (see Containment), not the personal SSH key.
- Commit identity is from the user. Commit style: short summary line + longer
  body.
- Git-flow: `dev` active, `main` holds releases. Solo dev — the only branches
  beyond that are the `agent/*` work branches above.
- History note: the original Bevy/WASM prototype lives on `abandoned`; it is
  also why `dev` had lost its `.gitignore` (restored alongside these changes).

**jef's host clone.** On the host, jef does his own git and test work in a
separate clone, `~/src/pixel-world`, never in this working tree
(`~/projects/pixel-world`), which the container can write. Agent work reaches
his clone only as a pushed branch he has reviewed. So nothing in `.git/` here
(hooks, config) ever runs on the host, and a change is "done" when it is
pushed, not when it is in this working tree. Why: agent-kit's `SECURITY.md`,
"jef's host practice".

## Wiki

`~/wiki/` is **mounted read-only**. It is the estate's project catalog,
maintained by the orchestrator (control) for agents: a card for each repo
and concept pages for ideas that cross repos. Read and search it freely,
above all **when a decision has cross-project implications**: the other
passion projects and the lab experiments share vocabulary with this one,
and reading them is how a decision gets made consistent with the rest of
the estate rather than merely locally plausible.

Until the catalog migration lands, the old layout is still in place:
`~/wiki/kb/` holds the rendering fundamentals (Pixel-Math,
Pixel-Perfect-Rendering, Camera-Snapping-and-Scrolling, View-Transitions)
and `~/wiki/projects/pixel-world/` the implementation specifics.

**Never write to `~/wiki/`, and don't write wiki proposals**, in any mode:
no edit, no create, no delete, no `git` command aimed at it. Things worth
keeping go in `notes/` (the `close-chunk` skill); unsupervised runs put them
in the summary's "For the catalog" section. The orchestrator reads both
through its snapshot and updates the catalog with jef.
