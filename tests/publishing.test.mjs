// Tests for publishing the demo. Run with: node --test tests/publishing.test.mjs

import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';

const ROOT = new URL('../', import.meta.url);
const WWW = new URL('www/', ROOT);
const read = (path, base = ROOT) => readFileSync(new URL(path, base), 'utf8');

test('the workflow publishes only www/', () => {
  // It waits in notes/ until jef moves it, because agents can't add workflows.
  const places = ['notes/pages.yml', '.github/workflows/pages.yml']
    .filter((path) => existsSync(new URL(path, ROOT)));
  assert.equal(places.length, 1, `one copy: ${places}`);
  const workflow = read(places[0]).replace(/[ \t]*#.*$/gm, '');

  assert.deepEqual([...workflow.matchAll(/^\s*path: *(.+)$/gm)].map(([, path]) => path), ['www']);
  assert.match(
    workflow, /^on:\n {2}push:\n {4}branches: \[main\]\n {2}workflow_dispatch:\n\n/m, 'when it runs',
  );
  assert.match(
    workflow, /^permissions:\n {2}contents: read\n {2}pages: write\n {2}id-token: write\n\n/m,
  );
  assert.equal(workflow.match(/permissions:/g).length, 1);

  const [testing, uploading] = ['node --test tests/*.test.mjs', 'actions/upload-pages-artifact@']
    .map((text) => workflow.indexOf(text));
  assert.ok(testing >= 0 && testing < uploading, 'the tests come first');
});

test('the published directory is self-contained', () => {
  const files = readdirSync(WWW, { recursive: true, withFileTypes: true })
    .filter((entry) => !entry.isDirectory())
    .map(({ parentPath, name }) => `${parentPath}/${name}`.slice(WWW.pathname.length))
    .map((path) => path.replace(/^\/+/, ''));
  for (const file of files) {
    assert.match(file, /\.(html|js|mjs|json|png|wgsl)$/, 'a kind of file the demo uses');
    assert.doesNotMatch(file, /(^|\/)\./, 'no hidden files');
  }

  // Compared with the names in the listing, so that capitals count everywhere.
  let checked = 0;
  const refer = (path, from) => {
    assert.doesNotMatch(path, /^\/|^[a-z]+:/i, `${from}: ${path} is relative`);
    const { href } = new URL(path, new URL(from, WWW));
    assert.ok(href.startsWith(WWW.href), `${from}: ${path} stays in www/`);
    const file = href.slice(WWW.href.length);
    assert.ok(files.includes(file), `${from}: ${path} exists`);
    checked++;
    return file;
  };

  for (const file of files.filter((each) => /\.m?js$/.test(each))) {
    const source = read(file, WWW);
    for (const [, path] of source.matchAll(/^(?:import|export|\}).*? from ['"](.+?)['"];$/gm)) {
      refer(path, file);
    }
    for (const [, path] of source.matchAll(/\bfetch\(['"](.+?)['"]\)/g)) refer(path, 'index.html');
  }
  // A link that a visitor may click can lead elsewhere; what the page loads can't.
  const page = read('index.html', WWW).replace(/<a href="https:[^"]*">/g, '');
  for (const [, path] of page.matchAll(/\b(?:src|href)="([^"]*)"/g)) {
    refer(path, 'index.html');
  }

  // As demo.js finds them: the worlds, their tileset, and its sheets.
  const [, list] = /^const WORLD_FILES = \[(.+)\];$/m.exec(read('demo.js', WWW));
  const manifests = new Set([...list.matchAll(/'(.+?)'/g)].map(([, name]) => {
    const world = refer(`./worlds/${name}`, 'index.html');
    return refer(JSON.parse(read(world, WWW)).tileset, world);
  }));
  for (const manifest of manifests) {
    const { spritesheets } = JSON.parse(read(manifest, WWW));
    assert.ok(spritesheets.length > 0);
    for (const { file } of spritesheets) refer(file, manifest);
  }
  assert.ok(checked > 30, `found the references: ${checked}`);
});

test('the README links to the demo', () => {
  const readme = read('README.md');
  assert.ok(readme.includes('https://jefwagner.github.io/pixel-world/'));
  assert.ok(readme.includes('notes/publishing.md'));
  assert.ok(existsSync(new URL('notes/publishing.md', ROOT)));
});
