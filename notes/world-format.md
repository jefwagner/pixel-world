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
    "h": { "top": "stone", "wall": "brick" }
  },
  "terrain": {
    "tiles": ["gggg", "gggg", "gggg"],
    "height": [[0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0]]
  },
  "buildings": [
    { "x": 0, "y": 0, "z": 1, "block": "h", "height": [[12, 0], [24, 24]] }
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
  name. `wall` is a wall name, needed only where a side can show.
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

Unknown fields are rejected. Buildings may touch, but they can't share space or
leave the map.

## Not supported yet

These are part of the format, but the reader rejects them:

- **Raised ground:** any terrain height other than 0.
- **Sunken buildings:** `y` below 0. Like raised ground, they need a rule for
  surfaces that meet at the same depth.
- **Heights and `y` between multiples of 12.** They need a rule for which end of
  a wall cell is cut off. Any whole pixel height is exact in all eight views, so
  nothing else stands in the way.
- **`objects`:** added with sprites in POC step 4.
