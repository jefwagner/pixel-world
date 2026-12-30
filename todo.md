# TODO — POC step 6: view transitions

Session goal: a quick, eased turn between neighbouring views, in the style of
Fez (`ROADMAP.md`, POC step 6). Four items, one commit each, in one PR into `dev`
from `agent/turning`. Cleared at the end of the work chunk.

Decided with jef while planning:
- **One press turns 45°,** because all eight views are places to stop.
- **The hero waits during a turn.** That is for the POC only: the MVP gets a
  looser link between camera and character (see `ROADMAP.md`).
- **`E` turns the same way as `V`,** from N to NE to E, and `Q` turns back. jef may
  swap them after trying it.

A simulation of all 16 turns in the village showed that both ends match the still
views at every pixel. In between, 1 or 2 pixels in 100 pick an empty texel just
outside a cell. Moving each sample to the nearest filled texel removed them all.

## Items

- [x] **1. Work out the camera during a turn, in pure code**, so that it can be
  tested in Node.
  - New module `www/turning.mjs`: azimuth, elevation and stretch ease from one
    view to the next with smoothstep, the short way round (315° to 0°).
  - The snapped camera centre eases too, so nothing jumps at either end.
  - The camera still aims at the drawn hero, who stays on one screen pixel.

- [x] **2. Draw the world without holes at any angle.**
  - Each frame uses the old view's cells until halfway, then the new view's. A
    wall that is edge-on in one of the two views uses its cell from the other
    throughout.
  - While turning, the shader moves each sample to the nearest filled texel.
    Still views keep sampling as they do now, so their hashes can't change, and
    `S` still shows the broken seams.
  - Tests: no empty texels in any of the 16 turns, and exact first and last
    frames.

- [x] **3. Turn in the demo.**
  - `Q` and `E` turn by 45°, in about 0.3 s. A press during a turn is remembered,
    so two presses make a 90° turn through the view between.
  - The hero and the camera's target wait while the view turns. Held arrow keys
    carry on afterwards, relative to the new view.
  - Sprites stay upright, face the camera, and change picture halfway.
  - `V` still jumps straight to the next view, for debugging. `verifyScene()`
    waits for a turn to end.

- [x] **4. Compare swapping with fading, and choose.**
  - `F` switches the ground and walls between the halfway swap and a crossfade.
    Sprites always swap.
  - jef chooses by eye. Keep that one, remove the other along with `F`, and record
    why in `ROADMAP.md`, which has this as an open question.
  - Done when both ends of a turn pass `verifyScene()` in jef's browser, turning
    looks right to jef, and `ROADMAP.md` marks POC step 6 as built.

Not in this session: exact pixels in the middle of a turn, dragging the view with
a mouse, and walking while turning.
