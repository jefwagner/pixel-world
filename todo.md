# TODO — POC step 3: a world description in JSON

Session goal: world files replace the hardcoded floor and buildings
(`ROADMAP.md`, POC step 3). Four items, one commit each, in one PR into `dev`
from `agent/world-json`. Cleared at the end of the work chunk.

The format, decided with jef while planning:

```json
{
  "version": 1,
  "name": "building",
  "tileset": "../assets/basic/basic.json",
  "legend": {
    "g": { "top": "grass" },
    "d": { "top": "dirt", "wall": "dirt_wall" },
    "h": { "top": "stone", "wall": "brick" }
  },
  "terrain": {
    "tiles": ["gggg", "gddg", "gggg"],
    "height": [[0, 0, 0, 0], [0, 12, 12, 0], [0, 0, 0, 0]]
  },
  "buildings": [
    { "x": 0, "y": 0, "z": 1, "block": "h", "height": [[12, 0], [24, 24]] }
  ]
}
```

- One file per world, in `www/worlds/`. The legend says what a block is made of,
  for terrain and buildings. `wall` is only needed where a side can show.
- `x` and `z` are in tiles. `y` and every `height` are whole pixels, and the
  loader converts them to world units.
- Terrain `height` is optional: without it the ground is flat at 0. There is one
  height per tile, so bridges are buildings.
- A building's `y` is the height of its base. It may stand on the ground, sink
  into it or float. Its `height` map is measured up from `y`; 0 means empty.
- Maps read like the screen in view N: top row farthest away (highest x), z from
  left to right. `x` and `z` give a building's lowest corner.
- **Supported in this step:** flat terrain, and building heights and `y` in
  multiples of 12, with `y` at 0 or above. The loader rejects the rest of the
  format with "not supported yet".

## Items

- [x] **1. Read and check a world file**, so that mistakes are reported instead
  of drawn.
  - New pure module `www/world.mjs`: checks a world against its tileset, then
    returns its size, terrain and blocks.
  - `notes/world-format.md` describes the full format, and marks the parts that
    aren't supported yet.
  - It rejects uneven rows, maps of different sizes, unknown letters, tiles,
    walls or fields (`objects` included, until POC step 4), and buildings that
    share the same space or leave the map. Each message says where the problem
    is.
  - Tests include a floating building that matches the CPU depth-buffer renderer
    in all eight views.

- [x] **2. Let the floor be any rectangle**, so that a world sets its own size.
  - The size comes with the terrain instead of `FLOOR_SIZE`.
  - Done when the picture and its predicted hashes are unchanged.

- [x] **3. Load the demo's scenes from files**, so that nothing is hardcoded.
  - `floor.json`, `block.json` and `building.json` replace `SCENES` and the
    random floor generator. The random mix is written out as a map.
  - `B` cycles the worlds. `T` swaps the floor: the world's own terrain, then
    each tile on its own.
  - Done when every hash in `notes/snapshot-baselines.md` is unchanged and
    `verifyAllScenes()` reports 144/144. jef runs the browser check.

- [ ] **4. Add a larger world**, using only a new file and its name in the demo's
  list, to show that the files drive the demo.
  - A 16×12 village with a few buildings. POC step 5 can use it for walking.
  - Done when it passes `verifyAllScenes()` in jef's browser, its baselines are
    in `notes/snapshot-baselines.md`, and `ROADMAP.md` marks POC step 3 as built.

Not in this session: drawing raised ground, sunken buildings, or heights between
multiples of 12. Those need rules for cutting a wall cell short, and for surfaces
that meet at the same depth.
