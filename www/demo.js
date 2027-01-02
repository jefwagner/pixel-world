// Demo of WebGPU rendering
//
// The renderer's pure halves are split across modules:
//
//   projection.mjs     - pure projection constants and matrix maths (no GPU)
//   snapshotPixels.mjs - pure pixel helpers for readback (no GPU)
//   tiles.mjs          - manifest, view-cell and UV-transform helpers (no GPU)
//   floor.mjs          - floor layouts and instances (no GPU)
//   walls.mjs          - wall geometry, cells and instances (no GPU)
//   roofs.mjs          - the same for sloped roofs (no GPU)
//   scene.mjs          - a world's surfaces and predicted frame (no GPU)
//   world.mjs          - reads and checks world files (no GPU)
//   sprites.mjs        - sprite pictures, positions and instances (no GPU)
//   walking.mjs        - directions, movement and collisions (no GPU)
//   turning.mjs        - turns between views (no GPU)
//   demo.js            - this file: WebGPU setup, per-frame encoding, loop
//
// The split exists so the pure modules can be unit-tested with `node --test`,
// since Node cannot create a GPUDevice. This file's output is verified
// instead by snapshotting the internal buffer and diffing the fingerprint
// against a recorded baseline.
//
// NOTE: index.html loads this as `<script type="module">`, and whatever
// server serves www/ must send .mjs as JavaScript.

import {
  SCREEN_WIDTH,
  SCREEN_HEIGHT,
  BUFFER_WIDTH,
  BUFFER_HEIGHT,
  CROP_ORIGIN_X,
  CROP_ORIGIN_Y,
  createCamera,
  placeCamera,
  VIEWS,
} from './projection.mjs';

import {
  bytesPerRowAligned,
  unpadRows,
  summarise,
  toRgba,
  diffRgb,
} from './snapshotPixels.mjs';

import {
  sceneParams,
  sheetFor,
  tileNames,
  validateManifest,
  spriteNames,
  viewNameForAzimuth,
  roofNames,
  wallNames,
} from './tiles.mjs';

import {
  INSTANCE_FLOATS,
  floorInstances,
  floorLayouts,
  tileRects,
} from './floor.mjs';

import {
  LEVEL_HEIGHT,
  WALL_INSTANCE_FLOATS,
  wallCells,
  wallInstances,
} from './walls.mjs';

import { roofCells, roofInstances } from './roofs.mjs';
import { composeScene, sceneSurfaces } from './scene.mjs';
import {
  CELLS_PER_SPRITE,
  SPRITE_INSTANCE_FLOATS,
  SPRITE_NUDGE,
  SPRITE_ORDER_STEP,
  aimAtObject,
  followCamera,
  spriteCells,
  spriteInstances,
  spritePicture,
  worldHeight,
} from './sprites.mjs';
import { advanceTurn, neighbour, pressTurn, stillAt, turnCamera } from './turning.mjs';
import { NoWebGpuError, failureMessage, fitPicture } from './page.mjs';
import { findObstacles, walk, walkHeading } from './walking.mjs';
import { parseWorld } from './world.mjs';

// The worlds in ./worlds/, in the order B cycles them, and the one shown first.
const WORLD_FILES = ['floor.json', 'block.json', 'building.json', 'village.json'];
const START_WORLD = 'village.json';

// Nearer means a larger depth in our camera matrix, so the depth buffer clears
// to 0 and keeps the greater value.
const DEPTH_FORMAT = 'depth24plus';
const DEPTH_STATE = {
  format: DEPTH_FORMAT,
  depthWriteEnabled: true,
  depthCompare: 'greater',
};

// All mutable renderer state, in one object. cameraView is read by the scene
// pass on every frame, so changing it here takes effect on the next frame
// with no separate invalidation step.
const state = {
  device: null,
  context: null,
  format: null,

  sceneTexture: null,
  sceneTextureView: null,
  depthTextureView: null,
  scene: null,
  walls: null,
  roofs: null,
  sprites: null,
  present: null,
  manifest: null,
  sheets: null, // the sheets' pixels, for composeScene()
  tileNames: null,
  wallNames: null,
  roofNames: null,
  spriteNames: null,

  // The world shown, the floor it stands on, and the surfaces they make.
  // Change them through setWorld().
  worlds: null,
  worldIndex: null,
  layouts: null, // the current world's floors
  layoutIndex: 0,
  surfaces: null,

  // Continuous camera target in world space. The camera itself is snapped
  // each frame; this target stays continuous so the crop absorbs the
  // sub-pixel remainder. setWorld() puts it at the centre of a new world.
  // Not used in worlds with a player: there the camera follows the player.
  viewTarget: new Float32Array(3),

  // Which arrow keys are held, and what can stop the current world's player.
  held: { up: false, down: false, left: false, right: false },
  obstacles: null,

  // Whether the camera snaps to the view's pixel grid; S turns it off and on.
  snap: true,

  // The view, as an index into VIEWS, and any turn under way. Starts on the
  // diagonal azimuth 45.
  heading: stillAt(1),

  // The time in every sprite's idle, in seconds.
  clock: 0,

  // Derived each frame by placeCurrentView().
  cameraView: null,
  cropOffset: { x: 0, y: 0 },
};

// Read the internal scene texture back to the CPU as tightly-packed RGBA.
//
// copyTextureToBuffer requires bytesPerRow to be a multiple of 256. At the
// 180px buffer width the RGBA row is 720 bytes, rounded up to 768, so each row
// comes back with 48 bytes of padding that must be stripped or the image
// shears diagonally. The 160px window is 640 bytes, padded to 768 likewise.
//
// The copy is submitted after whatever frames the render loop has already
// queued, so the result reflects the most recently *submitted* frame. The
// player only moves in the loop, just before a frame is drawn, so until the
// next frame the state still describes this one.
//
// @param {GPUDevice} device
// @param {GPUTexture} sceneTexture   must have COPY_SRC usage
// @param {number} width
// @param {number} height
// @param {string} format             the texture's format, e.g. 'bgra8unorm'
// @returns {Promise<{width: number, height: number, format: string,
//                    data: Uint8Array}>}
async function snapshotBuffer(device, sceneTexture, width, height, format, origin = { x: 0, y: 0 }) {
  const bytesPerRow = bytesPerRowAligned(width, 4);
  const readback = device.createBuffer({
    size: bytesPerRow * height,
    usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
  });

  const encoder = device.createCommandEncoder();
  encoder.copyTextureToBuffer(
    { texture: sceneTexture, origin },
    { buffer: readback, bytesPerRow },
    [width, height, 1],
  );
  device.queue.submit([encoder.finish()]);

  await readback.mapAsync(GPUMapMode.READ);
  const padded = new Uint8Array(readback.getMappedRange());
  const data = unpadRows(padded, width, height, bytesPerRow);
  readback.unmap();
  readback.destroy();

  return { width, height, format, data };
}

// Read back the current view, at the start of every idle, and return its fingerprint.
//
// By default this snapshots the full internal buffer. Pass `{ window: true }`
// to fingerprint only the visible 160x120 crop, which is the way to check
// what is presented. Compare either hash with the baselines recorded in
// notes/snapshot-baselines.md.
//
// The crop origin is rounded to whole buffer pixels for the copy; fractional
// snap offsets are a present-pass concern, not a readback one. The starting
// target is half a pixel off the grid in diagonal views, so there the window
// snapshot is of the rounded crop.
//
// @param {{window?: boolean}} [options]
// @returns {Promise<{nonBlack: number, total: number, rowWidths: string,
//                    hash: string}>}
async function snapshot({ window: visibleWindow = false } = {}) {
  await stillView();
  const width = visibleWindow ? SCREEN_WIDTH : BUFFER_WIDTH;
  const height = visibleWindow ? SCREEN_HEIGHT : BUFFER_HEIGHT;
  const origin = visibleWindow
    ? {
        x: Math.round(CROP_ORIGIN_X + state.cropOffset.x),
        y: Math.round(CROP_ORIGIN_Y + state.cropOffset.y),
      }
    : { x: 0, y: 0 };

  // Draw the start of every idle, whatever the time, so that the hash can be compared
  // with a recorded one. The copy is submitted before the loop can draw again.
  const { clock } = state;
  state.clock = 0;
  renderFrame();
  const copying = snapshotBuffer(
    state.device, state.sceneTexture, width, height, state.format, origin,
  );
  state.clock = clock;
  const snap = await copying;
  const s = summarise(snap);
  window.lastSnapshot = s;
  console.log(
    `[snapshot${visibleWindow ? ':window' : ''}] ` +
    `nonBlack=${s.nonBlack}/${s.total} ` +
    `rowWidths=${s.rowWidths} hash=${s.hash}`,
  );
  return s;
}

// Exposed for console use. The render loop does not call this — a snapshot
// every frame would bury the console.
window.snapshot = snapshot;

// Resolves once the next frame has been drawn.
const nextFrame = () => new Promise((resolve) => requestAnimationFrame(() => resolve()));

// Resolves when no turn is under way: only still views have a known picture.
async function stillView() {
  while (state.heading.step !== 0) await nextFrame();
}

// Show a view at once, dropping any turn under way.
function jumpToView(viewIndex) {
  state.heading = stillAt(viewIndex);
}

// Compare the whole scene buffer with the frame composeScene() predicts, for
// the current scene, layout, view and time. Colours only: alpha isn't part of the
// picture.
//
// @returns {Promise<{ok: boolean, viewName: string, scene: string,
//                    layout: string, differing: number,
//                    first: {x: number, y: number}|null}>}
async function verifyScene() {
  // Let the loop render the current state before copying the buffer.
  await nextFrame();
  await stillView();

  const { blocks, objects } = state.worlds[state.worldIndex];
  const expected = composeScene({ ...state, blocks, objects });
  const snap = await snapshotBuffer(
    state.device, state.sceneTexture, BUFFER_WIDTH, BUFFER_HEIGHT, state.format,
  );
  const { count, first } = diffRgb(
    toRgba(snap.data, snap.format), expected.data, BUFFER_WIDTH,
  );

  const result = {
    ok: count === 0,
    viewName: viewNameForAzimuth(state.cameraView.azimuth),
    scene: state.worlds[state.worldIndex].name,
    layout: state.layouts[state.layoutIndex].name,
    differing: count,
    first,
  };
  console.log(
    `[verifyScene] ${result.ok ? 'ok' : 'FAIL'} view=${result.viewName} ` +
    `scene=${result.scene} layout=${result.layout} differing=${count}` +
    (first ? ` first=${first.x},${first.y}` : ''),
  );
  return result;
}
window.verifyScene = verifyScene;

// Verify every world on every floor in every view, then restore the current
// ones and the camera target.
async function verifyAllScenes() {
  await stillView();
  const { worldIndex, layoutIndex, heading: { viewIndex } } = state;
  const target = state.viewTarget.slice();
  const results = [];
  for (let view = 0; view < VIEWS.length; view++) {
    jumpToView(view);
    for (let world = 0; world < state.worlds.length; world++) {
      for (let layout = 0; layout < state.layouts.length; layout++) {
        setWorld(world, layout);
        results.push(await verifyScene());
      }
    }
  }
  jumpToView(viewIndex);
  setWorld(worldIndex, layoutIndex);
  state.viewTarget.set(target);

  const passed = results.filter(({ ok }) => ok).length;
  console.log(`[verifyAllScenes] ${passed}/${results.length} ok`);
  return results;
}
window.verifyAllScenes = verifyAllScenes;

// Get a handle to the GPU device, and set up the canvas for it. Throws a
// NoWebGpuError if there is none.
//
// @returns {Promise<{device: GPUDevice, context: GPUCanvasContext,
//                    format: string}>}
async function initGPU() {
  console.log("Checking for webgpu features");
  let device = null;
  try {
    const adapter = await navigator.gpu?.requestAdapter();
    device = await adapter?.requestDevice();
  } catch (cause) {
    throw new NoWebGpuError('no WebGPU device', { cause });
  }
  const context = device && canvas.getContext('webgpu');
  if (!context) throw new NoWebGpuError('no WebGPU device');
  console.log("... webgpu found");

  const format = navigator.gpu?.getPreferredCanvasFormat();
  context.configure({
    device: device,
    format: format,
    usage: GPUTextureUsage.RENDER_ATTACHMENT,
    alphaMode: 'opaque',
  });
  console.log("Setting Canvas Config");

  return { device, context, format };
}

// Fetch a JSON file. Errors name the file.
async function fetchJson(url) {
  const file = url.pathname.split('/').at(-1);
  const response = await fetch(url);
  if (!response.ok) throw new Error(`failed to load ${file}: ${response.status}`);
  try {
    return await response.json();
  } catch (error) {
    throw new Error(`${file}: ${error.message}`);
  }
}

// Load the worlds and the tileset they share.
//
// @returns {Promise<{worlds: import('./world.mjs').World[], manifest: object,
//                    manifestUrl: URL}>}
async function loadWorlds() {
  const files = await Promise.all(WORLD_FILES.map(async (file) => {
    const url = new URL(`./worlds/${file}`, document.baseURI);
    return { file, url, json: await fetchJson(url) };
  }));

  // The path is needed before parseWorld(), which checks the world against the
  // tileset. The demo loads only one set of sheets.
  let manifestUrl = null;
  for (const { file, url, json } of files) {
    if (typeof json?.tileset !== 'string') throw new Error(`${file}: has no tileset`);
    const tilesetUrl = new URL(json.tileset, url);
    manifestUrl ??= tilesetUrl;
    if (tilesetUrl.href !== manifestUrl.href) {
      throw new Error(`${file}: every world must use the same tileset for now`);
    }
  }
  const manifest = validateManifest(await fetchJson(manifestUrl));

  const worlds = files.map(({ file, json }) => {
    try {
      return parseWorld(json, manifest);
    } catch (error) {
      throw new Error(`${file}: ${error.message}`);
    }
  });
  return { worlds, manifest, manifestUrl };
}

// Load the worlds, the tile manifest, its spritesheets, and the compiled
// shader. Everything else is derived from these.
//
// @param {GPUDevice} device
// @returns {Promise<{worlds: import('./world.mjs').World[],
//                    manifest: object, cardinalBitmap: ImageBitmap,
//                    diagonalBitmap: ImageBitmap, wallsBitmap: ImageBitmap,
//                    roofsBitmap: ImageBitmap, spritesBitmap: ImageBitmap,
//                    shaderModule: GPUShaderModule}>}
async function createAssets(device) {
  console.log("Loading worlds and tile manifest");
  const { worlds, manifest, manifestUrl } = await loadWorlds();

  const loadSheet = async (name) => {
    const sheet = sheetFor(manifest, name);
    const url = new URL(sheet.file, manifestUrl);
    const response = await fetch(url);
    if (!response.ok) {
      throw new Error(`failed to load ${sheet.file}: ${response.status}`);
    }
    return createImageBitmap(await response.blob());
  };

  console.log("Loading spritesheets");
  const [
    cardinalBitmap, diagonalBitmap, wallsBitmap, roofsBitmap, spritesBitmap,
  ] = await Promise.all([
    loadSheet('cardinal'),
    loadSheet('diagonal'),
    loadSheet('walls'),
    loadSheet('roofs'),
    loadSheet('sprites'),
  ]);

  console.log("Loading shader");
  const shaderResponse = await fetch("./shader.wgsl");
  if (!shaderResponse.ok) {
    throw new Error(`failed to load shader.wgsl: ${shaderResponse.status}`);
  }
  const shaderCode = await shaderResponse.text();
  const shaderModule = device.createShaderModule({ code: shaderCode });
  console.log("...shader compiled successfully");

  return {
    worlds, manifest, shaderModule,
    cardinalBitmap, diagonalBitmap, wallsBitmap, roofsBitmap, spritesBitmap,
  };
}

// The internal low-res render target. Larger than the visible window in both
// axes, so the crop window can slide without re-rasterising the scene.
//
// COPY_SRC is required for snapshotBuffer(); it is not a present-only target.
//
// @param {GPUDevice} device
// @param {string} format
// @returns {GPUTexture}
function createSceneTexture(device, format) {
  console.log("Create low-res canvas");
  return device.createTexture({
    size: [BUFFER_WIDTH, BUFFER_HEIGHT],
    format: format,
    usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING |
           GPUTextureUsage.COPY_SRC,
  });
}

// Read a spritesheet's pixels back as RGBA, for composeScene().
function readPixels(bitmap) {
  const { width, height } = bitmap;
  const context2d = new OffscreenCanvas(width, height).getContext('2d');
  context2d.drawImage(bitmap, 0, 0);
  return { width, height, data: context2d.getImageData(0, 0, width, height).data };
}

// Upload one RGBA spritesheet to a sampled texture.
function createImageTexture(device, imageBitmap) {
  const texture = device.createTexture({
    size: [imageBitmap.width, imageBitmap.height, 1],
    format: 'rgba8unorm',
    usage: GPUTextureUsage.TEXTURE_BINDING |
           GPUTextureUsage.COPY_DST |
           GPUTextureUsage.RENDER_ATTACHMENT,
  });
  device.queue.copyExternalImageToTexture(
    { source: imageBitmap },
    { texture },
    [imageBitmap.width, imageBitmap.height],
  );
  return texture;
}

// Buffers, textures, bind group and pipeline for the scene pass.
//
// Each vertex is 5 floats: x,y,z followed by u,v. Position and uv share one
// array because for static data the cache locality is better than two.
//
// @param {GPUDevice} device
// @param {{cardinalBitmap: ImageBitmap, diagonalBitmap: ImageBitmap,
//          shaderModule: GPUShaderModule}} assets
// @param {string} format
// @param {number} tileCount  number of tile types
// @param {number} maxFloors  most floor and roof tiles in any scene
// @returns {object} scene resources consumed by renderFrame
function createSceneResources(device, assets, format, tileCount, maxFloors) {
  const { cardinalBitmap, diagonalBitmap, shaderModule } = assets;

  // Create the vertex array
  console.log("Creating vertex/attribute array");
  const vertices = new Float32Array([
    // 0: lower-left
    0, 0, 1,  0, 1,
    // 1: lower-right
    1, 0, 1,  0, 0,
    // 2: upper-right
    1, 0, 0,  1, 0,
    // 3: upper-left
    0, 0, 0,  1, 1,
  ]);

  // Create the index array
  // each set of three indices depicts a triangle
  console.log("Creating index array of triangles");
  const indices = new Uint16Array([
    0, 1, 2, // first triangle with ccw orientation
    0, 2, 3, // second triangle with ccw orientation
    0, 1, 3, // a gable that is tall on the left: a wall without its upper right
    0, 1, 2, // tall on the right
  ]);

  console.log("Copying vertex/index data to GPU buffers");
  const vertexBuffer = device.createBuffer({
    size: vertices.byteLength,
    usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST,
  });
  device.queue.writeBuffer(vertexBuffer, 0, vertices);
  const indexBuffer = device.createBuffer({
    size: indices.byteLength,
    usage: GPUBufferUsage.INDEX | GPUBufferUsage.COPY_DST,
  });
  device.queue.writeBuffer(indexBuffer, 0, indices);

  // One entry per floor or roof tile, filled by setWorld(). It doesn't depend
  // on the view, so turning the camera leaves it alone.
  const instanceBuffer = device.createBuffer({
    size: maxFloors * INSTANCE_FLOATS * 4,
    usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST,
  });

  // These three are rewritten every frame, so they are created once and
  // never resized.
  const cameraBuffer = device.createBuffer({
    size: (16 + 4) * 4, // the matrix, and two numbers about a turn, padded
    usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
  });
  const paramsBuffer = device.createBuffer({
    size: 12 * 4,
    usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
  });
  const rectsBuffer = device.createBuffer({
    size: tileCount * 4 * 4, // one vec4<f32> per tile
    usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
  });

  console.log("Creating spritesheet textures");
  const cardinalTexture = createImageTexture(device, cardinalBitmap);
  const diagonalTexture = createImageTexture(device, diagonalBitmap);

  // Note: addressModeU/V are left at their default of 'clamp-to-edge'.
  // That is correct for a single quad; it becomes load-bearing in roadmap
  // Step 3, where the UV-to-texel transform samples authored tile art and
  // must not wrap.
  console.log("Creating sampler");
  const sampler = device.createSampler({
    magFilter: 'nearest',
    minFilter: 'nearest',
  });

  console.log("Creating scene bindgroup");
  const sceneBindGroupLayout = device.createBindGroupLayout({
    entries: [
      {
        binding: 0,
        visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT,
        buffer: { type: 'uniform' },
      },
      {
        binding: 1,
        visibility: GPUShaderStage.FRAGMENT,
        sampler: {}, // type: 'filtering' is the default
      },
      {
        binding: 2,
        visibility: GPUShaderStage.FRAGMENT,
        texture: {}, // cardinal sheet
      },
      {
        binding: 3,
        visibility: GPUShaderStage.FRAGMENT,
        texture: {}, // diagonal sheet
      },
      {
        binding: 4,
        visibility: GPUShaderStage.FRAGMENT,
        buffer: { type: 'uniform' },
      },
      {
        binding: 5,
        visibility: GPUShaderStage.VERTEX,
        buffer: { type: 'read-only-storage' },
      },
    ],
  });
  const sceneBindGroup = device.createBindGroup({
    layout: sceneBindGroupLayout,
    entries: [
      { binding: 0, resource: { buffer: cameraBuffer } },
      { binding: 1, resource: sampler },
      { binding: 2, resource: cardinalTexture.createView() },
      { binding: 3, resource: diagonalTexture.createView() },
      { binding: 4, resource: { buffer: paramsBuffer } },
      { binding: 5, resource: { buffer: rectsBuffer } },
    ],
  });

  console.log("Creating pipeline");
  const scenePipelineLayout = device.createPipelineLayout({
    bindGroupLayouts: [sceneBindGroupLayout],
  });
  const scenePipeline = device.createRenderPipeline({
    layout: scenePipelineLayout,
    vertex: {
      module: shaderModule,
      entryPoint: 'vs_scene',
      buffers: [{
        arrayStride: 5 * 4, // 5 floats (x,y,z)(u,v), 4 bytes each (f32)
        attributes: [
          {
            shaderLocation: 0,
            offset: 0,
            format: 'float32x3',
          },
          {
            shaderLocation: 1,
            offset: 3 * 4,
            format: 'float32x2',
          },
        ]
      }, {
        arrayStride: INSTANCE_FLOATS * 4, // x, height, z, tile number
        stepMode: 'instance',
        attributes: [
          {
            shaderLocation: 2,
            offset: 0,
            format: 'float32x4',
          },
        ]
      }]
    },
    fragment: {
      module: shaderModule,
      entryPoint: 'fs_scene',
      targets: [{ format: format }],
    },
    depthStencil: DEPTH_STATE,
    primitive: {
      topology: 'triangle-list',
      frontFace: 'ccw',
      cullMode: 'back',
    }
  });

  return {
    vertexBuffer,
    indexBuffer,
    indexCount: 6, // of a whole quad
    gableIndices: { left: 6, right: 9 }, // where each one's three indices start
    instanceBuffer,
    instanceCount: 0, // set by setWorld()
    cameraBuffer,
    paramsBuffer,
    rectsBuffer,
    pipeline: scenePipeline,
    bindGroup: sceneBindGroup,
    sampler,
  };
}

// Buffers, texture, bind group and pipeline for the walls or the sloped roofs.
// Each is an instanced draw in the scene pass, and they share a data layout.
//
// @param {GPUDevice} device
// @param {{bitmap: ImageBitmap, shaderModule: GPUShaderModule,
//          vertexEntry: string, fragmentEntry: string}} source
// @param {string} format
// @param {object} scene         shares its camera, sampler and index buffer
// @param {number} typeCount     number of wall or roof types
// @param {number} maxInstances  most of them in any scene
// @returns {object} resources consumed by renderFrame
function createSurfaceResources(device, source, format, scene, typeCount, maxInstances) {
  const { bitmap, shaderModule, vertexEntry, fragmentEntry } = source;

  // s, t, height below the top edge. In the same order as the floor quad's
  // corners, so the index buffer is shared: lower left, lower right, upper
  // right, upper left.
  const vertices = new Float32Array([
    0, 1, LEVEL_HEIGHT,
    1, 1, LEVEL_HEIGHT,
    1, 0, 0,
    0, 0, 0,
  ]);
  const vertexBuffer = device.createBuffer({
    size: vertices.byteLength,
    usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST,
  });
  device.queue.writeBuffer(vertexBuffer, 0, vertices);

  // Filled by setWorld(), whatever the view.
  const instanceBuffer = device.createBuffer({
    size: maxInstances * WALL_INSTANCE_FLOATS * 4,
    usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST,
  });
  // Rewritten every frame for the current view.
  const cellsBuffer = device.createBuffer({
    size: typeCount * 4 * 12 * 4, // four directions of 12 floats per type
    usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
  });

  const bindGroupLayout = device.createBindGroupLayout({
    entries: [
      {
        binding: 0,
        visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT,
        buffer: { type: 'uniform' },
      },
      { binding: 1, visibility: GPUShaderStage.FRAGMENT, sampler: {} },
      { binding: 2, visibility: GPUShaderStage.FRAGMENT, texture: {} },
      {
        binding: 3,
        visibility: GPUShaderStage.VERTEX,
        buffer: { type: 'read-only-storage' },
      },
    ],
  });
  const bindGroup = device.createBindGroup({
    layout: bindGroupLayout,
    entries: [
      { binding: 0, resource: { buffer: scene.cameraBuffer } },
      { binding: 1, resource: scene.sampler },
      { binding: 2, resource: createImageTexture(device, bitmap).createView() },
      { binding: 3, resource: { buffer: cellsBuffer } },
    ],
  });

  const pipeline = device.createRenderPipeline({
    layout: device.createPipelineLayout({ bindGroupLayouts: [bindGroupLayout] }),
    vertex: {
      module: shaderModule,
      entryPoint: vertexEntry,
      buffers: [{
        arrayStride: 3 * 4,
        attributes: [{ shaderLocation: 0, offset: 0, format: 'float32x3' }],
      }, {
        arrayStride: WALL_INSTANCE_FLOATS * 4,
        stepMode: 'instance',
        attributes: [
          { shaderLocation: 1, offset: 0, format: 'float32x3' },     // corner
          { shaderLocation: 2, offset: 3 * 4, format: 'float32x2' }, // right
          { shaderLocation: 3, offset: 5 * 4, format: 'float32' },   // cell index
        ],
      }],
    },
    fragment: {
      module: shaderModule,
      entryPoint: fragmentEntry,
      targets: [{ format }],
    },
    depthStencil: DEPTH_STATE,
    // Culling hides the ones that face away from the camera.
    primitive: { topology: 'triangle-list', frontFace: 'ccw', cullMode: 'back' },
  });

  return {
    vertexBuffer,
    instanceBuffer,
    instanceCount: 0, // set by setWorld()
    cellsBuffer,
    pipeline,
    bindGroup,
  };
}

// Buffers, texture, bind group and pipeline for the sprites, which are the
// last instanced draw in the scene pass.
//
// @param {GPUDevice} device
// @param {{spritesBitmap: ImageBitmap, shaderModule: GPUShaderModule}} assets
// @param {string} format
// @param {object} scene        shares its camera, sampler and index buffer
// @param {number} spriteCount  number of sprite types
// @param {number} maxObjects   most objects in any world
// @returns {object} sprite resources consumed by renderFrame
function createSpriteResources(device, assets, format, scene, spriteCount, maxObjects) {
  const { spritesBitmap, shaderModule } = assets;

  // Right and up from the lower left, in the same order as the floor quad's
  // corners, so the index buffer is shared.
  const vertices = new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]);
  const vertexBuffer = device.createBuffer({
    size: vertices.byteLength,
    usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST,
  });
  device.queue.writeBuffer(vertexBuffer, 0, vertices);

  // Filled by setWorld(), whatever the view. A buffer can't be empty.
  const instanceBuffer = device.createBuffer({
    size: Math.max(1, maxObjects) * SPRITE_INSTANCE_FLOATS * 4,
    usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST,
  });
  // Rewritten every frame for the current view.
  const cellsBuffer = device.createBuffer({
    size: spriteCount * CELLS_PER_SPRITE * 8 * 4, // 8 floats per cell
    usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
  });

  const bindGroupLayout = device.createBindGroupLayout({
    entries: [
      {
        binding: 0,
        visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT,
        buffer: { type: 'uniform' },
      },
      { binding: 1, visibility: GPUShaderStage.FRAGMENT, sampler: {} },
      { binding: 2, visibility: GPUShaderStage.FRAGMENT, texture: {} },
      {
        binding: 3,
        visibility: GPUShaderStage.VERTEX,
        buffer: { type: 'read-only-storage' },
      },
    ],
  });
  const bindGroup = device.createBindGroup({
    layout: bindGroupLayout,
    entries: [
      { binding: 0, resource: { buffer: scene.cameraBuffer } },
      { binding: 1, resource: scene.sampler },
      { binding: 2, resource: createImageTexture(device, spritesBitmap).createView() },
      { binding: 3, resource: { buffer: cellsBuffer } },
    ],
  });

  const pipeline = device.createRenderPipeline({
    layout: device.createPipelineLayout({ bindGroupLayouts: [bindGroupLayout] }),
    vertex: {
      module: shaderModule,
      entryPoint: 'vs_sprite',
      constants: {
        BUFFER_WIDTH,
        BUFFER_HEIGHT,
        PIXEL_HEIGHT: worldHeight(1),
        NUDGE: SPRITE_NUDGE,
        ORDER_STEP: SPRITE_ORDER_STEP,
      },
      buffers: [{
        arrayStride: 2 * 4,
        attributes: [{ shaderLocation: 0, offset: 0, format: 'float32x2' }],
      }, {
        arrayStride: SPRITE_INSTANCE_FLOATS * 4,
        stepMode: 'instance',
        attributes: [
          { shaderLocation: 1, offset: 0, format: 'float32x3' },   // feet
          { shaderLocation: 2, offset: 3 * 4, format: 'float32' }, // cell index
          { shaderLocation: 3, offset: 4 * 4, format: 'float32' }, // steps forward
        ],
      }],
    },
    fragment: {
      module: shaderModule,
      entryPoint: 'fs_sprite',
      targets: [{ format }],
    },
    depthStencil: DEPTH_STATE,
    primitive: { topology: 'triangle-list', frontFace: 'ccw', cullMode: 'back' },
  });

  return {
    vertexBuffer,
    instanceBuffer,
    instanceCount: 0, // set by setWorld()
    cellsBuffer,
    pipeline,
    bindGroup,
  };
}

// Pipeline and bind group for the present pass, which upscales the internal
// buffer to the canvas. The present pipeline is deliberately vertex-buffer
// free: vs_present generates one large triangle from vertex_index alone.
//
// @param {GPUDevice} device
// @param {{shaderModule: GPUShaderModule}} assets
// @param {string} format
// @param {GPUTextureView} sceneTextureView
// @param {GPUSampler} sampler  shared with the scene pass; both sample
//                             nearest-filtered, so one instance serves both
// @returns {object} present resources consumed by renderFrame
function createPresentResources(device, assets, format, sceneTextureView, sampler) {
  const { shaderModule } = assets;

  // [originU, originV, sizeU, sizeV], rewritten each frame as the crop moves.
  const windowBuffer = device.createBuffer({
    size: 4 * 4,
    usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
  });

  console.log("Creating presentation bindgroup layout");
  const presentBindGroupLayout = device.createBindGroupLayout({
    entries: [
      { binding: 0, visibility: GPUShaderStage.FRAGMENT, sampler: {} },
      { binding: 1, visibility: GPUShaderStage.FRAGMENT, texture: {} },
      {
        binding: 2,
        visibility: GPUShaderStage.FRAGMENT,
        buffer: { type: 'uniform' },
      },
    ]
  });
  const presentBindGroup = device.createBindGroup({
    layout: presentBindGroupLayout,
    entries: [
      { binding: 0, resource: sampler },
      { binding: 1, resource: sceneTextureView },
      { binding: 2, resource: { buffer: windowBuffer } },
    ],
  });

  const presentPipelineLayout = device.createPipelineLayout({
    bindGroupLayouts: [presentBindGroupLayout],
  });
  const presentPipeline = device.createRenderPipeline({
    layout: presentPipelineLayout,
    vertex: {
      module: shaderModule,
      entryPoint: 'vs_present',
      buffers: [],
    },
    fragment: {
      module: shaderModule,
      entryPoint: 'fs_present',
      targets: [{ format: format }],
    },
    primitive: {
      topology: 'triangle-list',
      frontFace: 'ccw',
      cullMode: 'back',
    },
  });

  return {
    pipeline: presentPipeline,
    bindGroup: presentBindGroup,
    windowBuffer,
  };
}

// Select a world and one of its floors, and upload their instances. This is the
// only write to the instance buffers. A new world is centred on screen.
function setWorld(worldIndex, layoutIndex) {
  const world = state.worlds[worldIndex];
  if (worldIndex !== state.worldIndex) {
    state.layouts = floorLayouts(world, state.tileNames);
    state.viewTarget.set([world.width / 2, 0, world.depth / 2]);
    state.obstacles = world.player === null
      ? null : findObstacles(world, state.manifest, world.player);
  }
  state.worldIndex = worldIndex;
  state.layoutIndex = layoutIndex;
  state.surfaces = sceneSurfaces(
    world.blocks, state.layouts[layoutIndex], state.tileNames, world.slopes,
  );
  const { floors, walls, slopes, gables } = state.surfaces;
  // The gables follow the walls in their buffer, by which side is tall.
  const [left, right] = ['left', 'right'].map((side) => gables.filter(({ tall }) => tall === side));
  const { queue } = state.device;
  queue.writeBuffer(state.scene.instanceBuffer, 0, floorInstances(floors));
  queue.writeBuffer(state.walls.instanceBuffer, 0, wallInstances(
    [...walls, ...left, ...right], state.wallNames,
  ));
  queue.writeBuffer(state.roofs.instanceBuffer, 0, roofInstances(slopes, state.roofNames));
  state.scene.instanceCount = floors.length;
  state.walls.instanceCount = walls.length;
  state.walls.gableCounts = { left: left.length, right: right.length };
  state.roofs.instanceCount = slopes.length;

  uploadObjects(world);
}

// Send where a world's objects are, and which way they face, to the GPU.
function uploadObjects({ objects }) {
  state.device.queue.writeBuffer(
    state.sprites.instanceBuffer, 0, spriteInstances(objects, state.spriteNames),
  );
  state.sprites.instanceCount = objects.length;
}

// Move the current world's player, if it has one, the way the held keys point.
// The new position is kept in the world, so it's still there after changing
// worlds and back. It waits while the view turns.
function walkPlayer(seconds) {
  if (state.heading.step !== 0) return;
  const world = state.worlds[state.worldIndex];
  if (world.player === null) return;
  const heading = walkHeading(state.held, VIEWS[state.heading.viewIndex].azimuth);
  const player = world.objects[world.player];
  if (heading === null && player.walked === undefined) return; // already standing
  world.objects[world.player] = walk(player, heading, seconds, state.obstacles);
  uploadObjects(world);
}

// Work out the camera for this frame, and what to draw with it.
//
// A still view is drawn once. During a turn the scene is drawn with the old
// view's cells, and then again on top with the new view's, only where a pixel has
// switched. Sprites use the nearer view's pictures in both.
//
// @returns {{placed: import('./projection.mjs').PlacedCamera,
//            pictures: import('./projection.mjs').View, isTurning: boolean,
//            draws: {cells: import('./projection.mjs').View,
//                    otherCells: import('./projection.mjs').View,
//                    switched: number}[]}}
function placeCurrentView() {
  const { viewIndex, step, done } = state.heading;
  const { objects, player: playerIndex } = state.worlds[state.worldIndex];
  const player = playerIndex === null ? null : objects[playerIndex];
  const options = { snap: state.snap };
  const place = (view) => (player === null
    ? placeCamera(view, state.viewTarget, options)
    : followCamera(view, player, state.manifest, options));

  const from = VIEWS[viewIndex];
  if (step === 0) {
    const draws = [{ cells: from, otherCells: from, switched: 1 }];
    return { placed: place(from), pictures: from, isTurning: false, draws };
  }

  const to = VIEWS[neighbour(viewIndex, step)];
  const pictures = done < 0.5 ? from : to;
  const turned = turnCamera(place(from), place(to), done);
  const placed = player === null ? turned : aimAtObject(
    turned.cameraView, player, spritePicture(state.manifest, player, pictures.azimuth),
  );
  const draws = [
    { cells: from, otherCells: to, switched: 1 },
    { cells: to, otherCells: from, switched: done },
  ];
  return { placed, pictures, isTurning: true, draws };
}

// Encode and submit one scene pass into the internal buffer, with the current
// camera. isOnTop keeps the picture that is there, but not its depths. Each pass
// is submitted by itself, because the next one rewrites the same buffers.
function drawScene({ cells, otherCells, switched }, { pictures, isTurning, isOnTop }) {
  state.device.queue.writeBuffer(state.scene.cameraBuffer, 0, new Float32Array([
    ...createCamera(state.cameraView), isTurning ? 1 : 0, switched, 0, 0,
  ]));
  state.device.queue.writeBuffer(state.scene.paramsBuffer, 0, sceneParams(cells.azimuth));
  state.device.queue.writeBuffer(state.scene.rectsBuffer, 0, tileRects(
    state.manifest, state.tileNames, cells.azimuth,
  ));
  state.device.queue.writeBuffer(state.walls.cellsBuffer, 0, wallCells(
    state.manifest, state.wallNames, cells.azimuth, otherCells.azimuth,
  ));
  state.device.queue.writeBuffer(state.roofs.cellsBuffer, 0, roofCells(
    state.manifest, state.roofNames, cells.azimuth, otherCells.azimuth,
  ));
  state.device.queue.writeBuffer(state.sprites.cellsBuffer, 0, spriteCells(
    state.manifest, state.spriteNames, pictures.azimuth, state.clock,
  ));

  const commandEncoder = state.device.createCommandEncoder();

  const scenePassEncoder = commandEncoder.beginRenderPass({
    colorAttachments: [{
      view: state.sceneTextureView,
      clearValue: { r: 0, g: 0, b: 0, a: 1 },
      loadOp: isOnTop ? 'load' : 'clear',
      storeOp: 'store',
    }],
    depthStencilAttachment: {
      view: state.depthTextureView,
      depthClearValue: 0,
      depthLoadOp: 'clear',
      depthStoreOp: 'discard',
    },
  });
  scenePassEncoder.setViewport(0, 0, BUFFER_WIDTH, BUFFER_HEIGHT, 0, 1);
  scenePassEncoder.setVertexBuffer(0, state.scene.vertexBuffer);
  scenePassEncoder.setVertexBuffer(1, state.scene.instanceBuffer);
  scenePassEncoder.setIndexBuffer(state.scene.indexBuffer, 'uint16');
  scenePassEncoder.setPipeline(state.scene.pipeline);
  scenePassEncoder.setBindGroup(0, state.scene.bindGroup);
  scenePassEncoder.drawIndexed(state.scene.indexCount, state.scene.instanceCount);

  // The walls share the index buffer.
  scenePassEncoder.setVertexBuffer(0, state.walls.vertexBuffer);
  scenePassEncoder.setVertexBuffer(1, state.walls.instanceBuffer);
  scenePassEncoder.setPipeline(state.walls.pipeline);
  scenePassEncoder.setBindGroup(0, state.walls.bindGroup);
  scenePassEncoder.drawIndexed(state.scene.indexCount, state.walls.instanceCount);

  // The gables are half walls, one triangle each, further on in the same buffer.
  const { instanceCount, gableCounts } = state.walls;
  const { gableIndices } = state.scene;
  scenePassEncoder.drawIndexed(3, gableCounts.left, gableIndices.left, 0, instanceCount);
  scenePassEncoder.drawIndexed(
    3, gableCounts.right, gableIndices.right, 0, instanceCount + gableCounts.left,
  );

  // The slopes share the index buffer too.
  scenePassEncoder.setVertexBuffer(0, state.roofs.vertexBuffer);
  scenePassEncoder.setVertexBuffer(1, state.roofs.instanceBuffer);
  scenePassEncoder.setPipeline(state.roofs.pipeline);
  scenePassEncoder.setBindGroup(0, state.roofs.bindGroup);
  scenePassEncoder.drawIndexed(state.scene.indexCount, state.roofs.instanceCount);

  // So do the sprites. The depth test puts them in order.
  scenePassEncoder.setVertexBuffer(0, state.sprites.vertexBuffer);
  scenePassEncoder.setVertexBuffer(1, state.sprites.instanceBuffer);
  scenePassEncoder.setPipeline(state.sprites.pipeline);
  scenePassEncoder.setBindGroup(0, state.sprites.bindGroup);
  scenePassEncoder.drawIndexed(state.scene.indexCount, state.sprites.instanceCount);
  scenePassEncoder.end();
  state.device.queue.submit([commandEncoder.finish()]);
}

// Encode and submit exactly one frame: one or two scene passes into the internal
// buffer, then the present pass from that buffer to the canvas.
//
// The camera matrix is recomputed and re-uploaded every frame rather than
// cached. At this scale that is free, and it means edits to heading or
// viewTarget take effect on the next frame with no invalidation step.
function renderFrame() {
  const { placed, pictures, isTurning, draws } = placeCurrentView();
  state.cameraView = placed.cameraView;
  state.cropOffset = placed.cropOffset;

  draws.forEach((draw, i) => {
    drawScene(draw, { pictures, isTurning, isOnTop: i > 0 });
  });
  state.device.queue.writeBuffer(state.present.windowBuffer, 0, placed.windowRect);

  // There can be no async calls between getting the canvas texture and
  // queueing the commands.
  const canvasTexture = state.context.getCurrentTexture();
  const canvasTextureView = canvasTexture.createView();

  const commandEncoder = state.device.createCommandEncoder();
  const presentPassEncoder = commandEncoder.beginRenderPass({
    colorAttachments: [{
      view: canvasTextureView,
      clearValue: { r: 0, g: 0, b: 0, a: 1 },
      loadOp: 'clear',
      storeOp: 'store',
    }]
  });
  presentPassEncoder.setViewport(0, 0, canvas.width, canvas.height, 0, 1);
  presentPassEncoder.setPipeline(state.present.pipeline);
  presentPassEncoder.setBindGroup(0, state.present.bindGroup);
  presentPassEncoder.draw(3);
  presentPassEncoder.end();

  state.device.queue.submit([commandEncoder.finish()]);
}

// The most walking and turning that one frame can do, in seconds.
const MAX_FRAME_SECONDS = 0.1;

// Drive renderFrame from the display's refresh. Only GPU *resources* are
// created during init; per-frame work is moving, encoding and submission.
function startRenderLoop() {
  let last = null;
  requestAnimationFrame(function loop(now) {
    // After a long pause, such as a hidden tab, don't move all of it at once.
    const seconds = Math.min((now - (last ?? now)) / 1000, MAX_FRAME_SECONDS);
    state.clock += seconds;
    state.heading = advanceTurn(state.heading, seconds);
    walkPlayer(seconds);
    last = now;
    renderFrame();
    requestAnimationFrame(loop);
  });
}

const ARROW_KEYS = {
  ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right',
};

// Controls. E and Q turn the view. The rest are for debugging: V jumps to the next
// view; T cycles the floor layouts;
// B cycles the worlds; G turns snapping the camera to its grid off and on.
// Arrows walk the player. In worlds without one they nudge the continuous view
// target (Shift = quarter step), so the camera snaps at cell boundaries while the
// crop window slides continuously.
function installViewDebugKeys() {
  window.addEventListener('keyup', ({ key }) => {
    if (key in ARROW_KEYS) state.held[ARROW_KEYS[key]] = false;
  });
  // A key released while the page is out of focus sends no keyup.
  window.addEventListener('blur', () => {
    for (const key of Object.keys(state.held)) state.held[key] = false;
  });

  window.addEventListener('keydown', (event) => {
    // Leave the browser's own shortcuts alone, such as Ctrl+S.
    if (event.ctrlKey || event.altKey || event.metaKey) return;
    const key = event.key.toLowerCase();

    if (key === 'v') {
      jumpToView(neighbour(state.heading.viewIndex, 1));
      const { viewIndex } = state.heading;
      const view = VIEWS[viewIndex];
      console.log(
        `[view] index=${viewIndex} azimuth=${view.azimuth} kind=${view.kind}`,
      );
      return;
    }

    if (key === 'e' || key === 'q') {
      // Holding the key down is one press.
      if (!event.repeat) state.heading = pressTurn(state.heading, key === 'e' ? 1 : -1);
      return;
    }

    if (key === 't') {
      setWorld(state.worldIndex, (state.layoutIndex + 1) % state.layouts.length);
      console.log(
        `[layout] index=${state.layoutIndex} name=${state.layouts[state.layoutIndex].name}`,
      );
      return;
    }

    if (key === 'b') {
      setWorld((state.worldIndex + 1) % state.worlds.length, state.layoutIndex);
      console.log(`[world] index=${state.worldIndex} name=${state.worlds[state.worldIndex].name}`);
      return;
    }

    if (key === 'g') {
      state.snap = !state.snap;
      console.log(`[snap] ${state.snap ? 'on' : 'off'}`);
      return;
    }

    if (!(event.key in ARROW_KEYS)) return;
    event.preventDefault();
    state.held[ARROW_KEYS[event.key]] = true;
    if (state.worlds[state.worldIndex].player !== null) return; // walkPlayer() does the rest
    if (state.heading.step !== 0) return; // the target waits during a turn

    const step = event.shiftKey ? 0.0025 : 0.01;
    let dx = 0;
    let dz = 0;

    switch (event.key) {
      case 'ArrowLeft':  dx = -step; break;
      case 'ArrowRight': dx = step;  break;
      case 'ArrowUp':    dz = -step; break;
      case 'ArrowDown':  dz = step;  break;
    }

    state.viewTarget[0] += dx;
    state.viewTarget[2] += dz;
    console.log(
      `[target] x=${state.viewTarget[0].toFixed(3)} z=${state.viewTarget[2].toFixed(3)}`,
    );
  });
}

// Create the canvas we will be working with
console.log("Creating canvas");
const demoDiv = document.getElementById("demo");
const help = document.getElementById("help");
const canvas = document.createElement('canvas');
canvas.id = 'demoCanvas';
resizeCanvas();
demoDiv.appendChild(canvas);
window.addEventListener('resize', resizeCanvas);

// Make the picture as large as fits above the help line. Only the present pass
// depends on this size. The render loop draws again before the page is shown.
function resizeCanvas() {
  const { clientWidth, clientHeight } = document.documentElement;
  const fit = fitPicture({
    width: clientWidth,
    height: clientHeight - help.offsetHeight,
    pixelRatio: window.devicePixelRatio,
  });
  // Setting a size clears the canvas, even if it's the same size.
  if (canvas.width !== fit.width) canvas.width = fit.width;
  if (canvas.height !== fit.height) canvas.height = fit.height;
  canvas.style.width = `${fit.cssWidth}px`;
  canvas.style.height = `${fit.cssHeight}px`;
}

// Show a message in place of the picture.
function showFailure(error) {
  const message = document.getElementById("message");
  message.textContent = failureMessage(error);
  message.hidden = false;
  help.hidden = true;
  demoDiv.hidden = true;
}

// Create all GPU resources. Creation happens exactly once; nothing here is
// called again on subsequent frames.
async function init() {
  const gpu = await initGPU();
  state.device = gpu.device;
  state.context = gpu.context;
  state.format = gpu.format;

  const assets = await createAssets(state.device);
  state.manifest = assets.manifest;
  state.sheets = {
    cardinal: readPixels(assets.cardinalBitmap),
    diagonal: readPixels(assets.diagonalBitmap),
    walls: readPixels(assets.wallsBitmap),
    roofs: readPixels(assets.roofsBitmap),
    sprites: readPixels(assets.spritesBitmap),
  };
  state.tileNames = tileNames(state.manifest);
  state.wallNames = wallNames(state.manifest);
  state.roofNames = roofNames(state.manifest);
  state.spriteNames = spriteNames(state.manifest);
  state.worlds = assets.worlds;

  state.sceneTexture = createSceneTexture(state.device, state.format);
  state.sceneTextureView = state.sceneTexture.createView();
  state.depthTextureView = state.device.createTexture({
    size: [BUFFER_WIDTH, BUFFER_HEIGHT],
    format: DEPTH_FORMAT,
    usage: GPUTextureUsage.RENDER_ATTACHMENT,
  }).createView();

  // The scene pass owns the sampler and hands it back; the present pass
  // samples the same internal buffer with the same filter, so both bind the
  // one instance rather than creating two identical ones.
  // The instance buffers are sized for the largest world.
  const everyWorld = state.worlds.map((world) => (
    sceneSurfaces(world.blocks, world, state.tileNames, world.slopes)
  ));
  state.scene = createSceneResources(
    state.device, assets, state.format, state.tileNames.length,
    Math.max(...everyWorld.map(({ floors }) => floors.length)),
  );
  const { shaderModule, wallsBitmap, roofsBitmap } = assets;
  state.walls = createSurfaceResources(
    state.device,
    { bitmap: wallsBitmap, shaderModule, vertexEntry: 'vs_wall', fragmentEntry: 'fs_wall' },
    state.format, state.scene, state.wallNames.length,
    Math.max(...everyWorld.map(({ walls, gables }) => walls.length + gables.length)),
  );
  state.roofs = createSurfaceResources(
    state.device,
    { bitmap: roofsBitmap, shaderModule, vertexEntry: 'vs_roof', fragmentEntry: 'fs_roof' },
    state.format, state.scene, state.roofNames.length,
    Math.max(...everyWorld.map(({ slopes }) => slopes.length)),
  );
  state.sprites = createSpriteResources(
    state.device, assets, state.format, state.scene, state.spriteNames.length,
    Math.max(...state.worlds.map(({ objects }) => objects.length)),
  );
  setWorld(WORLD_FILES.indexOf(START_WORLD), 0); // on its own terrain
  state.present = createPresentResources(
    state.device, assets, state.format, state.sceneTextureView, state.scene.sampler,
  );

  installViewDebugKeys();

  console.log("Init complete");
}

init()
  .then(async () => {
    // Render one frame and fingerprint it, so the console opens with the
    // startup baseline in notes/snapshot-baselines.md. Log both the full buffer
    // and the visible crop, then hand over to the loop.
    renderFrame();
    await snapshot();
    await snapshot({ window: true });
    startRenderLoop();
  })
  .catch((err) => {
    console.error(err);
    showFailure(err);
  });
