// Start the built web demo in a pretend browser, to catch mistakes that a compiler can't: a
// file that is missing, an element that isn't in the page, a crash while it starts.
//
// Its GPU draws nothing. Only a real browser can show that the picture is right: open the
// page there, and run `await verifyReferences()` in its console.
//
// Run it with: node tools/check-web.mjs FOLDER
// where FOLDER is what `cargo run -p xtask -- web FOLDER` wrote.

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const SCENARIOS = {
  'the demo runs': checkRunning,
  'a browser without WebGPU': () => checkFailure({ gpu: undefined }, /needs WebGPU/),
  'a file that is missing': () => checkFailure({ missing: 'village.json' }, /couldn't load/),
  'a wasm file that is missing': () => (
    checkFailure({ missing: 'pixelworld_web_bg.wasm' }, /couldn't load/)
  ),
};

const [folder, scenario] = process.argv.slice(2);
if (!folder) {
  console.error('usage: node tools/check-web.mjs FOLDER');
  process.exit(2);
}
const root = pathToFileURL(`${resolve(folder)}/`);
if (scenario) {
  await SCENARIOS[scenario]();
} else {
  // Each in a process of its own, because the module keeps its state.
  for (const name of Object.keys(SCENARIOS)) {
    execFileSync(process.execPath, [fileURLToPath(import.meta.url), folder, name], {
      stdio: 'inherit', timeout: 30_000,
    });
    console.log(`ok: ${name}`);
  }
}

// Something with every method there is, each returning another such thing.
function anything(known = {}) {
  return new Proxy(known, {
    get(target, name) {
      if (name in target) return target[name];
      if (typeof name === 'symbol' || name === 'then') return undefined; // not a promise
      return () => anything();
    },
  });
}

// A GPU that counts what is drawn. Its limits are the smallest that WebGPU allows.
function pretendGpu(counts) {
  const never = new Promise(() => {});
  const pass = () => anything({
    draw: () => { counts.presented++; },
    drawIndexed: () => { counts.drawn++; },
  });
  const device = anything({
    lost: never,
    queue: anything(),
    createCommandEncoder: () => anything({ beginRenderPass: pass }),
    createBuffer: ({ size }) => anything({
      mapAsync: async () => undefined,
      getMappedRange: () => new ArrayBuffer(size),
    }),
  });
  const limits = new Proxy({}, {
    get: (_, name) => (/Alignment/.test(String(name)) ? 256 : 8192),
  });
  const adapter = anything({
    limits,
    features: new Set(),
    info: { vendor: 'pretend', architecture: '', device: '', description: '' },
    requestDevice: async () => device,
  });
  return {
    requestAdapter: async () => adapter,
    getPreferredCanvasFormat: () => 'bgra8unorm',
    wgslLanguageFeatures: new Set(),
  };
}

// Set up just enough of a browser, and load the page's script.
async function open({ gpu, missing }) {
  const seen = { logs: [], errors: [], requests: [], counts: { drawn: 0, presented: 0 } };
  console.log = (...args) => seen.logs.push(args.join(' '));
  console.table = (rows) => { seen.table = rows; };
  console.error = (...args) => seen.errors.push(args.join(' '));

  const page = readFileSync(new URL('index.html', root), 'utf8');
  const element = (properties = {}) => ({
    hidden: false, style: { setProperty() {} }, appendChild() {}, offsetHeight: 48, ...properties,
  });
  const elements = Object.fromEntries(
    [...page.matchAll(/id="(\w+)"/g)].map(([, id]) => [id, element()]),
  );
  elements.message.hidden = true;
  const canvas = element({ width: 300, height: 150, getContext: () => anything() });

  const listeners = {};
  let frame = null;
  globalThis.Window = class {};
  Object.setPrototypeOf(globalThis, globalThis.Window.prototype);
  const define = (name, value) => (
    Object.defineProperty(globalThis, name, { value, configurable: true, writable: true })
  );
  define('window', globalThis);
  define('self', globalThis);
  define('devicePixelRatio', 1);
  define('navigator', { gpu: gpu === 'pretend' ? pretendGpu(seen.counts) : undefined });
  define('document', {
    documentElement: { clientWidth: 800, clientHeight: 648 },
    getElementById: (id) => elements[id] ?? null,
    createElement: () => canvas,
  });
  define('addEventListener', (kind, listener) => { listeners[kind] = listener; });
  define('requestAnimationFrame', (callback) => { frame = callback; return 1; });
  define('fetch', async (address) => {
    const url = new URL(address, root);
    assert.ok(url.href.startsWith(root.href), `outside the folder: ${url}`);
    const path = url.href.slice(root.href.length);
    seen.requests.push(path);
    if (missing && path.endsWith(missing)) return new Response('', { status: 404 });
    const headers = path.endsWith('.wasm') ? { 'content-type': 'application/wasm' } : {};
    return new Response(readFileSync(url), { headers });
  });

  const [, script] = page.match(/<script type="module" src="([^"]+)">/);
  await import(new URL(script, root));
  const waitFor = async (what, isDone) => {
    for (let i = 0; i < 1000 && !isDone(); i++) await new Promise((done) => setTimeout(done, 5));
    assert.ok(isDone(), `${what} never happened. Errors: ${seen.errors.join('\n')}`);
  };
  const draw = (now) => { const callback = frame; frame = null; callback(now); };
  const send = (kind, event = {}) => listeners[kind]({ preventDefault() {}, ...event });
  return { ...seen, seen, elements, canvas, waitFor, draw, send, isRunning: () => frame !== null };
}

async function checkFailure(options, expected) {
  const gpu = 'gpu' in options ? options.gpu : 'pretend';
  const { elements, waitFor, seen } = await open({ ...options, gpu });
  await waitFor('a message', () => !elements.message.hidden);
  assert.match(elements.message.textContent, expected);
  assert.ok(elements.help.hidden && elements.demo.hidden, 'only the message is shown');
  assert.ok(seen.errors.length > 0, 'the details are in the console');
}

async function checkRunning() {
  const page = await open({ gpu: 'pretend' });
  const { canvas, counts, seen, send, draw } = page;
  await page.waitFor('the first frame', page.isRunning);
  assert.deepEqual([canvas.width, canvas.height], [800, 600]);

  let now = 1000;
  const frames = (count) => {
    const before = { ...counts };
    for (let i = 0; i < count; i++) draw(now += 16);
    return { drawn: counts.drawn - before.drawn, presented: counts.presented - before.presented };
  };
  const still = frames(1);
  assert.ok(still.drawn > 0);
  assert.equal(still.presented, 1);

  const key = (name, more = {}) => ({
    key: name, ctrlKey: false, altKey: false, metaKey: false, shiftKey: false, repeat: false, ...more,
  });
  send('keydown', key('ArrowUp'));
  frames(5);
  send('keyup', key('ArrowUp'));
  send('keydown', key('e'));
  assert.equal(frames(2).drawn, 4 * still.drawn, 'a turn draws the scene twice');
  frames(100);
  assert.deepEqual(frames(1), still, 'the turn ends');
  send('keydown', key('e', { ctrlKey: true }));
  assert.deepEqual(frames(1), still, 'the browser keeps its shortcuts');
  for (const name of ['v', 'b', 't', 'g', 'B', 'ArrowLeft']) {
    send('keydown', key(name));
    frames(2);
  }
  send('blur');
  document.documentElement.clientWidth = 330;
  send('resize');
  assert.deepEqual([canvas.width, canvas.height], [320, 240]);
  frames(1);

  // Nothing is drawn, so nothing matches, but all of it has to run.
  assert.equal((await globalThis.verifyReferences()).length, 40);
  assert.equal(seen.table.length, 40);
  assert.match(seen.logs.at(-1), /^0 of 40 hash, 0 of 40 windowHash$/);
  frames(1);
  assert.deepEqual(seen.errors, []);
}
