// Tests for turning between views. Run with: node --test tests/turning.test.mjs

import test from 'node:test';
import assert from 'node:assert/strict';

import { PATTERNS, SPRITES, WALL_PATTERNS, buildTileset } from '../tools/tileset.mjs';
import {
  CROP_ORIGIN_X, CROP_ORIGIN_Y, SCREEN_WIDTH, SCREEN_HEIGHT, VIEWS, placeCamera,
} from '../www/projection.mjs';
import {
  aimAtObject, followCamera, projectFeet, spriteOrigin, spritePicture,
} from '../www/sprites.mjs';
import { TURN_SECONDS, turnCamera } from '../www/turning.mjs';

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

test('everything eases together', () => {
  const [start, end] = [VIEWS[0], VIEWS[1]].map((view) => placeCamera(view, TARGETS[1]));
  for (const [t, done] of [[0.25, 0.15625], [0.5, 0.5], [0.75, 0.84375]]) {
    const { cameraView, cropOffset } = turnCamera(start, end, t);
    const blend = (a, b) => a + (b - a) * done;
    for (const key of ['azimuth', 'elevation', 'stretchWidth', 'stretchHeight']) {
      assertNear(
        cameraView[key], blend(start.cameraView[key], end.cameraView[key]), 1e-9, `${key} at ${t}`,
      );
    }
    for (const i of [0, 1, 2]) {
      const expected = blend(start.cameraView.center[i], end.cameraView.center[i]);
      assertNear(cameraView.center[i], expected, 1e-6, `center ${i} at ${t}`);
    }
    for (const axis of ['x', 'y']) {
      assertNear(
        cropOffset[axis], blend(start.cropOffset[axis], end.cropOffset[axis]), 1e-9, `${axis} at ${t}`,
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
  // The fastest step of the easing, for a point 6 tiles away, in art pixels.
  // A little is added for the centre and the stretch, which ease too.
  const arc = 6 * 14 * (Math.PI / 4) * 1.5 / STEPS + 0.03;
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
