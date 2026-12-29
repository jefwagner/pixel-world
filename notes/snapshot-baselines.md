# Snapshot baselines

Expected hashes for the demo in the browser. Update this file in the same
commit as any change that is meant to alter the picture.

## Tile set `basic` (2026-12-29)

**Status: confirmed by jef in the browser, 2026-12-29.** `verifyAllTiles()`
passed in all eight views and the hashes matched. They were first predicted on
the CPU from the camera, the UV transforms and the sheets.

These are for the startup target (x 0.5, z 0.6) with no arrow keys pressed, and
the startup tile, `dirt`. The demo starts in view NE; `V` steps to the next.

| View | `snapshot()` | `snapshot({ window: true })` | `verifyTile()` cell |
|---|---|---|---|
| N | `f6465529` | `deee3129` | `0b934765` |
| NE (startup) | `bb960fcc` | `a8ec3b2c` | `f74af8e0` |
| E | `3d596259` | `3dea90d9` | `4aaed4a5` |
| SE | `896acaa4` | `069d5384` | `7e74d116` |
| S | `be950809` | `0ed4c189` | `4a48ab85` |
| SW | `4d27562c` | `a175f18c` | `dbf7ddee` |
| W | `6648be39` | `e0104af9` | `53aa1845` |
| NW | `3cfaff8c` | `f80db0ac` | `7fcbd41c` |

To check everything, reload the page and run this in the console:

```js
for (let i = 0; i < 8; i++) {
  const r = await verifyAllTiles();
  console.log(r[0].viewName, r.every((t) => t.ok) ? 'all ok' : 'FAIL');
  while ((await verifyTile()).tileName !== 'dirt') {
    dispatchEvent(new KeyboardEvent('keydown', { key: 't' }));
  }
  await snapshot();
  await snapshot({ window: true });
  dispatchEvent(new KeyboardEvent('keydown', { key: 'v' }));
}
```
