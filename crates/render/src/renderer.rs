//! The two passes: the scene into a small buffer, and that buffer onto the screen.

use pixelworld_core::bundle::Bundle;
use pixelworld_core::demo::{Demo, Draw, Frame};
use pixelworld_core::floor::{INSTANCE_FLOATS, floor_instances, tile_rects};
use pixelworld_core::manifest::Manifest;
use pixelworld_core::pixels::Image;
use pixelworld_core::projection::{
    BUFFER_HEIGHT, BUFFER_WIDTH, SCREEN_HEIGHT, SCREEN_WIDTH, camera_matrix,
};
use pixelworld_core::roofs::{roof_cells, roof_instances};
use pixelworld_core::scene::Surfaces;
use pixelworld_core::sprites::{
    CELLS_PER_SPRITE, SPRITE_CELL_FLOATS, SPRITE_INSTANCE_FLOATS, SPRITE_NUDGE, SPRITE_ORDER_STEP,
    sprite_cells, sprite_instances, world_height,
};
use pixelworld_core::tiles::scene_params;
use pixelworld_core::walls::{
    CELL_FLOATS, Face, WALL_INSTANCE_FLOATS, level_height, wall_cells, wall_instances,
};
use pixelworld_core::world::WorldObject;

use crate::Gpu;

/// The scene buffer's format. Not sRGB: the art's bytes must arrive unchanged.
pub const SCENE_FORMAT: wgpu::TextureFormat = wgpu::TextureFormat::Rgba8Unorm;

const DEPTH_FORMAT: wgpu::TextureFormat = wgpu::TextureFormat::Depth24Plus;

const SHADER: &str = include_str!("../../../www/shader.wgsl");

// A tile's corners as x, y, z, u, v: lower left, lower right, upper right, upper left.
// Every other quad has its corners in the same order, so they share the indices.
#[rustfmt::skip]
const FLOOR_VERTICES: [f32; 20] = [
    0.0, 0.0, 1.0, 0.0, 1.0,
    1.0, 0.0, 1.0, 0.0, 0.0,
    1.0, 0.0, 0.0, 1.0, 0.0,
    0.0, 0.0, 0.0, 1.0, 1.0,
];

// Right and up from the lower left.
const SPRITE_VERTICES: [f32; 8] = [0.0, 0.0, 1.0, 0.0, 1.0, 1.0, 0.0, 1.0];

// All counter-clockwise from the front. Gables are half walls.
#[rustfmt::skip]
const INDICES: [u16; 12] = [
    0, 1, 2, 0, 2, 3, // a whole quad
    0, 1, 3, // a gable that is tall on the left: a wall without its upper right
    0, 1, 2, // tall on the right
];
const QUAD: std::ops::Range<u32> = 0..6;
const LEFT_GABLE: std::ops::Range<u32> = 6..9;
const RIGHT_GABLE: std::ops::Range<u32> = 9..12;

// Vertex data that is written now and then, in a buffer that grows when it must.
struct Instances {
    buffer: wgpu::Buffer,
    floats: usize,
    count: u32,
}

impl Instances {
    fn new(gpu: &Gpu, floats: usize) -> Instances {
        // A buffer can't be empty.
        let buffer = empty_buffer(gpu, floats, wgpu::BufferUsages::VERTEX);
        Instances { buffer, floats, count: 0 }
    }

    fn set(&mut self, gpu: &Gpu, data: &[f32]) {
        if size_of_val(data) as u64 > self.buffer.size() {
            self.buffer = empty_buffer(gpu, data.len(), wgpu::BufferUsages::VERTEX);
        }
        write(gpu, &self.buffer, data);
        self.count = (data.len() / self.floats) as u32;
    }
}

// One kind of thing in the scene pass: floors, walls, slopes or sprites.
struct Kind {
    pipeline: wgpu::RenderPipeline,
    bindings: wgpu::BindGroup,
    vertices: wgpu::Buffer,
    instances: Instances,
    // Where each cell is in its sheet, for the current view.
    cells: wgpu::Buffer,
}

impl Kind {
    fn bind(&self, pass: &mut wgpu::RenderPass<'_>) {
        pass.set_vertex_buffer(0, self.vertices.slice(..));
        pass.set_vertex_buffer(1, self.instances.buffer.slice(..));
        pass.set_pipeline(&self.pipeline);
        pass.set_bind_group(0, &self.bindings, &[]);
    }
}

/// Everything on the GPU that draws the demo.
pub struct Renderer {
    manifest: Manifest,
    scene_texture: wgpu::Texture,
    scene_view: wgpu::TextureView,
    depth_view: wgpu::TextureView,
    indices: wgpu::Buffer,
    // The matrix, and two numbers about a turn.
    camera: wgpu::Buffer,
    params: wgpu::Buffer,
    floors: Kind,
    walls: Kind,
    // Among the walls' instances, after the whole walls.
    gable_counts: [u32; 2],
    roofs: Kind,
    sprites: Kind,
    present_pipeline: wgpu::RenderPipeline,
    present_bindings: wgpu::BindGroup,
    window: wgpu::Buffer,
    // Which surfaces are in the buffers, as Demo::surfaces_id() gives.
    surfaces_id: Option<(usize, usize)>,
}

impl Renderer {
    /// `present_format` is the format of the textures given to [`Renderer::present`]. It
    /// must not be sRGB.
    pub fn new(
        gpu: &Gpu,
        bundle: &Bundle,
        present_format: wgpu::TextureFormat,
    ) -> Result<Renderer, String> {
        let device = &gpu.device;
        let manifest = bundle.manifest.clone();
        let sheet = |name: &str| {
            let index = manifest.sheet(name).ok_or(format!("unknown spritesheet: {name}"))?;
            Ok::<_, String>(upload_image(gpu, &bundle.sheets[index]))
        };
        let shader = device.create_shader_module(wgpu::ShaderModuleDescriptor {
            label: Some("shader.wgsl"),
            source: wgpu::ShaderSource::Wgsl(SHADER.into()),
        });

        let attachment = wgpu::TextureUsages::RENDER_ATTACHMENT;
        let readable = wgpu::TextureUsages::TEXTURE_BINDING | wgpu::TextureUsages::COPY_SRC;
        let size = [BUFFER_WIDTH, BUFFER_HEIGHT];
        let scene_texture = texture(gpu, "scene", size, SCENE_FORMAT, attachment | readable);
        let depth_texture = texture(gpu, "depth", size, DEPTH_FORMAT, attachment);

        let camera = empty_buffer(gpu, 16 + 4, wgpu::BufferUsages::UNIFORM);
        let params = empty_buffer(gpu, 12, wgpu::BufferUsages::UNIFORM);
        // Nearest, and clamped to the edge, are the defaults.
        let sampler = device.create_sampler(&wgpu::SamplerDescriptor::default());

        // Every kind has the camera, the sampler, its sheet and its cells.
        let shared = Shared { gpu, shader: &shader, camera: &camera, sampler: &sampler };
        let floors = shared.kind(KindSource {
            entries: ["vs_scene", "fs_scene"],
            constants: &[],
            vertices: &FLOOR_VERTICES,
            vertex_layout: &wgpu::vertex_attr_array![0 => Float32x3, 1 => Float32x2],
            instance_layout: &wgpu::vertex_attr_array![2 => Float32x4],
            instance_floats: INSTANCE_FLOATS,
            sheets: &[sheet("cardinal")?, sheet("diagonal")?],
            params: Some(&params),
            cell_floats: manifest.tiles.len() * 4,
        });

        // s, t, height below the top edge, as for WallCell and RoofCell.
        let level = level_height() as f32;
        #[rustfmt::skip]
        let surface_vertices = [
            0.0, 1.0, level,
            1.0, 1.0, level,
            1.0, 0.0, 0.0,
            0.0, 0.0, 0.0,
        ];
        let surface = |entries, sheet: wgpu::TextureView, count: usize| {
            shared.kind(KindSource {
                entries,
                constants: &[],
                vertices: &surface_vertices,
                vertex_layout: &wgpu::vertex_attr_array![0 => Float32x3],
                // Corner, direction to the right, and cell index.
                instance_layout: &wgpu::vertex_attr_array![
                    1 => Float32x3, 2 => Float32x2, 3 => Float32
                ],
                instance_floats: WALL_INSTANCE_FLOATS,
                sheets: &[sheet],
                params: None,
                cell_floats: count * Face::ALL.len() * CELL_FLOATS,
            })
        };
        let walls = surface(["vs_wall", "fs_wall"], sheet("walls")?, manifest.walls.len());
        let roofs = surface(["vs_roof", "fs_roof"], sheet("roofs")?, manifest.roofs.len());
        let sprites = shared.kind(KindSource {
            entries: ["vs_sprite", "fs_sprite"],
            constants: &[
                ("BUFFER_WIDTH", f64::from(BUFFER_WIDTH)),
                ("BUFFER_HEIGHT", f64::from(BUFFER_HEIGHT)),
                ("PIXEL_HEIGHT", world_height(1.0)),
                ("NUDGE", SPRITE_NUDGE),
                ("ORDER_STEP", SPRITE_ORDER_STEP),
            ],
            vertices: &SPRITE_VERTICES,
            vertex_layout: &wgpu::vertex_attr_array![0 => Float32x2],
            // Feet, cell index and steps forward.
            instance_layout: &wgpu::vertex_attr_array![
                1 => Float32x3, 2 => Float32, 3 => Float32
            ],
            instance_floats: SPRITE_INSTANCE_FLOATS,
            sheets: &[sheet("sprites")?],
            params: None,
            cell_floats: manifest.sprites.len() * CELLS_PER_SPRITE * SPRITE_CELL_FLOATS,
        });

        let scene_view = scene_texture.create_view(&Default::default());
        let window = empty_buffer(gpu, 4, wgpu::BufferUsages::UNIFORM);
        let fragment = wgpu::ShaderStages::FRAGMENT;
        let (layout, present_bindings) = bindings(
            gpu,
            "present",
            &[
                (sampler_type(), fragment, wgpu::BindingResource::Sampler(&sampler)),
                (texture_type(), fragment, wgpu::BindingResource::TextureView(&scene_view)),
                (uniform_type(), fragment, window.as_entire_binding()),
            ],
        );
        let present_pipeline = pipeline(
            gpu,
            &shader,
            &layout,
            PipelineSource {
                entries: ["vs_present", "fs_present"],
                constants: &[],
                buffers: &[],
                format: present_format,
                depth: None,
            },
        );

        Ok(Renderer {
            depth_view: depth_texture.create_view(&Default::default()),
            indices: buffer_with(gpu, &INDICES, wgpu::BufferUsages::INDEX),
            manifest,
            scene_texture,
            scene_view,
            camera,
            params,
            floors,
            walls,
            gable_counts: [0, 0],
            roofs,
            sprites,
            present_pipeline,
            present_bindings,
            window,
            surfaces_id: None,
        })
    }

    /// The small buffer that the scene is drawn into. It can be read back.
    pub fn scene_texture(&self) -> &wgpu::Texture {
        &self.scene_texture
    }

    /// Bring the buffers up to date with the demo, and draw its frame into the scene
    /// buffer. Always use one renderer with the same demo.
    pub fn draw(&mut self, gpu: &Gpu, demo: &Demo) -> Frame {
        if self.surfaces_id != Some(demo.surfaces_id()) {
            self.set_surfaces(gpu, demo.surfaces());
            self.surfaces_id = Some(demo.surfaces_id());
        }
        self.set_objects(gpu, demo.objects());
        let frame = demo.frame();
        self.draw_frame(gpu, &frame);
        frame
    }

    fn set_surfaces(&mut self, gpu: &Gpu, surfaces: &Surfaces) {
        let Surfaces { floors, walls, slopes, left_gables, right_gables } = surfaces;
        self.floors.instances.set(gpu, &floor_instances(floors));
        let every_wall = walls.iter().chain(left_gables).chain(right_gables);
        self.walls.instances.set(gpu, &wall_instances(every_wall));
        self.gable_counts = [left_gables.len() as u32, right_gables.len() as u32];
        self.roofs.instances.set(gpu, &roof_instances(slopes));
    }

    fn set_objects(&mut self, gpu: &Gpu, objects: &[WorldObject]) {
        self.sprites.instances.set(gpu, &sprite_instances(objects));
    }

    // Draw a still view once. During a turn, draw the old view's cells, and then the new
    // view's on top where pixels have switched.
    fn draw_frame(&self, gpu: &Gpu, frame: &Frame) {
        let matrix = camera_matrix(&frame.placed.camera);
        for (i, draw) in frame.draws.iter().enumerate() {
            let mut uniforms = [0.0; 20];
            uniforms[..16].copy_from_slice(&matrix);
            uniforms[16] = if frame.is_turning { 1.0 } else { 0.0 };
            uniforms[17] = draw.switched as f32;
            write(gpu, &self.camera, &uniforms);
            self.set_cells(gpu, frame, draw);
            // Submitted by itself, because the next one rewrites the same buffers.
            self.draw_scene(gpu, i > 0);
        }
    }

    fn set_cells(&self, gpu: &Gpu, frame: &Frame, draw: &Draw) {
        let Draw { cells, other_cells, .. } = *draw;
        write(gpu, &self.params, &scene_params(cells));
        write(gpu, &self.floors.cells, &tile_rects(&self.manifest, cells));
        write(gpu, &self.walls.cells, &wall_cells(&self.manifest, cells, other_cells));
        write(gpu, &self.roofs.cells, &roof_cells(&self.manifest, cells, other_cells));
        write(gpu, &self.sprites.cells, &sprite_cells(&self.manifest, frame.pictures, frame.clock));
    }

    // is_on_top keeps the picture that is there, but not its depths.
    fn draw_scene(&self, gpu: &Gpu, is_on_top: bool) {
        let mut encoder = gpu.device.create_command_encoder(&Default::default());
        let mut pass = encoder.begin_render_pass(&wgpu::RenderPassDescriptor {
            label: Some("scene"),
            color_attachments: &[Some(wgpu::RenderPassColorAttachment {
                view: &self.scene_view,
                depth_slice: None,
                resolve_target: None,
                ops: wgpu::Operations {
                    load: if is_on_top {
                        wgpu::LoadOp::Load
                    } else {
                        wgpu::LoadOp::Clear(wgpu::Color::BLACK)
                    },
                    store: wgpu::StoreOp::Store,
                },
            })],
            // Nearer means a larger depth in our camera matrix, so this clears to 0 and
            // the pipelines keep the greater value.
            depth_stencil_attachment: Some(wgpu::RenderPassDepthStencilAttachment {
                view: &self.depth_view,
                depth_ops: Some(wgpu::Operations {
                    load: wgpu::LoadOp::Clear(0.0),
                    store: wgpu::StoreOp::Discard,
                }),
                stencil_ops: None,
            }),
            ..Default::default()
        });
        pass.set_index_buffer(self.indices.slice(..), wgpu::IndexFormat::Uint16);

        self.floors.bind(&mut pass);
        pass.draw_indexed(QUAD, 0, 0..self.floors.instances.count);

        self.walls.bind(&mut pass);
        let [left, right] = self.gable_counts;
        let end = self.walls.instances.count;
        let whole = end - left - right;
        pass.draw_indexed(QUAD, 0, 0..whole);
        pass.draw_indexed(LEFT_GABLE, 0, whole..whole + left);
        pass.draw_indexed(RIGHT_GABLE, 0, whole + left..end);

        for kind in [&self.roofs, &self.sprites] {
            kind.bind(&mut pass);
            pass.draw_indexed(QUAD, 0, 0..kind.instances.count);
        }
        drop(pass);
        gpu.queue.submit([encoder.finish()]);
    }

    /// Enlarge the frame's window from the scene buffer until it fills a texture. It is
    /// exact if the texture is a whole number of times as large as the window.
    pub fn present(&self, gpu: &Gpu, frame: &Frame, target: &wgpu::TextureView) {
        write(gpu, &self.window, &frame.placed.window);
        let mut encoder = gpu.device.create_command_encoder(&Default::default());
        let mut pass = encoder.begin_render_pass(&wgpu::RenderPassDescriptor {
            label: Some("present"),
            color_attachments: &[Some(wgpu::RenderPassColorAttachment {
                view: target,
                depth_slice: None,
                resolve_target: None,
                ops: wgpu::Operations {
                    load: wgpu::LoadOp::Clear(wgpu::Color::BLACK),
                    store: wgpu::StoreOp::Store,
                },
            })],
            ..Default::default()
        });
        pass.set_pipeline(&self.present_pipeline);
        pass.set_bind_group(0, &self.present_bindings, &[]);
        pass.draw(0..3, 0..1); // one large triangle
        drop(pass);
        gpu.queue.submit([encoder.finish()]);
    }

    /// Present into a texture of its own, `scale` times the window's size, that can be read
    /// back. The renderer must have been made for its format, [`SCENE_FORMAT`].
    pub fn present_to_texture(&self, gpu: &Gpu, frame: &Frame, scale: u32) -> wgpu::Texture {
        let usage = wgpu::TextureUsages::RENDER_ATTACHMENT | wgpu::TextureUsages::COPY_SRC;
        let size = [SCREEN_WIDTH * scale, SCREEN_HEIGHT * scale];
        let target = texture(gpu, "presented", size, SCENE_FORMAT, usage);
        self.present(gpu, frame, &target.create_view(&Default::default()));
        target
    }

    /// Draw the demo's still view, and read back what a reference scene records: the whole
    /// buffer, and the window at scale 1. The renderer must have been made for
    /// [`SCENE_FORMAT`].
    ///
    /// The recorded window starts on a whole pixel. The demo's starting target is half a
    /// pixel off the grid in the diagonal views of worlds without a player, so there the
    /// demo itself shows a window between pixels.
    pub async fn read_reference(&mut self, gpu: &Gpu, demo: &Demo) -> Result<[Image; 2], String> {
        let frame = self.draw(gpu, demo);
        let whole = Frame { placed: frame.placed.with_whole_window(), ..frame };
        let window = self.present_to_texture(gpu, &whole, 1);
        Ok([gpu.read_texture(&self.scene_texture).await?, gpu.read_texture(&window).await?])
    }
}

// What every kind in the scene pass shares.
struct Shared<'a> {
    gpu: &'a Gpu,
    shader: &'a wgpu::ShaderModule,
    camera: &'a wgpu::Buffer,
    sampler: &'a wgpu::Sampler,
}

// One kind of thing in the scene pass.
struct KindSource<'a> {
    // Of the vertex and the fragment shader.
    entries: [&'a str; 2],
    constants: &'a [(&'a str, f64)],
    vertices: &'a [f32],
    vertex_layout: &'a [wgpu::VertexAttribute],
    instance_layout: &'a [wgpu::VertexAttribute],
    instance_floats: usize,
    sheets: &'a [wgpu::TextureView],
    // Floors have a transform that every tile shares.
    params: Option<&'a wgpu::Buffer>,
    cell_floats: usize,
}

impl Shared<'_> {
    fn kind(&self, source: KindSource<'_>) -> Kind {
        let Shared { gpu, shader, camera, sampler } = *self;
        let cells = empty_buffer(gpu, source.cell_floats, wgpu::BufferUsages::STORAGE);
        let (vertex, fragment) = (wgpu::ShaderStages::VERTEX, wgpu::ShaderStages::FRAGMENT);
        let mut entries = vec![
            (uniform_type(), vertex | fragment, camera.as_entire_binding()),
            (sampler_type(), fragment, wgpu::BindingResource::Sampler(sampler)),
        ];
        for sheet in source.sheets {
            entries.push((texture_type(), fragment, wgpu::BindingResource::TextureView(sheet)));
        }
        if let Some(params) = source.params {
            entries.push((uniform_type(), fragment, params.as_entire_binding()));
        }
        entries.push((storage_type(), vertex, cells.as_entire_binding()));
        let (layout, bindings) = bindings(gpu, source.entries[0], &entries);

        let stride = |attributes: &[wgpu::VertexAttribute]| {
            attributes.iter().map(|attribute| attribute.format.size()).sum()
        };
        let buffer_layout = |step_mode, attributes| {
            Some(wgpu::VertexBufferLayout {
                array_stride: stride(attributes),
                step_mode,
                attributes,
            })
        };
        let pipeline = pipeline(
            gpu,
            shader,
            &layout,
            PipelineSource {
                entries: source.entries,
                constants: source.constants,
                buffers: &[
                    buffer_layout(wgpu::VertexStepMode::Vertex, source.vertex_layout),
                    buffer_layout(wgpu::VertexStepMode::Instance, source.instance_layout),
                ],
                format: SCENE_FORMAT,
                depth: Some(wgpu::DepthStencilState {
                    format: DEPTH_FORMAT,
                    depth_write_enabled: Some(true),
                    depth_compare: Some(wgpu::CompareFunction::Greater),
                    stencil: Default::default(),
                    bias: Default::default(),
                }),
            },
        );
        Kind {
            pipeline,
            bindings,
            vertices: buffer_with(gpu, source.vertices, wgpu::BufferUsages::VERTEX),
            instances: Instances::new(gpu, source.instance_floats),
            cells,
        }
    }
}

struct PipelineSource<'a> {
    entries: [&'a str; 2],
    constants: &'a [(&'a str, f64)],
    buffers: &'a [Option<wgpu::VertexBufferLayout<'a>>],
    format: wgpu::TextureFormat,
    depth: Option<wgpu::DepthStencilState>,
}

// Culling hides what faces away from the camera, and nothing blends.
fn pipeline(
    gpu: &Gpu,
    shader: &wgpu::ShaderModule,
    layout: &wgpu::BindGroupLayout,
    source: PipelineSource<'_>,
) -> wgpu::RenderPipeline {
    let layout = gpu.device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
        bind_group_layouts: &[Some(layout)],
        ..Default::default()
    });
    gpu.device.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
        label: Some(source.entries[0]),
        layout: Some(&layout),
        vertex: wgpu::VertexState {
            module: shader,
            entry_point: Some(source.entries[0]),
            compilation_options: wgpu::PipelineCompilationOptions {
                constants: source.constants,
                ..Default::default()
            },
            buffers: source.buffers,
        },
        primitive: wgpu::PrimitiveState { cull_mode: Some(wgpu::Face::Back), ..Default::default() },
        depth_stencil: source.depth,
        multisample: Default::default(),
        fragment: Some(wgpu::FragmentState {
            module: shader,
            entry_point: Some(source.entries[1]),
            compilation_options: Default::default(),
            targets: &[Some(source.format.into())],
        }),
        multiview_mask: None,
        cache: None,
    })
}

// A bind group and its layout, with the bindings numbered in order.
fn bindings(
    gpu: &Gpu,
    label: &str,
    entries: &[(wgpu::BindingType, wgpu::ShaderStages, wgpu::BindingResource<'_>)],
) -> (wgpu::BindGroupLayout, wgpu::BindGroup) {
    let numbered = || (0..).zip(entries);
    let layout_entries: Vec<_> = numbered()
        .map(|(binding, (ty, visibility, _))| wgpu::BindGroupLayoutEntry {
            binding,
            visibility: *visibility,
            ty: *ty,
            count: None,
        })
        .collect();
    let layout = gpu.device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
        label: Some(label),
        entries: &layout_entries,
    });
    let group_entries: Vec<_> = numbered()
        .map(|(binding, (_, _, resource))| wgpu::BindGroupEntry {
            binding,
            resource: resource.clone(),
        })
        .collect();
    let group = gpu.device.create_bind_group(&wgpu::BindGroupDescriptor {
        label: Some(label),
        layout: &layout,
        entries: &group_entries,
    });
    (layout, group)
}

fn uniform_type() -> wgpu::BindingType {
    buffer_type(wgpu::BufferBindingType::Uniform)
}

fn storage_type() -> wgpu::BindingType {
    buffer_type(wgpu::BufferBindingType::Storage { read_only: true })
}

fn buffer_type(ty: wgpu::BufferBindingType) -> wgpu::BindingType {
    wgpu::BindingType::Buffer { ty, has_dynamic_offset: false, min_binding_size: None }
}

fn sampler_type() -> wgpu::BindingType {
    wgpu::BindingType::Sampler(wgpu::SamplerBindingType::Filtering)
}

fn texture_type() -> wgpu::BindingType {
    wgpu::BindingType::Texture {
        sample_type: wgpu::TextureSampleType::Float { filterable: true },
        view_dimension: wgpu::TextureViewDimension::D2,
        multisampled: false,
    }
}

// Room for some 4-byte values, and at least one: a buffer can't be empty.
fn empty_buffer(gpu: &Gpu, values: usize, usage: wgpu::BufferUsages) -> wgpu::Buffer {
    gpu.device.create_buffer(&wgpu::BufferDescriptor {
        label: None,
        size: values.max(1) as u64 * 4,
        usage: usage | wgpu::BufferUsages::COPY_DST,
        mapped_at_creation: false,
    })
}

fn write<T: bytemuck::NoUninit>(gpu: &Gpu, buffer: &wgpu::Buffer, data: &[T]) {
    gpu.queue.write_buffer(buffer, 0, bytemuck::cast_slice(data));
}

fn buffer_with<T: bytemuck::NoUninit>(
    gpu: &Gpu,
    data: &[T],
    usage: wgpu::BufferUsages,
) -> wgpu::Buffer {
    let buffer = empty_buffer(gpu, size_of_val(data).div_ceil(4), usage);
    write(gpu, &buffer, data);
    buffer
}

fn texture(
    gpu: &Gpu,
    label: &str,
    [width, height]: [u32; 2],
    format: wgpu::TextureFormat,
    usage: wgpu::TextureUsages,
) -> wgpu::Texture {
    gpu.device.create_texture(&wgpu::TextureDescriptor {
        label: Some(label),
        size: wgpu::Extent3d { width, height, depth_or_array_layers: 1 },
        mip_level_count: 1,
        sample_count: 1,
        dimension: wgpu::TextureDimension::D2,
        format,
        usage,
        view_formats: &[],
        texture_binding_view_dimension: None,
    })
}

fn upload_image(gpu: &Gpu, image: &Image) -> wgpu::TextureView {
    let usage = wgpu::TextureUsages::TEXTURE_BINDING | wgpu::TextureUsages::COPY_DST;
    let size = [image.width, image.height];
    let sheet = texture(gpu, "sheet", size, wgpu::TextureFormat::Rgba8Unorm, usage);
    gpu.queue.write_texture(
        sheet.as_image_copy(),
        &image.data,
        wgpu::TexelCopyBufferLayout {
            offset: 0,
            bytes_per_row: Some(image.width * 4),
            rows_per_image: None,
        },
        sheet.size(),
    );
    sheet.create_view(&Default::default())
}
