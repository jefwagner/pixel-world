//-------------------
// pass 1 -> scene
//-------------------

// Uniforms for first pass
// turning:  1 during a turn between views, 0 in a still view
// switched: how much of the turn is done while drawing the new view's cells over
//           the old view's, which skips the pixels that haven't switched yet.
//           Otherwise 1, which skips nothing
struct Uniforms {
    cameraMatrix: mat4x4<f32>,
    turning: f32,
    switched: f32,
};

// Per-view UV-to-texel transform for the first pass, shared by every tile.
// transform: m00, m01, m10, m11
// cell:      offsetX, offsetY, cellWidth, cellHeight
// flags:     x = 1 for the diagonal sheet, 0 for cardinal
struct SceneParams {
    transform: vec4<f32>,
    cell: vec4<f32>,
    flags: vec4<f32>,
};

// Bindings for first pass
@group(0) @binding(0) var<uniform> uniforms: Uniforms;
@group(0) @binding(1) var mySampler: sampler;
@group(0) @binding(2) var cardinalTexture: texture_2d<f32>;
@group(0) @binding(3) var diagonalTexture: texture_2d<f32>;
@group(0) @binding(4) var<uniform> sceneParams: SceneParams;
// Atlas u0, v0, u1, v1 of each tile's cell for the current view, by tile number
@group(0) @binding(5) var<storage, read> tileRects: array<vec4<f32>>;

// Output for first pass
struct VertexOutput {
    @builtin(position) clip_position: vec4<f32>,
    @location(0) uv: vec2<f32>,
    @location(1) @interpolate(flat) rect: vec4<f32>,
};

// Place one floor or roof tile. instance = x, height, z, tile number
@vertex
fn vs_scene(
    @location(0) position: vec3<f32>,
    @location(1) uv: vec2<f32>,
    @location(2) instance: vec4<f32>
) -> VertexOutput {
    var out: VertexOutput;
    let world = position + instance.xyz;
    out.clip_position = uniforms.cameraMatrix * vec4<f32>(world, 1.0);
    out.uv = uv;
    out.rect = tileRects[u32(instance.w)];
    return out;
}

// Whether a pixel shows the cells being drawn, as hasSwitched() in turning.mjs.
// position is the fragment's, in pixels of the scene buffer
fn hasSwitched(position: vec4<f32>) -> bool {
    var order = array<f32, 16>(
        0.0, 8.0, 2.0, 10.0,
        12.0, 4.0, 14.0, 6.0,
        3.0, 11.0, 1.0, 9.0,
        15.0, 7.0, 13.0, 5.0,
    );
    let pixel = vec2<u32>(position.xy) % 4u;
    return uniforms.switched > (order[pixel.y * 4u + pixel.x] + 0.5) / 16.0;
}

// The middle of the nearest filled texel in a floor cell, as nearestFloorTexel()
// in tiles.mjs. During a turn some samples fall just outside the filled shape
fn nearestFloorTexel(cell: vec2<f32>, size: vec2<f32>, isDiagonal: bool) -> vec2<f32> {
    let row = clamp(floor(cell.y), 0.0, size.y - 1.0);
    let half = select(size.x * 0.5, 2.0 + 2.0 * min(row, size.y - 1.0 - row), isDiagonal);
    let left = size.x * 0.5 - half;
    let column = clamp(floor(cell.x), left, left + 2.0 * half - 1.0);
    return vec2<f32>(column, row) + 0.5;
}

// Map square UV to the authored view cell, then sample it 1:1
@fragment
fn fs_scene(
    @builtin(position) position: vec4<f32>,
    @location(0) uv: vec2<f32>,
    @location(1) @interpolate(flat) rect: vec4<f32>
) -> @location(0) vec4<f32> {
	let t = sceneParams.transform;
	var cell = vec2<f32>(
		t.x * uv.x + t.y * uv.y,
		t.z * uv.x + t.w * uv.y,
	) + sceneParams.cell.xy;
	if (uniforms.turning > 0.5) {
		cell = nearestFloorTexel(cell, sceneParams.cell.zw, sceneParams.flags.x > 0.5);
	}
	let cellUv = cell / sceneParams.cell.zw;
	let atlasUv = mix(rect.xy, rect.zw, cellUv);

	var colour: vec4<f32>;
	if (sceneParams.flags.x > 0.5) {
		colour = textureSample(diagonalTexture, mySampler, atlasUv);
	} else {
		colour = textureSample(cardinalTexture, mySampler, atlasUv);
	}
	if (!hasSwitched(position)) {
		discard;
	}
	return colour;
}

// Walls: a second draw in the same pass. It shares the camera and the sampler.

// One wall as seen from one direction, for the current view
// transform: m00, m01, m10, m11
// cell:      offsetX, offsetY, cellWidth, cellHeight
// rect:      atlas u0, v0, u1, v1
struct WallCell {
    transform: vec4<f32>,
    cell: vec4<f32>,
    rect: vec4<f32>,
};
@group(0) @binding(2) var wallTexture: texture_2d<f32>;
@group(0) @binding(3) var<storage, read> wallCells: array<WallCell>;

struct WallOutput {
    @builtin(position) clip_position: vec4<f32>,
    @location(0) st: vec2<f32>,
    @location(1) @interpolate(flat) transform: vec4<f32>,
    @location(2) @interpolate(flat) cell: vec4<f32>,
    @location(3) @interpolate(flat) rect: vec4<f32>,
};

// Place one wall. vertex = s, t, height below the wall's top edge;
// corner = its top-left corner, right = its direction along x and z
@vertex
fn vs_wall(
    @location(0) vertex: vec3<f32>,
    @location(1) corner: vec3<f32>,
    @location(2) right: vec2<f32>,
    @location(3) cellIndex: f32
) -> WallOutput {
    let along = vertex.x * vec3<f32>(right.x, 0.0, right.y);
    let world = corner + along - vec3<f32>(0.0, vertex.z, 0.0);
    let wallCell = wallCells[u32(cellIndex)];
    var out: WallOutput;
    out.clip_position = uniforms.cameraMatrix * vec4<f32>(world, 1.0);
    out.st = vertex.xy;
    out.transform = wallCell.transform;
    out.cell = wallCell.cell;
    out.rect = wallCell.rect;
    return out;
}

// The same for a wall cell, as nearestWallTexel() in walls.mjs. slant is above 0
// for a left cell, below 0 for a right one, and 0 for the front
fn nearestWallTexel(cell: vec2<f32>, width: f32, slant: f32) -> vec2<f32> {
    let column = clamp(floor(cell.x), 0.0, width - 1.0);
    var top = 0.0;
    if (slant > 0.0) {
        top = floor(column / 2.0);
    } else if (slant < 0.0) {
        top = floor((9.0 - column) / 2.0);
    }
    let row = clamp(floor(cell.y), top, top + 11.0);
    return vec2<f32>(column, row) + 0.5;
}

// Map wall UV to its cell, then sample it 1:1
@fragment
fn fs_wall(in: WallOutput) -> @location(0) vec4<f32> {
    let t = in.transform;
    var cell = vec2<f32>(
        t.x * in.st.x + t.y * in.st.y,
        t.z * in.st.x + t.w * in.st.y,
    ) + in.cell.xy;
    if (uniforms.turning > 0.5) {
        cell = nearestWallTexel(cell, in.cell.z, t.z);
    }
    let atlasUv = mix(in.rect.xy, in.rect.zw, cell / in.cell.zw);
    let colour = textureSample(wallTexture, mySampler, atlasUv);
    if (!hasSwitched(in.clip_position)) {
        discard;
    }
    return colour;
}

// Roofs: slopes, drawn with the walls' layout but their own texture and cells.
// Gables are half walls, so they are drawn with the walls.

// Place one slope. vertex = s, t, height below the ridge; corner = the left end
// of its ridge, right = the direction along the ridge. It leans out by one tile,
// to the side that a wall there would face
@vertex
fn vs_roof(
    @location(0) vertex: vec3<f32>,
    @location(1) corner: vec3<f32>,
    @location(2) right: vec2<f32>,
    @location(3) cellIndex: f32
) -> WallOutput {
    let along = vertex.x * vec3<f32>(right.x, 0.0, right.y);
    let lean = vertex.y * vec3<f32>(-right.y, 0.0, right.x);
    let world = corner + along + lean - vec3<f32>(0.0, vertex.z, 0.0);
    let roofCell = wallCells[u32(cellIndex)];
    var out: WallOutput;
    out.clip_position = uniforms.cameraMatrix * vec4<f32>(world, 1.0);
    out.st = vertex.xy;
    out.transform = roofCell.transform;
    out.cell = roofCell.cell;
    out.rect = roofCell.rect;
    return out;
}

// Map a slope's UV to its cell, then sample it 1:1. During a turn, stay inside
// the cell, as nearestRoofTexel() in roofs.mjs
@fragment
fn fs_roof(in: WallOutput) -> @location(0) vec4<f32> {
    let t = in.transform;
    var cell = vec2<f32>(
        t.x * in.st.x + t.y * in.st.y,
        t.z * in.st.x + t.w * in.st.y,
    ) + in.cell.xy;
    if (uniforms.turning > 0.5) {
        cell = clamp(floor(cell), vec2<f32>(0.0), in.cell.zw - 1.0) + 0.5;
    }
    let atlasUv = mix(in.rect.xy, in.rect.zw, cell / in.cell.zw);
    let colour = textureSample(wallTexture, mySampler, atlasUv);
    if (!hasSwitched(in.clip_position)) {
        discard;
    }
    return colour;
}

// Sprites: a fourth draw in the same pass. They stand upright and face the camera
// in x and z. The camera and the sampler are shared.

// One sprite facing one way, for the current view
// rect: atlas u0, v0, u1, v1
// size: width and height in pixels
struct SpriteCell {
    rect: vec4<f32>,
    size: vec4<f32>,
};
@group(0) @binding(2) var spriteTexture: texture_2d<f32>;
@group(0) @binding(3) var<storage, read> spriteCells: array<SpriteCell>;

// Set by demo.js from the same constants that sprites.mjs uses
override BUFFER_WIDTH: f32;
override BUFFER_HEIGHT: f32;
override PIXEL_HEIGHT: f32; // one pixel of height, in world units
override NUDGE: f32;        // keeps common positions away from rounding ties
override ORDER_STEP: f32;   // depth of one step forward

struct SpriteOutput {
    @builtin(position) clip_position: vec4<f32>,
    @location(0) uv: vec2<f32>,
};

// Place one sprite. corner = 0 to 1, right and up from the lower left;
// feet = the world position of its bottom middle
@vertex
fn vs_sprite(
    @location(0) corner: vec2<f32>,
    @location(1) feet: vec3<f32>,
    @location(2) cellIndex: f32,
    @location(3) steps: f32
) -> SpriteOutput {
    let spriteCell = spriteCells[u32(cellIndex)];
    let size = spriteCell.size.xy;
    let clip = uniforms.cameraMatrix * vec4<f32>(feet, 1.0);

    // Move the quad to whole pixels, parallel to the screen
    let feetX = (clip.x + 1.0) * 0.5 * BUFFER_WIDTH;
    let feetY = (1.0 - clip.y) * 0.5 * BUFFER_HEIGHT;
    let left = floor(feetX - size.x * 0.5 - NUDGE + 0.5);
    let bottom = floor(feetY - NUDGE + 0.5);
    let x = left + corner.x * size.x;
    let y = bottom - corner.y * size.y;

    // It stands upright, so its depth changes up its height, as a wall's does
    let depthPerPixel = uniforms.cameraMatrix[1].z * PIXEL_HEIGHT;
    let depth = clip.z + corner.y * size.y * depthPerPixel + steps * ORDER_STEP;

    var out: SpriteOutput;
    out.clip_position = vec4<f32>(
        x * 2.0 / BUFFER_WIDTH - 1.0, 1.0 - y * 2.0 / BUFFER_HEIGHT, depth, 1.0,
    );
    out.uv = mix(spriteCell.rect.xy, spriteCell.rect.zw, vec2<f32>(corner.x, 1.0 - corner.y));
    return out;
}

// Sample 1:1. Transparent texels are discarded, so they don't write depth
@fragment
fn fs_sprite(in: SpriteOutput) -> @location(0) vec4<f32> {
    let colour = textureSample(spriteTexture, mySampler, in.uv);
    if (colour.a < 0.5 || !hasSwitched(in.clip_position)) {
        discard;
    }
    return colour;
}

//------------------------------
// pass 2 -> present to canvas
//------------------------------

// Output for second pass
struct PresentOutput {
    @builtin(position) clip_position: vec4<f32>,
    @location(0) uv: vec2<f32>,
};

// bindings for second pass
@group(0) @binding(0) var presSampler: sampler;
@group(0) @binding(1) var presTexture: texture_2d<f32>;

// xy = crop-window origin in normalised buffer UV
// zw = crop-window size in normalised buffer UV
struct PresentWindow {
    rect: vec4<f32>,
};
@group(0) @binding(2) var<uniform> presentWindow: PresentWindow;

// Create single large triangle covering screen
@vertex
fn vs_present(
    @builtin(vertex_index) index: u32
) -> PresentOutput {
    // Single triangle that covers the entire screen
    var positions = array<vec2<f32>, 3>(
	vec2<f32>(-1.0, -1.0),
	vec2<f32>(3.0, -1.0),
	vec2<f32>(-1.0, 3.0)
    );
    var out: PresentOutput;
    let pos = positions[index];
    out.clip_position = vec4<f32>(pos, 0.0, 1.0);
    out.uv = vec2<f32>(pos.x*0.5 + 0.5, 1.0 - (pos.y*0.5 + 0.5));
    return out;
}

// Sample the visible window from inside the larger internal buffer. Always
// opaque, so a transparent texel can't let the page show through
@fragment
fn fs_present(@location(0) uv: vec2<f32>) -> @location(0) vec4<f32> {
	let windowUv = presentWindow.rect.xy + uv * presentWindow.rect.zw;
	return vec4<f32>(textureSample(presTexture, presSampler, windowUv).rgb, 1.0);
}

