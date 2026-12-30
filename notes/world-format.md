# World file format, version 1

A world file describes one scene for the proof of concept. World files live in
`www/worlds/`, and `www/demo.js` lists the ones it loads. `parseWorld()` in `www/world.mjs` checks and
reads them. The lasting format is chosen in the MVP.

```json
{
  "version": 1,
  "name": "building",
  "tileset": "../assets/basic/basic.json",
  "legend": {
    "g": { "top": "grass" },
    "h": { "top": "stone", "wall": "brick", "slope": "slate" }
  },
  "terrain": {
    "tiles": ["gggg", "gggg", "gggg"],
    "height": [[0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0]]
  },
  "buildings": [
    {
      "x": 0, "y": 0, "z": 1, "block": "h",
      "height": [[12, 0], [24, 24]],
      "slopes": ["v.", ".."]
    }
  ],
  "objects": [
    { "sprite": "hero", "x": 0.5, "y": 0, "z": 3.25, "facing": "S" },
    { "sprite": "tree", "x": 2.5, "y": 0, "z": 0.5 }
  ]
}
```

## Units and directions

- `x` and `z` are in tiles. `y` and every `height` are whole pixels, because one
  pixel is an awkward decimal in world units (about 0.0825).
- Maps read like the screen in view N: the top row is farthest away, with the
  highest x, and z runs from left to right.

## Fields

- **`tileset`**: path to the tile manifest, relative to the world file. See
  `tile-sheet-format.md`.
- **`legend`**: what a block is made of, by one-character key. `top` is a tile
  name. `wall` is a wall name, needed only where a side can show. `slope` is a
  roof name, needed only where the block has slopes.
- **`terrain.tiles`**: one string per row, one legend key per tile. All rows are
  the same length. The map sets the size of the world.
- **`terrain.height`** (optional): ground height, in rows that match `tiles`.
  Without it the ground is flat at 0. There is one height per tile, so bridges
  and overhangs are buildings.
- **`buildings`** (optional): each one gives its lowest corner (`x`, `z`), the
  height of its base (`y`), a legend key (`block`), and a `height` map of its
  footprint, measured up from `y`. A height of 0 leaves that tile empty. A
  building may stand on the ground, sink into it or float. A bridge deck is a
  thin building with a raised `y`.
  - `slopes` (optional) puts slopes on top of the blocks, in rows that match
    `height`. `^`, `v`, `<` and `>` point **uphill** as the map is read, so `^` is
    towards the top row, and `.` is flat. `height` is the low edge, which must be
    above 0, and the slope rises 12 pixels from there, one level across one tile.
    Two rows of a roof therefore differ by 12. A gabled house four tiles wide:

    ```json
    "height": [[24, 24, 24], [36, 36, 36], [36, 36, 36], [24, 24, 24]],
    "slopes": ["vvv", "vvv", "^^^", "^^^"]
    ```

    The sides of a slope use the block's `wall`. For walking, a slope is as solid
    as a block.
- **`objects`** (optional): characters, trees and other things drawn as sprites.
  - `x` and `z` are where the feet are, and may be any number: 5.5 is the middle
    of tile 5. They must be on the map, but the rest of the sprite may hang over
    the edge.
  - `y` is the height of the feet, in whole pixels from 0 up. It needn't be a
    multiple of 12.
  - `facing` is a compass direction in the world. A sprite with eight pictures
    needs it, and one that looks the same from every side can't have it.
  - `"player": true` (optional) marks the one the arrow keys walk and the camera
    follows. At most one object can have it, and it needs eight pictures. Place
    it clear of walls and other objects.

Unknown fields are rejected. Buildings may touch, but they can't share space or
leave the map. Objects may overlap buildings and each other: the depth test
decides what is seen.

## Not supported yet

These are part of the format, but the reader rejects them:

- **Raised ground:** any terrain height other than 0.
- **Sunken buildings and objects:** `y` below 0. Like raised ground, they need a
  rule for surfaces that meet at the same depth.
- **Building heights and `y` between multiples of 12.** They need a rule for
  which end of a wall cell is cut off. Any whole pixel height is exact in all
  eight views, so nothing else stands in the way.
- **Other pitches.** Most of them don't cover the same pixels on every tile.
