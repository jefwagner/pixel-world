# PixelWorld

A 2D-feeling 3D game/world engine that renders through a real 3D pipeline
(WebGPU/WGSL) but looks and feels like a top-down or isometric pixel-art
adventure game. The camera snaps to 8 views with Fez-style quick transitions,
and every texture is pre-authored per view — the engine samples, it never warps.

**Demo:** <https://jefwagner.github.io/pixel-world/>. It needs a browser with
WebGPU, and a keyboard.

**This README is for you. `AGENTS.md` is for the agent.** They overlap only
where the agent needs the same rules you do.

## Why

The top-down adventure games and JRPGs of the pixel-art era felt like 3D worlds,
though they weren't. Modern "HD-2D" games are 3D, but lose the sense that every
pixel was placed with intention. PixelWorld aims for both: a real 3D world in
which every pixel on screen was drawn by hand for the view you see it in.

## Current state

A finished proof of concept: a two-stage renderer (`www/demo.js`) — a tiled
floor with buildings and sprites on it, loaded from a world file and drawn with
instanced calls for floors and flat roofs, walls, sloped roofs, and sprites, with
a depth buffer, rendered into a 180×150 internal buffer, cropped to a 160×120 visible
window and presented at the largest whole-number scale that fits the browser
window, with nearest-neighbour filtering. `Q` and `E` turn the camera between
the eight `VIEWS`, and `V` jumps to the next one. In a still view, each frame is
snapped to the Ch3 constraint grid and the crop window slides by the remainder. The scene pass samples the per-view tile
spritesheets 1:1 for the current view; `T` cycles the floor layouts: the world's
own, then one filled with each of the five tiles. `B` cycles the worlds in
`www/worlds/`: a bare floor, one block, a building, and a village. In the
village the arrow keys walk a hero, and the camera follows; elsewhere they move
the camera. `G` turns the camera snapping off, which spoils the seams in
diagonal views. `window.snapshot()` reads the internal buffer back as a pixel
fingerprint, and `verifyScene()` compares every pixel with a predicted frame.

A Rust/wgpu version of the same demo is in `crates/`. It matches all 80 hashes of the
reference scenes in Chrome, in Firefox and on a software GPU.
`notes/rust-port.md` describes it.

Next is the first release, which publishes the JavaScript demo, and a blog post about it.

`ROADMAP.md` is the plan; `notes/open-questions.md` holds the unresolved
design tensions. The design rationale is distilled in the wiki at
`~/wiki/kb/` (fundamentals) and `~/wiki/projects/pixel-world/` (implementation).

## Running it

No build step — it is a static site. WebGPU needs a secure context, and
every route below qualifies, so there is nothing to configure.

**On the desktop** (the usual path). A single nginx instance runs in a
docker container and does the routing for the tailnet: some projects it
proxies to services that expose themselves on a localhost port, and the
static ones — including this project — it serves straight from a mounted
directory. `www/` is that mount point. The result is one stable URL per
project:

```
https://<tailnet-host>/pixelworld/
```

This is reachable from the Chromebook, so edits get validated in a real
browser without running a server or forwarding a port. Both ends need
Tailscale.

**On a fresh clone** (any machine). No nginx, no tailnet — serve `www/`
directly. Serve *that* directory and not the repo root, so `.git` and
everything else stay unexposed over HTTP:

```bash
cd ~/projects/pixel-world
python3 -m http.server 8000 --directory www
# then open http://localhost:8000
```

Requires a browser with WebGPU enabled (Chrome/Edge 113+, or Safari 18+).

### The Rust version

It needs Rust with the `wasm32-unknown-unknown` target. In the devcontainer:

```bash
cargo run -p xtask -- web
```

That writes a complete page to `~/share/web`. On the host, serve it and open
<http://localhost:8000>:

```bash
python3 -m http.server -d ~/share/pixel-world/web 8000
```

Without the container, name a folder: `cargo run -p xtask -- web /tmp/web`. Run
`await verifyReferences()` in the browser's console to compare the reference scenes on
your own GPU.

## Publishing

GitHub Pages serves the demo from `main`. Every change to `main` runs the tests,
then publishes `www/` and nothing else. `notes/publishing.md` has the setup, what
to check, and how to take the demo offline.

## Tests

The pure halves of the renderer run under Node's built-in test runner — there is
no npm project:

```bash
node --test tests/*.test.mjs
```

The GPU half cannot run in Node, so it is verified in the browser instead: open
the demo and run `(await snapshot()).hash` in the console, then compare it with
the baseline in `notes/snapshot-baselines.md`. `await verifyScene()` goes
further: it compares every pixel of the internal buffer with the frame that
`www/scene.mjs` predicts for the current scene, floor layout and view. `await
verifyAllScenes()` does that for every scene and layout in all eight views.

The Rust version's tests include its GPU half. They need a Vulkan driver, and a software
one will do:

```bash
cargo test --workspace
```

## Layout

`www/` is the document root — it is what gets served, and nothing outside
it is exposed over HTTP.

| Path | What |
|---|---|
| `www/index.html` | page shell, canvas |
| `www/demo.js` | the renderer: device setup, pipelines, per-frame encode, render loop |
| `www/projection.mjs` | pure projection constants and matrix maths (Node-testable) |
| `www/snapshotPixels.mjs` | pure pixel helpers for readback and fingerprinting (Node-testable) |
| `www/tiles.mjs` | pure manifest, view-cell and UV-to-texel helpers (Node-testable) |
| `www/floor.mjs` | pure floor layouts and instance data (Node-testable) |
| `www/walls.mjs` | pure wall geometry, cell transforms and instance data (Node-testable) |
| `www/scene.mjs` | pure surfaces of a world and their predicted frame (Node-testable) |
| `www/sprites.mjs` | pure sprite pictures, positions and instance data (Node-testable) |
| `www/page.mjs` | pure picture size and messages for the page (Node-testable) |
| `www/worlds/` | the demo's worlds, in the format of `notes/world-format.md` |
| `www/world.mjs` | pure world file reader (Node-testable) |
| `www/shader.wgsl` | vertex + fragment shaders |
| `www/assets/basic/` | generated cardinal/diagonal spritesheets + `basic.json` manifest |
| `art/` | the characters and plants, as Zelda Wagner drew them |
| `tools/make-tiles.mjs`, `tools/tileset.mjs`, `tools/spriteArt.mjs` | `node tools/make-tiles.mjs` rewrites `www/assets/basic/`, from patterns and from `art/` |
| `tools/make-pictures.mjs` | rewrites the write-up's pictures |
| `references/` | reference pictures and hashes of five scenes, written by `node tools/make-references.mjs` |
| `tests/` | `node --test` suites for the pure modules and the generator |
| `crates/`, `xtask/` | the Rust version, and its web build |
| `tools/make-parity.mjs`, `tools/make-turns.mjs` | rewrite what the Rust tests compare with |
| `tools/check-web.mjs` | starts the Rust web build in a pretend browser |
| `notes/rust-port.md` | the Rust version: layout, tests, results and differences |
| `notes/tile-sheet-format.md` | the spritesheet and manifest format |
| `notes/snapshot-baselines.md` | recorded browser snapshot hashes |
| `notes/write-up-material.md`, `notes/pictures/` | facts, numbers and pictures for the blog post |
| `notes/publishing.md` | how the public demo is published |
| `notes/reference-scenes.md` | how to check another renderer against `references/` |
| `LICENSE`, `ASSETS.md` | the code's license; every image's source and license |
| `ROADMAP.md` | the plan: what is built and the steps ahead |
| `todo.md` | session-scoped actionable items (1–4, one commit each) |
| `backlog.md` | persistent idea parking lot |
| `notes/` | working scratch; only distilled into `~/wiki/` when settled |
| `agentkit.toml` | the devcontainer's definition; `agentkit render` generates `.devcontainer/` from it |
| `.devcontainer/git-askpass.sh` | supplies the agent's scoped PAT to git (see below) |

## Git workflow

**`dev` is the active branch. `main` is the release branch. `abandoned` holds
the old Bevy/WASM prototype — leave it alone.**

`dev` and `main` are protected: force-pushes are rejected, and changes must
land via pull request. That applies to you as much as to the agent — you cannot
push directly to `dev` any more. The loop is:

```
git checkout dev && git pull
git checkout -b agent/<short-desc>
   ... work ...
git push -u origin agent/<short-desc>
# open a PR, review, merge
```

### Worktrees for anything unattended

For an unsupervised run, give it its own worktree rather than a branch in this
checkout. The agent then cannot touch your working tree at all — no
`reset --hard`, no `checkout .`, no collisions with anything you are editing
while it runs:

```bash
git worktree add ../pixel-world-loop -b agent/<date>-<desc> dev
cd ../pixel-world-loop        # agent works here; ~/projects/pixel-world untouched
# ... afterwards, either merge it, or:
git worktree remove ../pixel-world-loop
git branch -D agent/<date>-<desc>
```

This is the single most valuable safety property here. It makes an entire class
of damage structurally impossible rather than merely discouraged.

## Working inside the devcontainer

**Start the devcontainer with `agentkit up`** (on the host, in the repo) and
attach with `agentkit shell` (`agentkit shell -- claude` or
`agentkit shell -- pi` to start an agent). A plain `devcontainer up` or VS Code
"Reopen in Container" is refused. Agent sessions should happen inside the
container, not on the host.

The container is the security boundary, and it is worth knowing what it does:

| Not present in the container | Why it matters |
|---|---|
| `~/.ssh/id_ed25519` | your personal key — reaches **every** repo you own, including the wiki |
| `ssh`, `scp`, `sftp`, `ssh-agent`, `rsync` | with no ssh binary, git has **no SSH transport at all** and cannot fall back to the key |
| other repos' PATs | the git credential is the pixel-world PAT alone, mounted read-only |
| `msmtp`, `~/.msmtprc` | mail goes out only via `notify-jef` → `~/outbox` → agentd on the host, which holds the mail config and recipient |
| `~/.aws`, `~/.azure`, host tool dir, the rest of the lab-bot config | — |
| write access to `~/tools/llm-instructions/` | the agent cannot edit the rules it is working under |

Three credentials are present: the pixel-world PAT for git, the lab-bot
OpenRouter key that pi's model calls go out on, and the Claude Code login, kept
in the named Docker volume `pixel-world-claude-config` rather than the host
`~/.claude` (run `claude` once and sign in; `docker volume rm
pixel-world-claude-config` discards it). **Every agent capable of unsupervised
runs shares the OpenRouter key.** Its spend limit lives at OpenRouter, so an
overrun eats the other agents' budget rather than running unbounded.

Plus `--cap-drop=ALL` and `--security-opt=no-new-privileges`.

The practical result: nothing outside this repository is **modifiable**, and the
worst realistic outcome of a bad unattended run is **junk commits and branches
inside pixel-world** — plus spend on the shared key and any message it sends
through `notify-jef`, which are the two ways content or money leaves the
container.

The one thing to understand before changing anything: the `.devcontainer/`
mount list is short *on purpose*. Every mount is a hole in the boundary. The
reasoning is written out in comments in `.devcontainer/devcontainer.json` and
`.devcontainer/Dockerfile` — read them before adding one.

## Agent credentials

Agent sessions push as **`jefwagner` using a fine-grained PAT scoped to this
repository only** — never your SSH key, which the container does not have. See
`tools/llm-instructions/pat-setup.md` for the full procedure. The token lives
outside the repo and is bind-mounted in read-only.

If a token is ever exposed, revoke it in GitHub settings and create a
replacement — the agent cannot regenerate one.

## Verifying containment

These were run against the built image and all pass. Re-run them after changing
the devcontainer. First set `PAT_FILE` to the token's full path on the host (see
`pat-setup.md`):

```bash
devcontainer build --workspace-folder .
docker run --rm -u vscode -e HOME=/home/vscode \
  -v "$PWD:/workspace" \
  -v "$PAT_FILE:/home/vscode/${PAT_FILE#$HOME/}:ro" -e PAT_REL="${PAT_FILE#$HOME/}" \
  -v ~/tools/spend.py:/home/vscode/tools/spend.py:ro \
  -v ~/tools/agent-kit/instructions:/home/vscode/tools/llm-instructions:ro \
  -v ~/tools/bin-container:/home/vscode/tools/bin-container:ro \
  -e GIT_ASKPASS=/workspace/.devcontainer/git-askpass.sh -e GIT_TERMINAL_PROMPT=0 \
  -e GIT_SSH_COMMAND=/bin/false \
  $(docker images --format '{{.Repository}}:{{.Tag}}' | grep '^vsc-pixel-world' | head -1) \
  bash -lc 'echo "ssh: $(command -v ssh || echo ABSENT)"
            echo "key: $(test -e ~/.ssh && echo PRESENT || echo ABSENT)"
            echo "pat: $(ls "$(dirname "$HOME/$PAT_REL")")"
            echo "ro:  $(touch ~/tools/llm-instructions/CANARY 2>/dev/null && echo WRITABLE || echo read-only)"
            echo "mail: $(command -v msmtp || echo ABSENT)"
            echo "notify: $(~/tools/bin-container/notify-jef --help >/dev/null 2>&1 && echo ok || echo BROKEN)"
            echo "claude: $(claude --version 2>/dev/null || echo MISSING)"'
```

Expected: `ssh: ABSENT`, `key: ABSENT`, `pat: pixel-world-pat`, `ro: read-only`,
`mail: ABSENT`, `notify: ok`, and a `claude:` version.

And separately, on the host, that the token is scoped as intended — this check
is independent of any git remote, which is what makes it trustworthy:

```bash
T=$(cat "$PAT_FILE")
for r in pixel-world wiki; do
  printf "%-12s " "$r"
  curl -s -o /dev/null -w '%{http_code}\n' -H "Authorization: Bearer $T" \
    https://api.github.com/repos/jefwagner/$r
done
# expect: pixel-world 200, wiki 404
```

> Do **not** test this with `cd ~/wiki && git push --dry-run`. That measures
> whatever credentials the wiki's own remote is configured with — which is your
> SSH key, not the token — so it tests nothing about the token. This is exactly
> the trap that made an early version of this check report a false failure.

## License

The code is under the MIT license (`LICENSE`). The characters and plants are drawn by
Zelda Wagner, and their art is under
[CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). `ASSETS.md` lists the source
and license of every image.
