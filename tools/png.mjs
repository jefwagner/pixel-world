// Reads PNGs, for the tools and the tests. encodePng() in tileset.mjs writes them.

import { crc32, inflateSync } from 'node:zlib';

const SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const BYTES_PER_PIXEL = 4;

/**
 * Decode an 8-bit RGBA PNG, with any row filter. Other formats are refused.
 *
 * @param {Buffer} png
 * @returns {import('./tileset.mjs').Image}
 */
export function decodePng(png) {
  if (!png.subarray(0, 8).equals(SIGNATURE)) throw new Error('not a PNG');
  const chunks = [];
  for (let at = 8; at < png.length;) {
    const length = png.readUInt32BE(at);
    const body = png.subarray(at + 4, at + 8 + length);
    if (png.readUInt32BE(at + 8 + length) !== crc32(body)) throw new Error('bad PNG checksum');
    chunks.push({ type: body.toString('latin1', 0, 4), data: body.subarray(4) });
    at += 12 + length;
  }
  if (chunks[0]?.type !== 'IHDR' || chunks.at(-1).type !== 'IEND') throw new Error('incomplete PNG');

  const width = chunks[0].data.readUInt32BE(0);
  const height = chunks[0].data.readUInt32BE(4);
  if (chunks[0].data.subarray(8).join() !== '8,6,0,0,0') {
    throw new Error('expected an 8-bit RGBA PNG without interlacing');
  }

  const raw = inflateSync(Buffer.concat(
    chunks.filter(({ type }) => type === 'IDAT').map(({ data }) => data),
  ));
  const stride = width * BYTES_PER_PIXEL;
  if (raw.length !== (stride + 1) * height) throw new Error('PNG has the wrong amount of data');
  const data = new Uint8Array(stride * height);
  for (let y = 0; y < height; y++) {
    const start = y * (stride + 1);
    unfilterRow(data, y * stride, stride, raw[start], raw.subarray(start + 1, start + 1 + stride));
  }
  return { width, height, data };
}

// Each row is stored as differences from a prediction, which its filter type
// names. Add the prediction back. Outside the picture every byte counts as 0.
function unfilterRow(data, at, stride, filter, row) {
  if (filter > 4) throw new Error(`unknown PNG row filter: ${filter}`);
  for (let i = 0; i < stride; i++) {
    const hasLeft = i >= BYTES_PER_PIXEL;
    const hasUp = at > 0;
    const left = hasLeft ? data[at + i - BYTES_PER_PIXEL] : 0;
    const up = hasUp ? data[at + i - stride] : 0;
    const corner = hasLeft && hasUp ? data[at + i - stride - BYTES_PER_PIXEL] : 0;
    const prediction = [0, left, up, (left + up) >> 1, paeth(left, up, corner)][filter];
    data[at + i] = row[i] + prediction; // wraps past 255
  }
}

// Whichever neighbour is nearest to left + up - corner.
function paeth(left, up, corner) {
  const [toLeft, toUp, toCorner] = [left, up, corner].map((value) => (
    Math.abs(left + up - corner - value)
  ));
  if (toLeft <= toUp && toLeft <= toCorner) return left;
  return toUp <= toCorner ? up : corner;
}
