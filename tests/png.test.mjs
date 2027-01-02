// Tests for reading PNGs. Run with: node --test tests/png.test.mjs

import test from 'node:test';
import assert from 'node:assert/strict';
import { crc32, deflateSync } from 'node:zlib';

import { decodePng } from '../tools/png.mjs';

function chunk(type, data) {
  const body = Buffer.concat([Buffer.from(type, 'latin1'), Buffer.from(data)]);
  const out = Buffer.alloc(body.length + 8);
  out.writeUInt32BE(data.length, 0);
  body.copy(out, 4);
  out.writeUInt32BE(crc32(body), body.length + 4);
  return out;
}

// A PNG with rows that are already filtered, each starting with its filter type.
const png = (width, rows, format = [8, 6, 0, 0, 0]) => Buffer.concat([
  Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
  chunk('IHDR', [0, 0, 0, width, 0, 0, 0, rows.length, ...format]),
  chunk('IDAT', deflateSync(Buffer.from(rows.flat()))),
  chunk('IEND', []),
]);

test('every row filter decodes', () => {
  const rows = [
    [0, 10, 20, 30, 255, 200, 100, 50, 255], // as it is
    [1, 250, 1, 2, 255, 10, 20, 30, 0], // plus the pixel to the left
    [2, 10, 255, 0, 0, 1, 2, 3, 1], // plus the pixel above
    [3, 1, 2, 3, 4, 5, 6, 7, 8], // plus the average of the two, rounded down
    [4, 1, 2, 3, 4, 5, 6, 7, 8], // plus whichever neighbour is nearest to left + up - corner
  ];
  const { width, height, data } = decodePng(png(2, rows));
  assert.deepEqual([width, height], [2, 5]);
  assert.ok(data instanceof Uint8Array);
  assert.deepEqual(Array.from({ length: 5 }, (_, y) => [...data.subarray(y * 8, y * 8 + 8)]), [
    [10, 20, 30, 255, 200, 100, 50, 255],
    [250, 1, 2, 255, 4, 21, 32, 255],
    [4, 0, 2, 255, 5, 23, 35, 0],
    [3, 2, 4, 131, 9, 18, 26, 73],
    [4, 4, 7, 135, 14, 24, 33, 81],
  ]);
});

test('anything but 8-bit RGBA is refused', () => {
  const row = [0, 1, 2, 3, 255];
  decodePng(png(1, [row]));
  for (const format of [[8, 2, 0, 0, 0], [16, 6, 0, 0, 0], [8, 3, 0, 0, 0], [8, 6, 0, 0, 1]]) {
    assert.throws(() => decodePng(png(1, [row], format)), /8-bit RGBA/);
  }
  assert.throws(() => decodePng(png(1, [[5, 1, 2, 3, 255]])), /row filter/);
});
