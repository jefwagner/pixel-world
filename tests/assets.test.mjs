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
