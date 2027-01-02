// Tests for turning between views. Run with: node --test tests/turning.test.mjs

import test from 'node:test';
import assert from 'node:assert/strict';

import { SPRITES } from '../tools/spriteArt.mjs';
import { PATTERNS, WALL_PATTERNS, buildTileset } from '../tools/tileset.mjs';
import {
  CROP_ORIGIN_X, CROP_ORIGIN_Y, SCREEN_WIDTH, SCREEN_HEIGHT, VIEWS, placeCamera,
} from '../www/projection.mjs';
import {
  aimAtObject, followCamera, projectFeet, spriteOrigin, spritePicture,
} from '../www/sprites.mjs';
import {
  TURN_SECONDS, advanceTurn, hasSwitched, neighbour, pressTurn, stillAt, turnCamera,
} from '../www/turning.mjs';

const { manifest } = buildTileset('basic', PATTERNS, WALL_PATTERNS, SPRITES);
const TARGETS = [[4, 0, 4], [3.93, 0, 4.21], [7.13, 0, 6.37], [8.5, 0, 5.25]];

// All 16 turns: from every view, to the right and to the left.
const TURNS = VIEWS.flatMap((from, i) => [1, 7].map((step) => {
  const to = VIEWS[(i + step) % 8];
  return { from, to, label: `${from.azimuth} to ${to.azimuth}` };
}));

const SHARES = Array.from({ length: 41 }, (_, i) => i / 40);

// Where a point on the ground appears in the visible window, in art pixels.
function inWindow({ cameraView, cropOffset }, x, z) {
  const at = projectFeet(cameraView, { x, y: 0, z });
  return [
    at.x - CROP_ORIGIN_X - cropOffset.x,
    at.y - CROP_ORIGIN_Y - cropOffset.y,
  ];
}

function assertNear(actual, expected, tolerance, label) {
  assert.ok(Math.abs(actual - expected) <= tolerance, `${label}: ${actual}, not ${expected}`);
}

test('a turn starts and ends exactly on the still views', () => {
  assert.equal(TURN_SECONDS, 0.3);
  for (const { from, to, label } of TURNS) {
    for (const target of TARGETS) {
      const [start, end] = [from, to].map((view) => placeCamera(view, target));
      for (const t of [0, -0.1]) assert.deepEqual(turnCamera(start, end, t), start, label);
      for (const t of [1, 1.2]) assert.deepEqual(turnCamera(start, end, t), end, label);
    }
  }
});

test('the azimuth goes the short way round', () => {
  const azimuthAt = (from, to, t) => turnCamera(
    placeCamera(from, TARGETS[0]), placeCamera(to, TARGETS[0]), t,
  ).cameraView.azimuth;
  for (const { from, to, label } of TURNS) {
    const turned = SHARES.map((t) => {
      const azimuth = azimuthAt(from, to, t);
      assert.ok(azimuth >= 0 && azimuth < 360, `${label} at ${t}: ${azimuth}`);
      return ((azimuth - from.azimuth + 540) % 360) - 180; // -180 to 180
    });
    const direction = Math.sign(turned.at(-1));
    assertNear(Math.abs(turned.at(-1)), 45, 1e-9, label);
    for (let i = 1; i < turned.length; i++) {
      assert.ok((turned[i] - turned[i - 1]) * direction > 0, `${label} step ${i}`);
    }
  }
  assertNear(azimuthAt(VIEWS[7], VIEWS[0], 0.5), 337.5, 1e-9, '315 to 0');
  assertNear(azimuthAt(VIEWS[0], VIEWS[7], 0.5), 337.5, 1e-9, '0 to 315');
});

test('everything in the camera moves together', () => {
  const [start, end] = [VIEWS[0], VIEWS[1]].map((view) => placeCamera(view, TARGETS[1]));
  for (const done of [0.25, 0.5, 0.75]) {
    const { cameraView, cropOffset } = turnCamera(start, end, done);
    const blend = (a, b) => a + (b - a) * done;
    for (const key of ['azimuth', 'elevation', 'stretchWidth', 'stretchHeight']) {
      assertNear(
        cameraView[key], blend(start.cameraView[key], end.cameraView[key]), 1e-9, `${key} at ${done}`,
      );
    }
    for (const i of [0, 1, 2]) {
      const expected = blend(start.cameraView.center[i], end.cameraView.center[i]);
      assertNear(cameraView.center[i], expected, 1e-6, `center ${i} at ${done}`);
    }
    for (const axis of ['x', 'y']) {
      assertNear(
        cropOffset[axis], blend(start.cropOffset[axis], end.cropOffset[axis]), 1e-9, `${axis} at ${done}`,
      );
    }
  }
});

test('only neighbouring views can be joined by a turn', () => {
  VIEWS.forEach((from, i) => {
    for (const step of [0, 2, 3, 4, 5, 6]) {
      const [start, end] = [from, VIEWS[(i + step) % 8]].map((view) => placeCamera(view, TARGETS[0]));
      assert.throws(() => turnCamera(start, end, 0.5), /views must be 45 degrees apart/);
    }
  });
});

test('a followed hero stays on the same screen pixel through a turn', () => {
  for (const { from, to, label } of TURNS) {
    for (const [x, , z] of TARGETS) {
      for (const y of [0, 36]) {
        const hero = { sprite: 'hero', x, y, z, facing: 90 };
        const [start, end] = [from, to].map((view) => followCamera(view, hero, manifest));
        for (const t of SHARES) {
          const picture = spritePicture(manifest, hero, (t < 0.5 ? from : to).azimuth);
          const turned = turnCamera(start, end, t);
          const { cameraView, cropOffset } = aimAtObject(turned.cameraView, hero, picture);
          const origin = spriteOrigin(cameraView, hero, picture);
          assert.deepEqual([
            origin.x + picture.width / 2 - CROP_ORIGIN_X - cropOffset.x,
            origin.y + picture.height - CROP_ORIGIN_Y - cropOffset.y,
          ], [SCREEN_WIDTH / 2, SCREEN_HEIGHT / 2 - y], `${label} at ${t}, from ${x},${z}`);
        }
      }
    }
  }
});

test('a free camera keeps its target in the middle through a turn', () => {
  for (const { from, to, label } of TURNS) {
    for (const target of TARGETS) {
      const [start, end] = [from, to].map((view) => placeCamera(view, target));
      for (const t of SHARES) {
        const [x, y] = inWindow(turnCamera(start, end, t), target[0], target[2]);
        assertNear(x, SCREEN_WIDTH / 2, 0.5, `${label} x at ${t}`);
        assertNear(y, SCREEN_HEIGHT / 2, 0.5, `${label} y at ${t}`);
      }
    }
  }
});

test('nothing jumps during a turn', () => {
  const STEPS = 300;
  // One step's arc for a point 6 tiles away, in art pixels. A little is added for
  // the centre and the stretch, which change too.
  const arc = 6 * 14 * (Math.PI / 4) / STEPS + 0.03;
  for (const { from, to, label } of TURNS) {
    for (const [x, , z] of TARGETS) {
      const hero = { sprite: 'hero', x, y: 0, z, facing: 90 };
      const picture = spritePicture(manifest, hero, 0);
      const free = [from, to].map((view) => placeCamera(view, [x, 0, z]));
      const following = [from, to].map((view) => followCamera(view, hero, manifest));
      const cases = [
        [arc, (t) => turnCamera(...free, t)],
        // Where the hero is drawn may round to the next pixel.
        [arc + 1, (t) => aimAtObject(turnCamera(...following, t).cameraView, hero, picture)],
      ];
      for (const [limit, placedAt] of cases) {
        for (const [dx, dz] of [[6, 0], [0, 6], [-6, 0], [0, -6]]) {
          let last = null;
          for (let step = 0; step <= STEPS; step++) {
            const at = inWindow(placedAt(step / STEPS), x + dx, z + dz);
            if (last) {
              assertNear(at[0], last[0], limit, `${label} x step ${step}`);
              assertNear(at[1], last[1], limit, `${label} y step ${step}`);
            }
            last = at;
          }
        }
      }
    }
  }
});

// --- which view --------------------------------------------------------

const press = (heading, ...steps) => steps.reduce(pressTurn, heading);

test('a press turns to the neighbouring view', () => {
  for (let viewIndex = 0; viewIndex < 8; viewIndex++) {
    for (const [step, after] of [[1, (viewIndex + 1) % 8], [-1, (viewIndex + 7) % 8]]) {
      const pressed = pressTurn(stillAt(viewIndex), step);
      assert.deepEqual(pressed, { viewIndex, step, done: 0, speed: 0, next: 0 });
      const halfway = advanceTurn(pressed, TURN_SECONDS / 2);
      assert.deepEqual([halfway.viewIndex, halfway.step], [viewIndex, step]);
      assertNear(halfway.done, 0.5, 0.01, 'halfway');
      assert.deepEqual(advanceTurn(halfway, TURN_SECONDS / 2 + 0.005), stillAt(after));
    }
  }
});

test('a still view stays as it is, and nothing passed in changes', () => {
  assert.deepEqual(advanceTurn(stillAt(3), 10), stillAt(3));
  const turning = Object.freeze(
    advanceTurn(pressTurn(stillAt(3), 1), 0.1),
  );
  for (const heading of [Object.freeze(stillAt(3)), turning]) {
    pressTurn(heading, -1);
    advanceTurn(heading, 0.1);
    advanceTurn(heading, 10);
  }
});

test('one press is remembered during a turn, and the latest wins', () => {
  const finish = (heading) => advanceTurn(heading, 10);
  assert.deepEqual(press(stillAt(0), 1, 1), {
    viewIndex: 0, step: 1, done: 0, speed: 0, next: 1,
  });
  assert.deepEqual(finish(press(stillAt(0), 1, 1)), stillAt(2));
  assert.deepEqual(finish(press(stillAt(0), 1, 1, 1)), stillAt(2));
  assert.deepEqual(finish(press(stillAt(0), 1, -1)), stillAt(0));
  assert.deepEqual(finish(press(stillAt(0), 1, 1, -1)), stillAt(0));

  // The remembered press has been used up once its turn starts.
  const second = advanceTurn(press(stillAt(0), 1, 1), 0.35);
  assert.deepEqual([second.viewIndex, second.step, second.next], [1, 1, 0]);
});

test('turns take the same time at any frame rate', () => {
  // Without braking in between, twice as far takes only √2 times as long.
  for (const [presses, expected] of [[[1], 0.3], [[1, 1], 0.3 * Math.SQRT2], [[1, -1], 0.6]]) {
    for (const frame of [1 / 60, 1 / 144, 0.1]) {
      let heading = press(stillAt(0), ...presses);
      let seconds = 0;
      while (heading.step !== 0) {
        heading = advanceTurn(heading, frame);
        seconds += frame;
        assert.ok(seconds < 1, 'never ends');
      }
      // It ends in the first frame after the expected time, give or take 5 ms.
      assert.ok(
        seconds > expected - 0.005 && seconds < expected + frame + 0.005,
        `${presses}: ${seconds} s in frames of ${frame} s`,
      );
    }
  }
  assert.deepEqual(advanceTurn(press(stillAt(0), 1, 1), 5), stillAt(2));
});

// The view's position and speed every millisecond, in views from the start. The
// second press comes after some seconds.
function doubleTap(secondPress) {
  let heading = pressTurn(stillAt(0), 1);
  const path = [];
  for (let ms = 0; heading.step !== 0; ms++) {
    if (ms === Math.round(secondPress * 1000)) heading = pressTurn(heading, 1);
    heading = advanceTurn(heading, 0.001);
    path.push({ position: heading.viewIndex + heading.done, speed: heading.speed });
  }
  assert.equal(heading.viewIndex, 2);
  return path;
}

test('a double tap goes through the middle view without stopping', () => {
  // Tapped in time, it still speeds up until it reaches the middle view.
  const early = doubleTap(0.1).filter(({ position }) => position < 0.95);
  for (let i = 1; i < early.length; i++) {
    assert.ok(early[i].speed > early[i - 1].speed, `slows down at ${early[i].position}`);
  }
  // Tapped while braking, it speeds up again at once.
  const late = doubleTap(0.25);
  assert.ok(late[249].speed < late[200].speed, 'was braking');
  assert.ok(late[255].speed > late[249].speed, 'speeds up again');
  assert.ok(Math.min(...late.slice(250, 300).map(({ speed }) => speed)) > 1, 'never stops');
});

test('two turns sweep from one view through the next', () => {
  const placed = VIEWS.map((view) => placeCamera(view, TARGETS[2]));
  let heading = press(stillAt(0), 1, 1);
  let last = 0;
  let closest = Infinity; // to the view between, in degrees
  let camera;
  while (heading.step !== 0) {
    heading = advanceTurn(heading, 1 / 60);
    const { viewIndex, step, done } = heading;
    camera = step === 0 ? placed[viewIndex] : turnCamera(
      placed[viewIndex], placed[neighbour(viewIndex, step)], done,
    );
    const { azimuth } = camera.cameraView;
    assert.ok(azimuth >= last, `${azimuth} after ${last}`);
    closest = Math.min(closest, Math.abs(azimuth - 45));
    last = azimuth;
  }
  assert.ok(closest < 5, `${closest} degrees from NE`);
  assert.deepEqual(camera, placed[2]);
});

// --- which pixels ------------------------------------------------------

test('every pixel switches once, spread evenly over a turn', () => {
  const block = Array.from({ length: 16 }, (_, i) => [i % 4, Math.floor(i / 4)]);
  const switchedAt = (done) => block.map(([x, y]) => hasSwitched(x, y, done));
  assert.ok(switchedAt(0).every((switched) => !switched));
  assert.ok(switchedAt(1).every((switched) => switched));
  assert.equal(switchedAt(0.5).filter(Boolean).length, 8);

  let last = switchedAt(0);
  for (let i = 1; i <= 320; i++) {
    const now = switchedAt(i / 320);
    assert.ok(now.every((switched, j) => switched || !last[j]), `switched back at ${i / 320}`);
    const changed = now.filter((switched, j) => switched !== last[j]).length;
    assert.ok(changed <= 1, `${changed} switched together at ${i / 320}`);
    last = now;
  }

  for (const done of [0.2, 0.5, 0.7]) {
    for (const [x, y] of block) {
      for (const [dx, dy] of [[4, 0], [0, 4], [176, 144]]) {
        assert.equal(hasSwitched(x + dx, y + dy, done), hasSwitched(x, y, done));
      }
    }
  }
});
