// Tests for the roof geometry. Run with: node --test tests/roofs.test.mjs

import test from 'node:test';
import assert from 'node:assert/strict';

import {
  BUFFER_WIDTH, BUFFER_HEIGHT, VIEWS, createCamera, placeCamera,
} from '../www/projection.mjs';
import { roofCell, roofCellTransform } from '../www/roofs.mjs';
import { LEVEL_HEIGHT, WALL_FACES } from '../www/walls.mjs';

const OPPOSITE = { '+x': '-x', '-x': '+x', '+z': '-z', '-z': '+z' };
const DIRECTIONS = Object.keys(OPPOSITE);
const TARGETS = [[4, 0, 4], [3.93, 0, 4.21]];
// Tiles as [x, z, level].
const PLACES = [[3, 3, 0], [3, 4, 0], [4, 3, 1], [5, 2, 1], [2, 5, 2]];

const add = (a, b, scale = 1) => a.map((v, i) => v + b[i] * scale);

// A quad is a corner and two edges, a and b. For a slope, a runs along the ridge
// (s) and b runs down from it (t), as seen from the low side.
function slopeQuad(uphill, x, z, level) {
  const [nx, nz] = WALL_FACES[uphill].normal;
  const low = WALL_FACES[OPPOSITE[uphill]];
  return {
    corner: [x + low.origin[0] + nx, (level + 1) * LEVEL_HEIGHT, z + low.origin[1] + nz],
    a: [low.right[0], 0, low.right[1]],
    b: [-nx, -LEVEL_HEIGHT, -nz],
  };
}

function wallQuad(face, x, z, level) {
  const { origin, right } = WALL_FACES[face];
  return {
    corner: [x + origin[0], (level + 1) * LEVEL_HEIGHT, z + origin[1]],
    a: [right[0], 0, right[1]],
    b: [0, -LEVEL_HEIGHT, 0],
  };
}

// World [x, y, z] to buffer pixels [x, y], y down, through the real camera.
function projector(view, target) {
  const C = createCamera(placeCamera(view, target).cameraView);
  return ([x, y, z]) => [
    (C[0] * x + C[4] * y + C[8] * z + C[12] + 1) / 2 * BUFFER_WIDTH,
    (1 - (C[1] * x + C[5] * y + C[9] * z + C[13])) / 2 * BUFFER_HEIGHT,
  ];
}

// Which pixel centres a quad covers. null if it faces away or is edge-on.
function onScreen(project, { corner, a, b }) {
  const o = project(corner);
  const [p, q] = [a, b].map((edge) => {
    const end = project(add(corner, edge));
    return [end[0] - o[0], end[1] - o[1]];
  });
  const det = p[0] * q[1] - q[0] * p[1];
  if (det < 1e-3) return null;
  const at = (x, y) => {
    const [dx, dy] = [x + 0.5 - o[0], y + 0.5 - o[1]];
    return [(q[1] * dx - q[0] * dy) / det, (p[0] * dy - p[1] * dx) / det];
  };
  const covers = (x, y) => at(x, y).every((v) => v > 0 && v < 1);
  const pixels = [];
  for (let y = Math.floor(o[1]) - 30; y < o[1] + 30; y++) {
    for (let x = Math.floor(o[0]) - 30; x < o[0] + 30; x++) if (covers(x, y)) pixels.push([x, y]);
  }
  return { o, at, covers, pixels };
}

test('roofCell picks a cell in five views and none in three', () => {
  // In view N, +x is up the screen and +z is to the right.
  const turned = ['up', 'upLeft', 'left', null, null, null, 'right', 'upRight'];
  const start = { '+x': 0, '+z': 2, '-x': 4, '-z': 6 };
  for (const uphill of DIRECTIONS) {
    VIEWS.forEach(({ azimuth }, i) => {
      const expected = turned[(i - start[uphill] + 8) % 8];
      assert.equal(roofCell(uphill, azimuth), expected, `${uphill} at ${azimuth}`);
      for (const target of TARGETS) {
        const seen = onScreen(projector(VIEWS[i], target), slopeQuad(uphill, 3, 3, 0));
        assert.equal(seen !== null, expected !== null, `${uphill} at ${azimuth} on screen`);
      }
    });
  }
  assert.throws(() => roofCell('up', 0), /unknown slope direction: up/);
});

// Every slope that can be seen, in every view, at a few places.
function* seenSlopes() {
  for (const uphill of DIRECTIONS) {
    for (const view of VIEWS) {
      const cell = roofCell(uphill, view.azimuth);
      if (cell === null) continue;
      for (const target of TARGETS) {
        for (const place of PLACES) {
          yield {
            uphill, view, cell, place, project: projector(view, target),
            label: `${uphill} at ${view.azimuth}, tile ${place}, target ${target}`,
          };
        }
      }
    }
  }
}

test('roofCellTransform follows the camera, apart from a whole-pixel shift', () => {
  for (const { uphill, cell, place, project, label } of seenSlopes()) {
    const m = roofCellTransform(cell);
    const { corner, a, b } = slopeQuad(uphill, ...place);
    let shift = null;
    for (const s of [0, 0.3, 1]) {
      for (const t of [0, 0.6, 1]) {
        const [x, y] = project(add(add(corner, a, s), b, t));
        const now = [
          x - (m.m00 * s + m.m01 * t + m.offsetX), y - (m.m10 * s + m.m11 * t + m.offsetY),
        ];
        shift ??= now.map(Math.round);
        now.forEach((v, i) => assert.ok(Math.abs(v - shift[i]) < 1e-3, `${label}: ${now}`));
      }
    }
  }
  assert.throws(() => roofCellTransform('down'), /unknown roof cell: down/);
});

test('every slope tile covers the same pixels, one texel each', () => {
  const sizes = { up: 266, left: 98, right: 98, upLeft: 220, upRight: 220 };
  const shapes = {};
  for (const { uphill, cell, place, project, label } of seenSlopes()) {
    const m = roofCellTransform(cell);
    const { at, pixels } = onScreen(project, slopeQuad(uphill, ...place));
    assert.equal(pixels.length, sizes[cell], label);

    let shift = null;
    const texels = new Set();
    for (const [x, y] of pixels) {
      const [s, t] = at(x, y);
      const column = m.m00 * s + m.m01 * t + m.offsetX;
      const row = m.m10 * s + m.m11 * t + m.offsetY;
      // The pixel's centre is the texel's centre.
      const texel = [Math.floor(column), Math.floor(row)];
      assert.ok(Math.abs(column - texel[0] - 0.5) < 1e-2, `${label} column ${column}`);
      assert.ok(Math.abs(row - texel[1] - 0.5) < 1e-2, `${label} row ${row}`);
      assert.ok(texel[0] >= 0 && texel[0] < m.width && texel[1] >= 0 && texel[1] < m.height, label);
      const now = [x - texel[0], y - texel[1]];
      shift ??= now;
      assert.deepEqual(now, shift, label);
      texels.add(texel.join());
    }
    assert.equal(texels.size, pixels.length, label);
    const shape = [...texels].sort().join(' ');
    shapes[cell] ??= shape;
    assert.equal(shape, shapes[cell], label);
  }
  assert.deepEqual(Object.keys(shapes).sort(), Object.keys(sizes).sort());
});

test('slopes share their edges exactly with their neighbours', () => {
  const checked = {};
  for (const { uphill, place: [x, z, level], project, label } of seenSlopes()) {
    const [nx, nz] = WALL_FACES[uphill].normal;
    const { corner, a, b } = slopeQuad(uphill, x, z, level);
    const slope = onScreen(project, slopeQuad(uphill, x, z, level));
    // Each neighbour, with the two ends of the edge it shares.
    const ridge = [corner, add(corner, a)];
    const lowEdge = [add(corner, b), add(add(corner, b), a)];
    const side = [add(corner, a), add(add(corner, a), b)];
    const neighbours = {
      above: [slopeQuad(uphill, x + nx, z + nz, level + 1), ridge],
      opposite: [slopeQuad(OPPOSITE[uphill], x + nx, z + nz, level), ridge],
      along: [slopeQuad(uphill, x + a[0], z + a[2], level), side],
      wall: [wallQuad(OPPOSITE[uphill], x, z, level - 1), lowEdge],
    };
    for (const [name, [quad, edge]] of Object.entries(neighbours)) {
      const other = onScreen(project, quad);
      if (other === null) continue;
      checked[name] = (checked[name] ?? 0) + 1;
      const [[x0, y0], [x1, y1]] = edge.map(project);
      const length = Math.hypot(x1 - x0, y1 - y0);
      // Pixel centres within 0.7 px of the edge, away from its ends.
      for (let py = Math.floor(Math.min(y0, y1)) - 1; py <= Math.max(y0, y1) + 1; py++) {
        for (let px = Math.floor(Math.min(x0, x1)) - 1; px <= Math.max(x0, x1) + 1; px++) {
          const [dx, dy] = [px + 0.5 - x0, py + 0.5 - y0];
          const alongEdge = (dx * (x1 - x0) + dy * (y1 - y0)) / length;
          const distance = Math.abs(dx * (y1 - y0) - dy * (x1 - x0)) / length;
          if (distance > 0.7 || alongEdge < 1 || alongEdge > length - 1) continue;
          const owners = Number(slope.covers(px, py)) + Number(other.covers(px, py));
          assert.equal(owners, 1, `${label}, ${name}, pixel ${px},${py}`);
        }
      }
    }
  }
  assert.deepEqual(Object.keys(checked).sort(), ['above', 'along', 'opposite', 'wall']);
});
