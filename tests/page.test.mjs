// Tests for the demo page. Run with: node --test tests/page.test.mjs

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { NoWebGpuError, failureMessage, fitPicture } from '../www/page.mjs';
import { worldFiles } from './worldFiles.mjs';

const read = (file) => readFileSync(new URL(`../www/${file}`, import.meta.url), 'utf8');

test('fitPicture picks the largest whole scale that fits', () => {
  for (const [width, height, pixelRatio, scale] of [
    [1920, 1020, 1, 8], // the height is the limit
    [500, 1000, 1, 3], // the width is the limit
    [640, 480, 1, 4], // an exact fit counts
    [639, 480, 1, 3],
    [640, 480, 2, 8],
    [640, 480, 1.5, 6],
  ]) {
    assert.equal(
      fitPicture({ width, height, pixelRatio }).scale, scale, `${width}x${height} at ${pixelRatio}`,
    );
  }
});

test('the picture always fits, at whole screen pixels', () => {
  for (const pixelRatio of [0.5, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.625, 3]) {
    for (let width = 320; width <= 2600; width += 61) {
      for (let height = 240; height <= 1500; height += 47) {
        const label = `${width}x${height} at ${pixelRatio}`;
        const fit = fitPicture({ width, height, pixelRatio });
        assert.ok(Number.isInteger(fit.scale) && fit.scale >= 1, label);
        assert.deepEqual([fit.width, fit.height], [160 * fit.scale, 120 * fit.scale], label);
        assert.ok(Math.abs(fit.cssWidth * pixelRatio - fit.width) < 1e-9, label);
        assert.ok(Math.abs(fit.cssHeight * pixelRatio - fit.height) < 1e-9, label);

        const [across, down] = [width * pixelRatio, height * pixelRatio];
        assert.ok(fit.width <= across + 1e-6 && fit.height <= down + 1e-6, `${label} fits`);
        const next = fit.scale + 1;
        assert.ok(160 * next > across || 120 * next > down, `${label} could be larger`);
      }
    }
  }
});

test('a tiny window still gets a picture', () => {
  for (const [width, height] of [[159, 500], [500, 119], [10, 10], [0, 0], [300, -40]]) {
    const fit = fitPicture({ width, height, pixelRatio: 1 });
    assert.deepEqual([fit.scale, fit.width, fit.height], [1, 160, 120], `${width}x${height}`);
  }
});

test('a visitor is told what went wrong in plain words', () => {
  const noWebGpu = failureMessage(new NoWebGpuError('requestAdapter gave null'));
  assert.match(noWebGpu, /WebGPU/);
  assert.match(noWebGpu, /browser/);

  const failures = [
    new Error('failed to load shader.wgsl: 404'), new TypeError('x is not a function'),
    'a string', undefined, null,
  ].map(failureMessage);
  for (const message of failures) {
    assert.equal(message, failures[0], 'one message for every other failure');
  }
  assert.match(failures[0], /couldn't load/);
  assert.doesNotMatch(failures[0], /WebGPU|404|wgsl/);
  assert.doesNotMatch(noWebGpu, /requestAdapter/);
});

test('the page has everything the demo needs', () => {
  const html = read('index.html').replace(/<!--.*?-->/gs, '');
  for (const id of ['demo', 'help', 'message']) {
    assert.equal(html.match(new RegExp(`id="${id}"`, 'g'))?.length, 1, id);
  }
  assert.match(html, /<p id="message"[^>]*\shidden\b[^>]*>/);
  assert.match(html, /<title>[^<]+<\/title>/);
  assert.match(html, /<meta name="description" content="[^"]+"/);
  assert.match(html, /<meta name="viewport" content="[^"]+"/);

  const [, inner] = /<p id="help">(.*?)<\/p>/s.exec(html);
  assert.match(inner, /arrow keys/i);
  assert.deepEqual([...inner.matchAll(/<kbd>(.*?)<\/kbd>/g)].map(([, key]) => key), ['Q', 'E']);

  const [, license, credit] = /<a href="([^"]*)">(.*?)<\/a>/s.exec(inner) ?? [];
  assert.match(inner, /Zelda Wagner/);
  assert.equal(license, 'https://creativecommons.org/licenses/by/4.0/');
  assert.equal(credit, 'CC BY 4.0');

  // The public address ends in /pixel-world/, so nothing may start at the root.
  const paths = [...html.matchAll(/\b(?:src|href)="([^"]*)"/g)].map(([, path]) => path)
    .filter((path) => path !== license);
  assert.ok(paths.length > 0);
  for (const path of paths) assert.doesNotMatch(path, /^\/|^[a-z]+:/i, path);
});

test('the demo opens on a world with a player', () => {
  const source = read('demo.js');
  const start = /^const START_WORLD = '(.+)\.json';$/m.exec(source)[1];
  const list = /^const WORLD_FILES = \[(.+)\];$/m.exec(source)[1];
  assert.ok(list.includes(`'${start}.json'`), 'it is one of the worlds');
  assert.ok(worldFiles[start].objects?.some(({ player }) => player), `${start} has a player`);
});
