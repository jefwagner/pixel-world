# Following a character with a snapped camera

Found in POC step 5 (2026-12-30). It corrects the idea that the leftover from
snapping the camera, the sub-pixel crop offset, should always slide the window.

- **Following a character:** use whole-pixel offsets. The character is drawn on
  whole art pixels, so a window that follows its exact position shakes it by up
  to one art pixel in every frame. `followCamera()` in `www/sprites.mjs` aims at
  where the picture is drawn. The character then stays on one screen pixel, and
  the world scrolls by whole art pixels.
- **A free camera,** with nothing held still on screen: the sub-pixel offset
  still gives the smoothest scrolling, in steps of one screen pixel.

Either way the camera itself stays on the view's snapping grid, so tiles never
change their pixels.
