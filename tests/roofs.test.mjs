// Tests for the roof geometry. Run with: node --test tests/roofs.test.mjs

import test from 'node:test';
import assert from 'node:assert/strict';

import {
  BUFFER_WIDTH, BUFFER_HEIGHT, VIEWS, createCamera, placeCamera,
} from '../www/projection.mjs';
import {
  isOnGable, isOnSlope, nearestRoofTexel, roofCell, roofCellTransform, roofCells, roofInstances,
  roofOrigin,
} from '../www/roofs.mjs';
import { ROOF_CELLS, roofNames } from '../www/tiles.mjs';
import { turnCamera } from '../www/turning.mjs';
import { LEVEL_HEIGHT, WALL_FACES, wallCell, wallCellTransform } from '../www/walls.mjs';
import { PATTERNS, ROOF_PATTERNS, WALL_PATTERNS, buildTileset } from '../tools/tileset.mjs';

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
  return Object.assign(projectorFor(placeCamera(view, target).cameraView), { target });
}

function projectorFor(cameraView) {
  const C = createCamera(cameraView);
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

// --- drawing -----------------------------------------------------------

test('isOnSlope marks the texels that the camera shows', () => {
  for (const { uphill, cell, place: [x, z, level], project, view, label } of seenSlopes()) {
    const { cameraView } = placeCamera(view, project.target);
    const origin = roofOrigin(cameraView, { x, z, level, uphill }, cell);
    const { covers } = onScreen(project, slopeQuad(uphill, x, z, level));
    const { width, height } = roofCellTransform(cell);
    // A texel around the cell too, which is never on the slope.
    for (let row = -1; row <= height; row++) {
      for (let column = -1; column <= width; column++) {
        const shown = covers(Math.round(origin.x) + column, Math.round(origin.y) + row);
        assert.equal(isOnSlope(cell, column, row), shown, `${label}, texel ${column},${row}`);
      }
    }
  }
});

test('a gable is the half of a wall cell below its slanted cut', () => {
  for (const cell of ['front', 'left', 'right']) {
    const m = wallCellTransform(cell);
    const counts = { left: new Array(m.width).fill(0), right: new Array(m.width).fill(0) };
    for (let row = 0; row < m.height; row++) {
      for (let column = 0; column < m.width; column++) {
        const s = (column + 0.5) / m.width;
        const t = (row + 0.5 - m.offsetY - m.m10 * s) / m.m11;
        const isFilled = t > 0 && t < 1;
        const [left, right] = ['left', 'right'].map((tall) => isOnGable(cell, tall, column, row));
        if (!isFilled) {
          assert.ok(!left && !right, `${cell} ${column},${row} is empty`);
          continue;
        }
        // Below the cut from the tall side's top to the other side's bottom.
        const [belowLeft, belowRight] = [t - s, t - (1 - s)];
        assert.ok(Math.min(Math.abs(belowLeft), Math.abs(belowRight)) > 0.003, `${cell} tie`);
        assert.equal(left, belowLeft > 0, `${cell} left ${column},${row}`);
        assert.equal(right, belowRight > 0, `${cell} right ${column},${row}`);
        if (left) counts.left[column]++;
        if (right) counts.right[column]++;
      }
    }
    for (const tall of ['left', 'right']) {
      const total = counts[tall].reduce((sum, count) => sum + count, 0);
      assert.equal(total, m.width * m.m11 / 2, `${cell} ${tall}`);
    }
    for (let column = 1; column < m.width; column++) {
      assert.ok(counts.left[column] <= counts.left[column - 1], `${cell} left ${column}`);
      assert.ok(counts.right[column] >= counts.right[column - 1], `${cell} right ${column}`);
    }
  }
});

test('roof cells start on whole pixels when the camera is snapped', () => {
  for (const { uphill, cell, place: [x, z, level], project, view, label } of seenSlopes()) {
    const { cameraView } = placeCamera(view, project.target);
    const origin = roofOrigin(cameraView, { x, z, level, uphill }, cell);
    const { offsetX, offsetY } = roofCellTransform(cell);
    const corner = project(slopeQuad(uphill, x, z, level).corner);
    [origin.x + offsetX, origin.y + offsetY].forEach((value, i) => {
      assert.ok(Math.abs(value - corner[i]) < 1e-3, `${label}: ${value}, not ${corner[i]}`);
    });
    for (const value of [origin.x, origin.y]) {
      assert.ok(Math.abs(value - Math.round(value)) < 1e-3, `${label}: ${value}`);
    }
  }
});

const { manifest } = buildTileset(
  'basic', PATTERNS, WALL_PATTERNS, {}, { slate: ROOF_PATTERNS.slate, thatch: () => [1, 2, 3] },
);
const names = roofNames(manifest);

test('roofInstances and roofCells pack what the GPU reads', () => {
  const at = { x: 3, z: 4, level: 1 };
  const instances = roofInstances([
    { ...at, uphill: '+x', roof: 'slate' }, { ...at, uphill: '-z', roof: 'thatch' },
  ], names);
  const top = Math.fround(2 * LEVEL_HEIGHT);
  assert.ok(instances instanceof Float32Array);
  assert.deepEqual([...instances], [4, top, 4, 0, 1, 0, 3, top, 4, 1, 0, 7]);
  assert.throws(
    () => roofInstances([{ ...at, uphill: '+x', roof: 'hay' }], names), /unknown roof: hay/,
  );

  VIEWS.forEach(({ azimuth }, i) => {
    const alone = roofCells(manifest, names, azimuth);
    assert.equal(alone.length, 2 * 4 * 12);
    for (const step of [0, 1, 7]) {
      const other = VIEWS[(i + step) % 8].azimuth;
      const cells = roofCells(manifest, names, azimuth, other);
      names.forEach((name, number) => DIRECTIONS.forEach((uphill, j) => {
        const found = [...cells.subarray((number * 4 + j) * 12, (number * 4 + j + 1) * 12)];
        const cell = roofCell(uphill, azimuth) ?? roofCell(uphill, other);
        const label = `${name} ${uphill} ${azimuth} ${other}`;
        if (cell === null) {
          assert.deepEqual(found, new Array(12).fill(0), label);
          return;
        }
        const m = roofCellTransform(cell);
        const rect = manifest.roofs[name][cell];
        assert.deepEqual(found, [
          m.m00, m.m01, m.m10, m.m11, m.offsetX, m.offsetY, m.width, m.height,
          rect.x / 82, rect.y / 42, (rect.x + rect.width) / 82, (rect.y + rect.height) / 42,
        ].map(Math.fround), label);
      }));
    }
  });
  assert.equal(ROOF_CELLS.length, 5);
});

test('visible slopes and gables wind counter-clockwise', () => {
  const windsForward = (project, { corner, a, b }, points) => {
    const [p, q, o] = points.map(([s, t]) => project(add(add(corner, a, s), b, t)));
    // y is down, so counter-clockwise on screen is negative here.
    return (q[0] - p[0]) * (o[1] - p[1]) - (q[1] - p[1]) * (o[0] - p[0]) < -1e-3;
  };
  for (const view of VIEWS) {
    const project = projector(view, TARGETS[0]);
    for (const side of DIRECTIONS) {
      const label = `${view.azimuth} ${side}`;
      const slope = windsForward(project, slopeQuad(side, 3, 4, 0), [[0, 1], [1, 1], [1, 0]]);
      assert.equal(slope, roofCell(side, view.azimuth) !== null, `slope ${label}`);
      for (const top of [[0, 0], [1, 0]]) { // tall on the left, then on the right
        const gable = windsForward(project, wallQuad(side, 3, 4, 0), [[0, 1], [1, 1], top]);
        assert.equal(gable, wallCell(side, view.azimuth) !== null, `gable ${label} ${top}`);
      }
    }
  }
});

// --- turning -----------------------------------------------------------

test('nearestRoofTexel stays inside the cell', () => {
  for (const cell of ROOF_CELLS) {
    const { width, height } = roofCellTransform(cell);
    for (let x = -2; x <= width + 2; x += 0.25) {
      for (let y = -2; y <= height + 2; y += 0.25) {
        const found = nearestRoofTexel(cell, x, y);
        const label = `${cell} ${x},${y}`;
        assert.ok(found.x > 0 && found.x < width && found.x % 1 === 0.5, `${label}: ${found.x}`);
        assert.ok(found.y > 0 && found.y < height && found.y % 1 === 0.5, `${label}: ${found.y}`);
        if (x >= 0 && x < width && y >= 0 && y < height) {
          assert.deepEqual(found, { x: Math.floor(x) + 0.5, y: Math.floor(y) + 0.5 }, label);
        }
      }
    }
  }
});

test('a slope that shows during a turn is seen from one of the two views', () => {
  let seen = 0;
  VIEWS.forEach((from, i) => {
    for (const to of [VIEWS[(i + 1) % 8], VIEWS[(i + 7) % 8]]) {
      const [start, end] = [from, to].map((view) => placeCamera(view, TARGETS[0]));
      for (let step = 1; step <= 20; step++) {
        const project = projectorFor(turnCamera(start, end, step / 21).cameraView);
        for (const uphill of DIRECTIONS) {
          if (onScreen(project, slopeQuad(uphill, 3, 3, 0)) === null) continue;
          seen++;
          const cell = roofCell(uphill, from.azimuth) ?? roofCell(uphill, to.azimuth);
          assert.notEqual(cell, null, `${uphill}, ${from.azimuth} to ${to.azimuth}, ${step}`);
        }
      }
    }
  });
  assert.ok(seen > 700, `${seen}`);
});
