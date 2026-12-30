// Reads the PNGs this repo writes, for the tests. Not a test itself.

import assert from 'node:assert/strict';
import { crc32, inflateSync } from 'node:zlib';

/** Decode exactly what encodePng writes: 8-bit RGBA, filter 0 rows. */
export function decodePng(png) {
  assert.deepEqual([...png.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10]);
  const chunks = [];
  for (let at = 8; at < png.length;) {
    const length = png.readUInt32BE(at);
    const body = png.subarray(at + 4, at + 8 + length);
    assert.equal(png.readUInt32BE(at + 8 + length), crc32(body), 'chunk checksum');
    chunks.push({ type: body.toString('latin1', 0, 4), data: body.subarray(4) });
    at += 12 + length;
  }
  assert.equal(chunks[0].type, 'IHDR');
  assert.equal(chunks.at(-1).type, 'IEND');

  const width = chunks[0].data.readUInt32BE(0);
  const height = chunks[0].data.readUInt32BE(4);
  assert.deepEqual([...chunks[0].data.subarray(8)], [8, 6, 0, 0, 0]);

  const raw = inflateSync(Buffer.concat(
    chunks.filter(({ type }) => type === 'IDAT').map(({ data }) => data),
  ));
  const stride = width * 4;
  assert.equal(raw.length, (stride + 1) * height);
  const data = new Uint8Array(stride * height);
  for (let y = 0; y < height; y++) {
    const start = y * (stride + 1);
    assert.equal(raw[start], 0, 'row filter');
    data.set(raw.subarray(start + 1, start + 1 + stride), y * stride);
  }
  return { width, height, data };
}
