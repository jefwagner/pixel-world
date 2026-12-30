# Snapshot baselines

Expected hashes for the demo in the browser. Update this file in the same
commit as any change that is meant to alter the picture.

All are for the worlds in `www/worlds/` on their own floor, with the camera at
their centre and no arrow keys pressed. The demo starts on
the village in view NE. `V` steps to the next view and `B` to the next world.
`tests/scene.test.mjs` holds the full-buffer hashes too, so change both.

## Building (2026-12-29)

**Status: checked by jef in the browser, 2026-12-29.** `verifyAllScenes()`
reported 144/144 ok, before the village was added, with the worlds loaded from
files, and the startup hashes match.

| View | `snapshot()` | `snapshot({ window: true })` |
|---|---|---|
| N | `51875025` | `c539c565` |
| NE | `d33607f3` | `987293f3` |
| E | `d7b64645` | `375a19c5` |
| SE | `5b130bca` | `ec91604a` |
| S | `2149507d` | `48bf61bd` |
| SW | `f19e8435` | `dee9bf95` |
| W | `eb5996e5` | `b23bc725` |
| NW | `e24b374b` | `f93f412b` |

To check everything, reload the page and run this in the console. It compares
every pixel in all 192 combinations of world, floor and view, then prints the
village's hashes, starting with NE. Press `B` first for another world's:

```js
await verifyAllScenes();
for (let i = 0; i < 8; i++) {
  console.log((await verifyScene()).viewName);
  await snapshot();
  await snapshot({ window: true });
  dispatchEvent(new KeyboardEvent('keydown', { key: 'v' }));
}
```

## Village (2026-12-30, with the sloped house)

**Status: confirmed by jef in the browser, 2026-12-30.** `verifyAllScenes()`
reported 192/192 ok, and the hashes for view NE match; the others were calculated
in Node. They changed when the house with the slate roof was added. The camera starts on the player, so the
hashes hold until the player walks; reload to put it back.

| View | `snapshot()` | `snapshot({ window: true })` |
|---|---|---|
| N | `db978f7f` | `73838cb7` |
| NE (startup) | `1e3d444d` | `cef0e28d` |
| E | `e7a0204b` | `340b7491` |
| SE | `ee3abf68` | `cf2e88da` |
| S | `20ed416b` | `99546513` |
| SW | `3ef063ff` | `c11ddc44` |
| W | `f1035a45` | `d29f6ba4` |
| NW | `9862b8cf` | `7eb13295` |

## One block (2026-12-29)

**Status: calculated in Node,** not compared in a browser one by one.

| View | `snapshot()` |
|---|---|
| N | `712c7dd5` |
| NE | `bdadeece` |
| E | `edae6d45` |
| SE | `08ac3b81` |
| S | `bf00db6d` |
| SW | `86bc2366` |
| W | `31e9a405` |
| NW | `9a11d706` |

## Bare floor (2026-12-29)

**Status: confirmed by jef in the browser, 2026-12-29,** before walls were
added. The scene `floor` should still give the same hashes.

| View | `snapshot()` | `snapshot({ window: true })` |
|---|---|---|
| N | `0ad55829` | `62f26969` |
| NE | `855f4250` | `2fb6c850` |
| E | `b34e9429` | `cea197a9` |
| SE | `e2d7a4ae` | `3c31d16e` |
| S | `1c3821c9` | `adfabac9` |
| SW | `0367bc30` | `ce2a3bb0` |
| W | `b1508f89` | `695c5649` |
| NW | `05f2575e` | `a38d481e` |

## With snapping off

`G` turns camera snapping off. On the bare floor with the random mix,
`verifyScene()` then passes in N, E, S and W and fails in the diagonal views.
**Recorded by jef in the browser, 2026-12-29:** NE 1656, SE 1708, SW 1667 and NW
1638 differing pixels, the first at (89, 35) each time. With snapping back on,
all eight views pass.

The counts depend on the GPU, because at this camera position texels are sampled
right on their borders. The Node simulation gave 1146 to 1208. The empty pixels
along the seams used to look white: they are transparent texels, and the page
showed through them. Since the final pass became opaque they are black, as jef
saw on 2026-12-29.

The single-tile baselines from before the floor are in this file's git history.
