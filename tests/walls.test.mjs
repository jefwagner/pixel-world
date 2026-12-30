// Tests for the wall geometry. Run with: node --test tests/walls.test.mjs

import test from 'node:test';
import assert from 'node:assert/strict';

import { PATTERNS, WALL_PATTERNS, buildTileset } from '../tools/tileset.mjs';
import {
  BUFFER_WIDTH, BUFFER_HEIGHT, VIEWS, createCamera, placeCamera,
} from '../www/projection.mjs';
import { viewNameForAzimuth, wallNames } from '../www/tiles.mjs';
import {
  LEVEL_HEIGHT, WALL_FACES, WALL_HEIGHT, WALL_INSTANCE_FLOATS,
  nearestWallTexel, wallCell, wallCells, wallCellTransform, wallInstances,
} from '../www/walls.mjs';

const FACES = ['+x', '-x', '+z', '-z'];
const CELLS = ['front', 'left', 'right'];
const TARGETS = [[4, 0, 4], [3.93, 0, 4.21]];

// World [x, y, z] to buffer pixels [x, y], y down, through the real camera.
function projector(view, target) {
  const C = createCamera(placeCamera(view, target).cameraView);
  return ([x, y, z]) => [
    (C[0] * x + C[4] * y + C[8] * z + C[12] + 1) / 2 * BUFFER_WIDTH,
    (1 - (C[1] * x + C[5] * y + C[9] * z + C[13])) / 2 * BUFFER_HEIGHT,
  ];
}

// A point on the wall of block (3, 4): s left to right from outside, t down.
function wallPoint(face, level, s, t) {
  const { origin, right } = WALL_FACES[face];
  return [
    3 + origin[0] + s * right[0],
    (level + 1 - t) * LEVEL_HEIGHT,
    4 + origin[1] + s * right[1],
  ];
}

function invert(transform, x, y) {
  const { m00, m01, m10, m11, offsetX, offsetY } = transform;
  const dx = x - offsetX;
  const dy = y - offsetY;
  const det = m00 * m11 - m01 * m10;
  return [(m11 * dx - m01 * dy) / det, (m00 * dy - m10 * dx) / det];
}

// The rows a cell covers in each column, by texel centre.
function columnRows(cell) {
  const transform = wallCellTransform(cell);
  return Array.from({ length: transform.width }, (_, x) => {
    const rows = [];
    for (let y = 0; y < transform.height; y++) {
      const [s, t] = invert(transform, x + 0.5, y + 0.5);
      if (s > 0 && s < 1 && t > 0 && t < 1) rows.push(y);
    }
    return rows;
  });
}

// Top-left of a wall's cell in the buffer, in pixels. The cell of a slanted
// wall starts half a pixel below its highest corner.
function cellCorner(project, face, level, cell) {
  const left = project(wallPoint(face, level, 0, 0));
  const right = project(wallPoint(face, level, 1, 0));
  return [left[0], Math.min(left[1], right[1]) + (cell === 'front' ? 0 : 0.5)];
}

function* visibleWalls() {
  for (const target of TARGETS) {
    for (const view of VIEWS) {
      const project = projector(view, target);
      for (const face of FACES) {
        const cell = wallCell(face, view.azimuth);
        if (cell === null) continue;
        for (const level of [0, 1]) {
          const label = `${viewNameForAzimuth(view.azimuth)} ${face} level ${level} at ${target}`;
          yield { project, face, level, cell, label };
        }
      }
    }
  }
}

const assertNear = (actual, expected, message) => assert.ok(
  Math.abs(actual - expected) < 1e-3, `${message}: ${actual}, not ${expected}`,
);

test('one level is 12 pixels tall in all eight views', () => {
  assert.equal(WALL_HEIGHT, 12);
  for (const view of VIEWS) {
    const project = projector(view, TARGETS[0]);
    const bottom = project([0, 0, 0]);
    const top = project([0, LEVEL_HEIGHT, 0]);
    assertNear(top[0], bottom[0], `${view.azimuth} x`);
    assertNear(bottom[1] - top[1], 12, `${view.azimuth} height`);
  }
});

test('the faces run left to right as seen from outside', () => {
  assert.deepEqual(Object.keys(WALL_FACES).sort(), [...FACES].sort());
  for (const [face, { normal, origin, right }] of Object.entries(WALL_FACES)) {
    const [nx, nz] = normal;
    assert.deepEqual(right.map((v) => v + 0), [nz + 0, -nx + 0], face);

    // Both top corners are on the side of the block that the wall faces.
    const side = (point) => (point[0] - 0.5) * nx + (point[1] - 0.5) * nz;
    assert.equal(side(origin), 0.5, face);
    assert.equal(side([origin[0] + right[0], origin[1] + right[1]]), 0.5, face);
  }
});

test('wallCell gives the visible walls of each view', () => {
  const expected = {
    N:  { '-x': 'front' },
    NE: { '-x': 'right', '-z': 'left' },
    E:  { '-z': 'front' },
    SE: { '+x': 'left', '-z': 'right' },
    S:  { '+x': 'front' },
    SW: { '+x': 'right', '+z': 'left' },
    W:  { '+z': 'front' },
    NW: { '-x': 'left', '+z': 'right' },
  };
  for (const { azimuth } of VIEWS) {
    const viewName = viewNameForAzimuth(azimuth);
    for (const face of FACES) {
      assert.equal(
        wallCell(face, azimuth), expected[viewName][face] ?? null, `${viewName} ${face}`,
      );
    }
  }
});

test('wallCell agrees with the camera', () => {
  for (const view of VIEWS) {
    const project = projector(view, TARGETS[0]);
    for (const face of FACES) {
      const corner = project(wallPoint(face, 0, 0, 0));
      const along = project(wallPoint(face, 0, 1, 0)).map((v, i) => v - corner[i]);

      // Seen from outside, a wall runs to the right on screen.
      let cell = null;
      if (along[0] > 0.5) {
        cell = Math.abs(along[1]) < 0.5 ? 'front' : along[1] > 0 ? 'left' : 'right';
      }
      assert.equal(wallCell(face, view.azimuth), cell, `${view.azimuth} ${face}`);
    }
  }
});

test('wallCellTransform gives the derived transforms', () => {
  assert.deepEqual(wallCellTransform('front'), {
    m00: 14, m01: 0, m10: 0, m11: 12, offsetX: 0, offsetY: 0, width: 14, height: 12,
  });
  assert.deepEqual(wallCellTransform('left'), {
    m00: 10, m01: 0, m10: 5, m11: 12, offsetX: 0, offsetY: -0.5, width: 10, height: 16,
  });
  assert.deepEqual(wallCellTransform('right'), {
    m00: 10, m01: 0, m10: -5, m11: 12, offsetX: 0, offsetY: 4.5, width: 10, height: 16,
  });
  assert.throws(() => wallCellTransform('back'), /unknown wall cell/);
  assert.throws(() => wallCell('up', 0), /unknown wall face/);
});

test('every column of a wall cell holds 12 texels', () => {
  const tops = {
    front: new Array(14).fill(0),
    left: [0, 0, 1, 1, 2, 2, 3, 3, 4, 4],
    right: [4, 4, 3, 3, 2, 2, 1, 1, 0, 0],
  };
  for (const cell of CELLS) {
    assert.deepEqual(
      columnRows(cell),
      tops[cell].map((top) => Array.from({ length: 12 }, (_, i) => top + i)),
      cell,
    );
  }
});

test('wall cells start on whole pixels when the camera is snapped', () => {
  for (const { project, face, level, cell, label } of visibleWalls()) {
    for (const value of cellCorner(project, face, level, cell)) {
      assertNear(value, Math.round(value), label);
    }
  }
});

test('the wall transform agrees with the camera at every texel', () => {
  for (const { project, face, level, cell, label } of visibleWalls()) {
    const transform = wallCellTransform(cell);
    const [left, top] = cellCorner(project, face, level, cell);
    columnRows(cell).forEach((rows, x) => {
      for (const y of rows) {
        const [s, t] = invert(transform, x + 0.5, y + 0.5);
        const [px, py] = project(wallPoint(face, level, s, t));
        assertNear(px - left, x + 0.5, `${label} ${x},${y} x`);
        assertNear(py - top, y + 0.5, `${label} ${x},${y} y`);
      }
    });
  }
});

// --- GPU data ----------------------------------------------------------

const { manifest } = buildTileset('basic', PATTERNS, WALL_PATTERNS);
const names = wallNames(manifest);

test('wallInstances packs the corner, direction and cell index', () => {
  const at = { x: 3, z: 4, level: 0 };
  const instances = wallInstances([
    { ...at, face: '-z', wall: 'brick' },
    { ...at, face: '+x', wall: 'orientation' },
  ], names);
  const h = Math.fround(LEVEL_HEIGHT);
  assert.ok(instances instanceof Float32Array);
  assert.equal(WALL_INSTANCE_FLOATS, 6);
  assert.deepEqual([...instances], [4, h, 4, -1, 0, 3, 4, h, 5, 0, -1, 4]);
  assert.throws(() => wallInstances([{ ...at, face: '-z', wall: 'hay' }], names), /unknown wall: hay/);
});

test('wallCells holds every wall and direction for the view', () => {
  for (const { azimuth } of VIEWS) {
    const cells = wallCells(manifest, names, azimuth);
    assert.equal(cells.length, 96);
    FACES.forEach((face, i) => {
      const values = [...cells.subarray(i * 12, i * 12 + 12)];
      const isHidden = values.every((value) => value === 0);
      assert.equal(isHidden, wallCell(face, azimuth) === null, `${azimuth} ${face}`);
    });
  }
  // Brick, facing -z, in view NE: the left cell.
  assert.deepEqual(
    [...wallCells(manifest, names, 45).subarray(36, 48)],
    [10, 0, 5, 12, 0, -0.5, 10, 16, 14 / 34, 0, 24 / 34, 0.5].map(Math.fround),
  );
});

test('visible walls wind counter-clockwise, so culling hides the others', () => {
  for (const view of VIEWS) {
    const project = projector(view, TARGETS[0]);
    for (const face of FACES) {
      // Lower left, lower right, upper right, as in the wall quad's indices.
      const [a, b, c] = [[0, 1], [1, 1], [1, 0]].map(([s, t]) => project(wallPoint(face, 0, s, t)));
      // y is down, so counter-clockwise on screen is negative here.
      const area = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
      assert.equal(area < -1e-3, wallCell(face, view.azimuth) !== null, `${view.azimuth} ${face}`);
    }
  }
});

test('nearestWallTexel finds a filled texel in the nearest column', () => {
  const { manifest, sheets: { walls: sheet } } = buildTileset('basic', PATTERNS, WALL_PATTERNS);
  for (const cell of CELLS) {
    const rect = manifest.walls.brick[cell];
    const isFilled = (column, row) => (
      column >= 0 && column < rect.width && row >= 0 && row < rect.height
      && sheet.data[((rect.y + row) * sheet.width + rect.x + column) * 4 + 3] === 255
    );
    for (let row = -2; row < rect.height + 2; row++) {
      for (let column = -2; column < rect.width + 2; column++) {
        for (const [dx, dy] of [[0.01, 0.01], [0.5, 0.5], [0.99, 0.99]]) {
          const label = `${cell} ${column + dx},${row + dy}`;
          const found = nearestWallTexel(cell, column + dx, row + dy);
          assert.ok(isFilled(found.x - 0.5, found.y - 0.5), label);
          if (isFilled(column, row)) {
            assert.deepEqual(found, { x: column + 0.5, y: row + 0.5 }, label);
          } else {
            assert.equal(found.x, Math.max(0, Math.min(rect.width - 1, column)) + 0.5, label);
            // No filled texel of that column is closer.
            const distance = Math.abs(found.y - row - 0.5);
            for (let other = 0; other < rect.height; other++) {
              if (isFilled(found.x - 0.5, other)) {
                assert.ok(Math.abs(other - row) >= distance, label);
              }
            }
          }
        }
      }
    }
  }
});

test('during a turn, every wall that either view sees has a cell', () => {
  const { manifest } = buildTileset('basic', PATTERNS, WALL_PATTERNS);
  const names = wallNames(manifest);
  VIEWS.forEach(({ azimuth }, i) => {
    const alone = wallCells(manifest, names, azimuth);
    assert.deepEqual(wallCells(manifest, names, azimuth, azimuth), alone);
    for (const step of [1, 7]) {
      const other = VIEWS[(i + step) % 8].azimuth;
      const both = wallCells(manifest, names, azimuth, other);
      const otherAlone = wallCells(manifest, names, other);
      names.forEach((name, number) => FACES.forEach((face, j) => {
        const at = (number * 4 + j) * 12;
        const cellOf = (cells) => [...cells.subarray(at, at + 12)];
        const expected = wallCell(face, azimuth) ? alone : otherAlone;
        assert.deepEqual(cellOf(both), cellOf(expected), `${name} ${face} ${azimuth} ${other}`);
        const isSeen = wallCell(face, azimuth) !== null || wallCell(face, other) !== null;
        assert.equal(cellOf(both)[6] > 0, isSeen, `${name} ${face} ${azimuth} ${other}`);
      }));
    }
  });
});
