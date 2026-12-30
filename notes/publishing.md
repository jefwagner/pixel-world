# Publishing the demo

The demo's address is <https://jefwagner.github.io/pixel-world/>. A GitHub Actions
workflow, `pages.yml`, publishes `www/` there whenever `main` changes. It publishes
nothing else, and only if the tests pass. If they fail, the old demo stays online.

## Setting it up, once

Agents can't do this: their token may not change workflows or settings.

1. In the repo on GitHub, open Settings → Pages, and set the source to **GitHub
   Actions**. Do this before the release, or the first run fails.
2. Move the workflow into place, in your own clone, on `agent/release` after it
   has been pushed:

   ```bash
   git fetch
   git switch agent/release
   git pull
   mkdir -p .github/workflows
   git mv notes/pages.yml .github/workflows/pages.yml
   git commit -m "Publish the demo on GitHub Pages"
   git push
   ```

   With a token, the push needs one that may change workflows. An SSH key can
   always do it.
3. Merge that branch into `dev`, then `dev` into `main`. The second merge starts
   the first publish. Its progress is in the Actions tab.
4. If you like, add the address to the repo's front page: the gear beside
   "About".

## Checking it

Not tested before the first release: whether GitHub accepts the workflow, and
whether its server sends every file in a way that browsers accept. So open the
demo at its public address, and check that:

- the village appears, and the arrows, `Q` and `E` work;
- the console shows no errors, and its first two hashes are the village's in view
  NE, from `snapshot-baselines.md`;
- `await verifyAllScenes()` reports every scene ok.

If the console says that a module has the wrong MIME type, the server doesn't know
`.mjs` files. Renaming them to `.js` would fix it.

## Later

- **Publish a change:** merge `dev` into `main`.
- **Publish again without a change:** Actions tab → "Publish the demo" → "Run
  workflow", on `main`. Pages accepts only `main` unless its settings change.
- **Go back:** revert the merge on `main`, in a pull request.
- **Take it offline:** Settings → Pages → the menu beside the address →
  "Unpublish site". The next change to `main` would put it back, so disable the
  workflow in the Actions tab too.
