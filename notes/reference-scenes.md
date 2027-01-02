# Reference scenes

Five scenes that show what the renderer must draw, pixel for pixel, in all eight
views. They are for checking another renderer of the same worlds, such as the
Rust port. They live in `references/`: one picture per scene, and
`references.json`, which says how each was made.

| Scene | World | Shows |
|---|---|---|
| `floor` | `floor.json` | flat tiles only |
| `block` | `block.json` | one block: a roof and its walls |
| `building` | `building.json` | walls of several heights |
| `village` | `village.json` | sprites, a gate and a sloped roof |
| `village-alley` | `village.json` | the hero in mid-step, partly hidden in every view but W |

`node tools/make-references.mjs` writes them all, and
`tests/references.test.mjs` checks that the committed files match a fresh build.
After a deliberate change to the picture, run it again and update
`snapshot-baselines.md` in the same commit.

**How far they are checked.** The pictures come from `composeScene()`, the
JavaScript prediction, not from a GPU. `verifyAllScenes()` found the browser equal
to it in every pixel of the first four scenes. The Rust port matches all five on
lavapipe, a software GPU, and in Chrome and Firefox.

## The pictures

Each PNG is 720 × 300: eight views at actual size, without gaps.

| | | | |
|---|---|---|---|
| N | NE | E | SE |
| S | SW | W | NW |

A view is the whole 180 × 150 buffer that the first pass draws, before the second
pass cuts out the visible 160 × 120 and enlarges it. Every pixel is opaque. Where
there is nothing, it is black.

## `references.json`

All pixel positions have x to the right and y down, from the top-left corner.

- **`buffer`**, **`window`**: the sizes of the whole buffer and of its visible part.
- **`pixelsPerUnit`**: buffer pixels per world unit. One tile is one unit.
- **`views`**: the camera angles of each view, in degrees, and the two factors
  that stretch the picture so that the diagonal views fall on whole pixels.
- **`scenes`**, each with:
  - **`world`**: the world file, from the top of the repo. See `world-format.md`.
  - **`picture`**: the PNG in this directory.
  - **`objects`**: everything drawn as a sprite. Use this list instead of the one
    in the world file. Its order matters: where two are equally near, the first is
    in front. `x` and `z` are in tiles, and `y` is in pixels above the ground.
    `facing` is in degrees (N 0, E 90, S 180, W 270), or null for a sprite that
    looks the same all round. `walked` is how many seconds the hero has been
    walking, and is missing while standing.
  - **`views`**, each with:
    - **`center`**: the world point `[x, y, z]` in the middle of the buffer. It is
      already snapped, so use it as it is.
    - **`picture`**: where this view starts in the PNG.
    - **`window`**: where the visible part starts in the buffer.
    - **`hash`**, **`windowHash`**: of the whole buffer and of the visible part.

## From the world to the buffer

With azimuth `a`, elevation `e`, and `(dx, dy, dz)` the way from `center` to a
point, all in world units:

```
right = -sin(a)·dx + cos(a)·dz
up    =  sin(e)·cos(a)·dx + cos(e)·dy + sin(e)·sin(a)·dz

bufferX = 90 + 14 · stretchWidth  · right
bufferY = 75 - 14 · stretchHeight · up
```

A height of `n` pixels is `n / (14 · cos 30°)` world units, in every view.

A sprite's feet are at the bottom middle of its picture. The picture's top-left
corner goes to whole pixels:

```
left = round(feetX - width / 2 - 1/256)
top  = round(feetY - height - 1/256)
```

Sprites that stand still show their standing pictures, as at the start of their idles.

The hero has four walk frames of 0.125 s each, in a loop that starts at
`walked` = 0. The frames, and all other cells, are described in
`tile-sheet-format.md`.

## The hash

32-bit FNV-1a over the pixels' bytes, as eight lowercase hexadecimal digits. The
bytes are red, green, blue, alpha for each pixel, row by row from the top left,
with no padding between rows. Alpha is always 255.

```
h = 2166136261
for each byte:
    h = h xor byte
    h = (h · 16777619) mod 2^32
```

The six ASCII bytes of `foobar` give `bf9cf968`. A GPU may return rows with
padding, or blue before red, so put that right first.

A hash only says that something differs. To see what, compare with the picture.
