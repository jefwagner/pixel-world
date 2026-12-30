# Unsupervised run: Rust port, 2026-12-30

**Status: blocked before step 1.** `~/share` doesn't exist in the container. The
goal says to stop at once if any of its starting checks fails, so no Rust was
written.

## What has to change

`agentkit.toml` on `dev` has the `apt` line from the goal's "Before the run", but
not the other half of that step: `extras` lacks `"share"`. So the generated
`devcontainer.json` has no mount for the shared folder. On the host, in your clone:

1. On a new branch from `dev`, set
   `extras = ["python-notebook", "rust", "gh", "share"]` in `agentkit.toml`.
2. Run `agentkit render`, and merge both into `dev` with a pull request.
3. Bring `dev` up to date in `~/projects/pixel-world`, and rebuild with
   `agentkit up --rebuild`.
4. Clear this run's branch, or the next run can't create one with the same name.
   Close its pull request, then, in the container at `/workspace`:

   ```sh
   git worktree remove worktree/agent-2026-12-30-rust-port
   git branch -D agent/2026-12-30-rust-port
   git push origin --delete agent/2026-12-30-rust-port
   ```

5. Check that `touch ~/share/x && rm ~/share/x` works in the container, then run
   `/unsupervised-run` again. `goal.md` is still in place and needs no change.

## The starting checks

On `a7a672b`, the tip of `dev`:

| Check | Result |
|---|---|
| `node --test tests/*.test.mjs` | 283 passed, 0 failed |
| lavapipe driver | present, `lvp_icd.json` |
| `wasm32-unknown-unknown` | installed |
| `gh` | works |
| `~/share` writable | **failed: no such directory** |

Also seen: Rust is 1.100.1, with clippy and rustfmt, and the crates.io index can
be reached. The driver file is there, but nothing has been rendered with it yet.

## What was done

- `/worktree/` added to `.gitignore`, as the goal asks of the first commit.
- This summary, and a copy of the goal in `notes/goal-2026-12-30-rust-port.md`.

The full test suite passed again on this branch, before the summary was written:
283 passed, 0 failed.

## What was learned

Only step 4, the web demo, uses `~/share`. Steps 1 to 3 could have run without it.
The goal is explicit that the check comes first, so I didn't start them. If you
would rather not have a missing folder stop a whole run, move that check to step 4.

## Current state

- `dev`, `main`, `www/`, `references/`, `tests/` and `tools/` are unchanged.
- The worktree `worktree/agent-2026-12-30-rust-port` is still there, because the
  session was working inside it when it closed. The commands above remove it.
- Spend isn't tracked for this run, as the goal says.

## Next steps

Fix the container as above and start the run again. It begins at step 1, the gate.

## For the catalog

- The Rust port of pixel-world hasn't started. Its first run was blocked by a
  missing `share` extra in `agentkit.toml`.
- For goals in general: a container change that a goal needs can be checked on
  the host before hand-off, by looking for each extra in `agentkit.toml`.
