//-------------------
// pass 1 -> scene
//-------------------

// Uniforms for first pass
struct Uniforms {
    cameraMatrix: mat4x4<f32>,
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

// Map square UV to the authored view cell, then sample it 1:1
@fragment
fn fs_scene(
    @location(0) uv: vec2<f32>,
    @location(1) @interpolate(flat) rect: vec4<f32>
) -> @location(0) vec4<f32> {
	let t = sceneParams.transform;
	let cell = vec2<f32>(
		t.x * uv.x + t.y * uv.y,
		t.z * uv.x + t.w * uv.y,
	) + sceneParams.cell.xy;
	let cellUv = cell / sceneParams.cell.zw;
	let atlasUv = mix(rect.xy, rect.zw, cellUv);

	if (sceneParams.flags.x > 0.5) {
		return textureSample(diagonalTexture, mySampler, atlasUv);
	}
	return textureSample(cardinalTexture, mySampler, atlasUv);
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

// Map wall UV to its cell, then sample it 1:1
@fragment
fn fs_wall(in: WallOutput) -> @location(0) vec4<f32> {
    let t = in.transform;
    let cell = vec2<f32>(
        t.x * in.st.x + t.y * in.st.y,
        t.z * in.st.x + t.w * in.st.y,
    ) + in.cell.xy;
    let atlasUv = mix(in.rect.xy, in.rect.zw, cell / in.cell.zw);
    return textureSample(wallTexture, mySampler, atlasUv);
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

