# Snapshot baselines

Expected hashes for the demo in the browser. Update this file in the same
commit as any change that is meant to alter the picture.

## 8×8 floor, random mix (2026-12-29)

**Status: confirmed by jef in the browser, 2026-12-29.** `verifyAllFloors()`
reported 48/48 ok, and every hash matched. They were first calculated in Node
with `composeFloor()` from `www/floor.mjs`.

These are for the startup layout (the random mix) and camera target (4, 4), with
no arrow keys pressed. The demo starts in view NE; `V` steps to the next.

| View | `snapshot()` | `snapshot({ window: true })` |
|---|---|---|
| N | `0ad55829` | `62f26969` |
| NE (startup) | `855f4250` | `2fb6c850` |
| E | `b34e9429` | `cea197a9` |
| SE | `e2d7a4ae` | `3c31d16e` |
| S | `1c3821c9` | `adfabac9` |
| SW | `0367bc30` | `ce2a3bb0` |
| W | `b1508f89` | `695c5649` |
| NW | `05f2575e` | `a38d481e` |

To check everything, reload the page and run this in the console. It compares
every pixel in all 48 combinations of layout and view, then prints the hashes in
the table, starting with NE:

```js
await verifyAllFloors();
for (let i = 0; i < 8; i++) {
  console.log((await verifyFloor()).viewName);
  await snapshot();
  await snapshot({ window: true });
  dispatchEvent(new KeyboardEvent('keydown', { key: 'v' }));
}
```

## With snapping off

`S` turns camera snapping off. At startup, on the random mix, `verifyFloor()`
then passes in N, E, S and W and fails in the diagonal views. **Recorded by jef
in the browser, 2026-12-29:** NE 1656, SE 1708, SW 1667 and NW 1638 differing
pixels, the first at (89, 35) each time. With snapping back on, all eight views
pass.

The counts depend on the GPU, because at this camera position texels are sampled
right on their borders. The Node simulation gave 1146 to 1208. In jef's browser
the empty pixels along the seams look white.

The single-tile baselines from before the floor are in this file's git history.
