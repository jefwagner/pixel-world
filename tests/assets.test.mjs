// Test for ASSETS.md. Run with: node --test tests/assets.test.mjs

import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';

const ROOT = new URL('../', import.meta.url);

test('every image in the repo has a row in ASSETS.md', () => {
  const images = execFileSync('git', ['ls-files', '-z'], { cwd: ROOT, encoding: 'utf8' })
    .split('\0').filter((file) => /\.(png|gif|jpe?g|webp)$/i.test(file));
  const listed = [...readFileSync(new URL('ASSETS.md', ROOT), 'utf8')
    .matchAll(/^\| `([^`]+)` \|/gm)].map(([, file]) => file);

  assert.ok(images.length > 0);
  assert.deepEqual(images.filter((file) => !listed.includes(file)), [], 'images without a row');
  assert.deepEqual(
    listed.filter((file) => !existsSync(new URL(file, ROOT))), [], 'rows without a file',
  );
});

test('every image with Zelda Wagner\'s art in it credits her', () => {
  const rows = [...readFileSync(new URL('ASSETS.md', ROOT), 'utf8')
    .matchAll(/^\| `([^`]+)` \| (.*) \| (.*) \|$/gm)];
  const hers = rows.filter(([, file]) => (
    /^art\/|basic\.sprites|references\/village|pictures\/village|turns\.png/.test(file)
  ));
  assert.equal(hers.length, 7 + 1 + 2 + 8 + 1);
  for (const [, file, source, license] of hers) {
    assert.match(source, /Zelda Wagner/, file);
    assert.match(license, /CC BY 4\.0/, file);
  }
});
