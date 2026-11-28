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

Current state: a WebGPU learning implementation — a two-stage renderer
(internal buffer + integer-scale nearest-neighbor blit) rendering pixel-art
tiles at a diagonal view, built up through the roadmap (see `roadmap.md`).

## System layout

- `www/` — the document root: the only directory that is ever served
- `www/index.html`, `www/demo.js`, `www/shader.wgsl`, `www/color-squares.png` —
  the WebGPU renderer implementation
- **Never serve the repo root.** `git-askpass.sh` lives there and reads the
  PAT; serving the root puts it, and `.git`, on the network. The only local
  fallback is `python3 -m http.server --directory www`.
- `roadmap.md` — the learning-session roadmap (steps, current state)
- `README.md` — human-facing: how to run it, git workflow, agent credentials, containment
- `git-askpass.sh` — supplies the repo-scoped PAT to git (see Containment)
- `.devcontainer/` — the containment boundary; read its Dockerfile comment
  before changing any mount
- `notes/wiki-proposals/` — dated proposals for `~/wiki/` updates, awaiting human
  promotion; see the Wiki section
- `notes/` — working scratch: brainstorms, plans, drafts. Volatile; freely
  edited during work. Ingested into `~/wiki/` only via the ingestion procedure
  when settled — see `~/wiki/AGENTS.md`.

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

This is a passion project, so the wiki *is* updated with committed work. Work
happens inside the devcontainer, where the containment below is enforced by the
environment rather than by good intentions — see **Containment**.

### Pair mode (default)

Pair-programming at the keyboard. Short back-and-forth, one or two ideas per
interaction — no long essays presenting a pile of options. Every idea and change
gets discussed as we go: a sentence or two saying what I'm about to do and why,
then act. No autopilot — no multi-file refactors or multi-step plans executed
without checking in between steps.

Freely, without asking:

- read files, search the repo (`rg`, `find`, `grep`), read `notes/`, `roadmap.md`
  and the wiki
- non-destructive inspection: `ls`, `cat`, `head`, `tail`, `wc`, `git status`,
  `git log`, `git diff`, and the project's read-only checks — look at the
  result in a browser at `https://desktop.taildd9c37.ts.net/pixelworld/`
  (reachable from inside the devcontainer), and read the console there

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
   itself that way rather than leave someone to go looking in a branch. Note
   in the summary what would have gone to `~/wiki/` had the session been
   supervised.

Never merge the branch, never push to `dev` or `main`, never mark a PR ready.
Leave the branch and stop.

## Containment

**Work inside the devcontainer.** Open this repo in a devcontainer (VS Code
"Reopen in Container", or `devcontainer up`) and do agent sessions there. The
containment below is enforced by the container, not by this file — running a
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
  PAT, mounted read-only, which is what git pushes with. (2) the
  lab-bot OpenRouter key, mounted as `~/.config/lab-bot/pi-auth.json` →
  `~/.pi/agent/auth.json`, which every model call in the session goes out on.
  That key is **agent-scoped, not repo-scoped**: there is not one key per
  repository. Every agent set up to be capable of unsupervised runs — this one
  and the lab containers — shares this single key, and the key carries its own
  spend limit at OpenRouter. A runaway run therefore cannot spend without
  bound; what it can do is consume the budget the other agents are sharing.
  (3) the Claude Code login, kept in a named Docker volume
  (`pixel-world-claude-config`), not the host `~/.claude`. The other repos'
  PATs are not mounted and not reachable.
- **No `msmtp`, no `~/.msmtprc`, no mail recipient.** The only writable mount
  besides the workspace is this repo's outbox `new/` at `~/outbox`, used by
  `notify-jef` (from `~/tools/bin-container`, read-only).
- **No `~/.aws`, `~/.azure`, or host tool directory**, and of `~/.config/lab-bot`
  only the single auth file above — not the directory.
- **`~/wiki/` is mounted read-only** — full read access to the knowledge base,
  including other projects' pages, with no ability to write. Wiki updates go
  through `notes/wiki-proposals/` and a human promotes them.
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
only — that is the *git* credential. Model calls are a separate credential: the
lab-bot OpenRouter key in the mounted Pi auth file, which is not scoped to this
repository, is limited only by its own spend limit at OpenRouter, and is shared
with the other agents set up for unsupervised runs. Setup and the full
permission list for the PAT are in
`~/tools/llm-instructions/pat-setup.md`; the token lives at
`~/.config/jef/pixel-world-pat` (mode 600, outside the repo), mounted into the
container at the same relative path.

`git-askpass.sh` (tracked, at the repo root) reads it at call time.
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
  OpenRouter's own limit on the lab-bot key, not anything in this repo — and
  that key is shared with every other agent capable of unsupervised runs. As of
  this writing the key reports a $20 limit with ~$19.24 remaining, which is the 
  point: an overrun cannot run away, but it comes out of the other agents' 
  budget until the limit resets.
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

- Remote is the private repo `jefwagner/pixel-world`; pushes use the agent PAT
  (see Containment), not the personal SSH key.
- Commit identity is from the user. Commit style: short summary line + longer
  body.
- Git-flow: `dev` active, `main` holds releases. Solo dev — the only branches
  beyond that are the `agent/*` work branches above.
- History note: the original Bevy/WASM prototype lives on `abandoned`; it is
  also why `dev` had lost its `.gitignore` (restored alongside these changes).

## Wiki

The knowledge base at `~/wiki/` is **mounted read-only in the devcontainer**.
Read it freely — that is the point of the mount:

- `~/wiki/kb/` — the distilled fundamentals (Pixel-Math, Pixel-Perfect-Rendering,
  Camera-Snapping-and-Scrolling, View-Transitions). Read these for the *why*
  behind the rendering approach.
- `~/wiki/projects/pixel-world/` — implementation specifics for this project.
- `~/wiki/projects/<other>/` — **when a decision has cross-project
  implications.** Architectural choices here do not exist in isolation; the
  other passion projects and the lab experiments share vocabulary with this
  one, and reading them is how a decision gets made consistent with the rest of
  the estate rather than merely locally plausible.

**You cannot write to `~/wiki/`, and must not try.** No edit, no create, no
delete, no `git` command aimed at it.

### Proposing an update

At the end of a work chunk, if the wiki would have changed, write a **proposal**
to `notes/wiki-proposals/YYYY-MM-DD-short-topic.md` (this directory does not
exist yet — create it). Structure it as the change itself, not as a summary of
your session:

- the exact target paths under `~/wiki/`,
- for each, the full new text or a precise before/after,
- anything `~/wiki/AGENTS.md` requires that the proposal would need — new
  inbound links, index updates, a matching edit to
  `kb/Projects-Summary.md`, cross-links to related pages.

So that promoting it is mechanical for a human, not a research project. Commit
the proposal with the rest of the item, and point at it in the end-of-chunk
summary.

**Never promote a proposal yourself**, in any mode. Applying it is the human
gate; producing it is your entire job. The reasoning: the wiki is the one place
in this estate where an undetected error gets *stronger with use* rather than
caught, because prose has no failing test and a wrong architectural claim is
absorbed into the next session's plan and becomes more entrenched each time it
is read. It is also the step most prone to confident synthesis error — turning
notes into "the cleanest path through the material" is exactly where a model
writes something fluent and wrong.

**While unsupervised, do not propose either.** Note in the summary what would
have been proposed and stop. `~/wiki/` is a separate repository on the personal
account, and an unmonitored agent must not touch it at all.
