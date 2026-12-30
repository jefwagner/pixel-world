//! The two passes: the scene into a small buffer, and that buffer onto the screen.

use pixelworld_core::compass::Compass;
use pixelworld_core::pixels::Image;
use pixelworld_core::projection::{BUFFER_HEIGHT, BUFFER_WIDTH, Matrix};
use pixelworld_core::tiles::scene_params;

use crate::Gpu;

/// The scene buffer's format. Not sRGB: the art's bytes must arrive unchanged.
pub const SCENE_FORMAT: wgpu::TextureFormat = wgpu::TextureFormat::Rgba8Unorm;

const DEPTH_FORMAT: wgpu::TextureFormat = wgpu::TextureFormat::Depth24Plus;

const SHADER: &str = include_str!("../../../www/shader.wgsl");

// A tile's corners as x, y, z, u, v: lower left, lower right, upper right, upper
// left. Every other quad has its corners in the same order, so they share the
// indices.
#[rustfmt::skip]
const FLOOR_VERTICES: [f32; 20] = [
    0.0, 0.0, 1.0, 0.0, 1.0,
    1.0, 0.0, 1.0, 0.0, 0.0,
    1.0, 0.0, 0.0, 1.0, 0.0,
    0.0, 0.0, 0.0, 1.0, 1.0,
];
const INDICES: [u16; 6] = [0, 1, 2, 0, 2, 3];

/// Everything on the GPU that draws a scene.
pub struct Renderer {
    scene_texture: wgpu::Texture,
    depth_view: wgpu::TextureView,
    indices: wgpu::Buffer,
    camera: wgpu::Buffer,
    params: wgpu::Buffer,
    rects: wgpu::Buffer,
    floor_vertices: wgpu::Buffer,
    floor_instances: wgpu::Buffer,
    floor_count: u32,
    floor_pipeline: wgpu::RenderPipeline,
    floor_bindings: wgpu::BindGroup,
}

impl Renderer {
    pub fn new(
        gpu: &Gpu,
        cardinal: &Image,
        diagonal: &Image,
        floors: &[f32],
        tiles: usize,
    ) -> Self {
        let device = &gpu.device;
        let shader = device.create_shader_module(wgpu::ShaderModuleDescriptor {
            label: Some("shader.wgsl"),
            source: wgpu::ShaderSource::Wgsl(SHADER.into()),
        });
        let target = |format, usage| {
            device.create_texture(&wgpu::TextureDescriptor {
                label: None,
                size: wgpu::Extent3d {
                    width: BUFFER_WIDTH,
                    height: BUFFER_HEIGHT,
                    depth_or_array_layers: 1,
                },
                mip_level_count: 1,
                sample_count: 1,
                dimension: wgpu::TextureDimension::D2,
                format,
                usage,
                view_formats: &[],
                texture_binding_view_dimension: None,
            })
        };
        let attachment = wgpu::TextureUsages::RENDER_ATTACHMENT;
        let scene_texture = target(
            SCENE_FORMAT,
            attachment | wgpu::TextureUsages::TEXTURE_BINDING | wgpu::TextureUsages::COPY_SRC,
        );
        let depth_view = target(DEPTH_FORMAT, attachment).create_view(&Default::default());

        let vertex = wgpu::BufferUsages::VERTEX;
        let uniform = wgpu::BufferUsages::UNIFORM;
        let indices = buffer_with(gpu, &INDICES, wgpu::BufferUsages::INDEX);
        let floor_vertices = buffer_with(gpu, &FLOOR_VERTICES, vertex);
        let floor_instances = buffer_with(gpu, floors, vertex);
        let camera = buffer(gpu, (16 + 4) * 4, uniform);
        let params = buffer(gpu, 12 * 4, uniform);
        let rects = buffer(gpu, tiles as u64 * 16, wgpu::BufferUsages::STORAGE);
        // Nearest, and clamped to the edge, are the defaults.
        let sampler = device.create_sampler(&wgpu::SamplerDescriptor::default());

        let (vertex, fragment) = (wgpu::ShaderStages::VERTEX, wgpu::ShaderStages::FRAGMENT);
        let layout = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
            label: Some("floors"),
            entries: &[
                uniform_entry(0, vertex | fragment),
                sampler_entry(1),
                texture_entry(2),
                texture_entry(3),
                uniform_entry(4, fragment),
                storage_entry(5),
            ],
        });
        let view = |image| upload_image(gpu, image).create_view(&Default::default());
        let floor_bindings = device.create_bind_group(&wgpu::BindGroupDescriptor {
            label: Some("floors"),
            layout: &layout,
            entries: &[
                bind(0, camera.as_entire_binding()),
                bind(1, wgpu::BindingResource::Sampler(&sampler)),
                bind(2, wgpu::BindingResource::TextureView(&view(cardinal))),
                bind(3, wgpu::BindingResource::TextureView(&view(diagonal))),
                bind(4, params.as_entire_binding()),
                bind(5, rects.as_entire_binding()),
            ],
        });
        let floor_pipeline = scene_pipeline(
            gpu,
            &shader,
            &layout,
            ["vs_scene", "fs_scene"],
            &[
                Some(wgpu::VertexBufferLayout {
                    array_stride: 20,
                    step_mode: wgpu::VertexStepMode::Vertex,
                    attributes: &wgpu::vertex_attr_array![0 => Float32x3, 1 => Float32x2],
                }),
                Some(wgpu::VertexBufferLayout {
                    array_stride: 16,
                    step_mode: wgpu::VertexStepMode::Instance,
                    attributes: &wgpu::vertex_attr_array![2 => Float32x4],
                }),
            ],
        );

        Renderer {
            scene_texture,
            depth_view,
            indices,
            camera,
            params,
            rects,
            floor_vertices,
            floor_instances,
            floor_count: floors.len() as u32 / 4,
            floor_pipeline,
            floor_bindings,
        }
    }

    pub fn scene_texture(&self) -> &wgpu::Texture {
        &self.scene_texture
    }

    /// Draw a still view into the scene buffer.
    pub fn draw_scene(&self, gpu: &Gpu, matrix: &Matrix, view: Compass, tile_rects: &[f32]) {
        let mut uniforms = [0.0; 20];
        uniforms[..16].copy_from_slice(matrix);
        uniforms[17] = 1.0;
        gpu.queue.write_buffer(&self.camera, 0, bytemuck::cast_slice(&uniforms));
        gpu.queue.write_buffer(&self.params, 0, bytemuck::cast_slice(&scene_params(view)));
        gpu.queue.write_buffer(&self.rects, 0, bytemuck::cast_slice(tile_rects));

        let target = self.scene_texture.create_view(&Default::default());
        let mut encoder = gpu.device.create_command_encoder(&Default::default());
        let mut pass = encoder.begin_render_pass(&wgpu::RenderPassDescriptor {
            label: Some("scene"),
            color_attachments: &[Some(wgpu::RenderPassColorAttachment {
                view: &target,
                depth_slice: None,
                resolve_target: None,
                ops: wgpu::Operations {
                    load: wgpu::LoadOp::Clear(wgpu::Color::BLACK),
                    store: wgpu::StoreOp::Store,
                },
            })],
            // Nearer means a larger depth in our camera matrix, so this clears to 0
            // and the pipelines keep the greater value.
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
        pass.set_vertex_buffer(0, self.floor_vertices.slice(..));
        pass.set_vertex_buffer(1, self.floor_instances.slice(..));
        pass.set_pipeline(&self.floor_pipeline);
        pass.set_bind_group(0, &self.floor_bindings, &[]);
        pass.draw_indexed(0..6, 0, 0..self.floor_count);
        drop(pass);
        gpu.queue.submit([encoder.finish()]);
    }
}

fn buffer(gpu: &Gpu, size: u64, usage: wgpu::BufferUsages) -> wgpu::Buffer {
    gpu.device.create_buffer(&wgpu::BufferDescriptor {
        label: None,
        size,
        usage: usage | wgpu::BufferUsages::COPY_DST,
        mapped_at_creation: false,
    })
}

fn buffer_with<T: bytemuck::NoUninit>(
    gpu: &Gpu,
    data: &[T],
    usage: wgpu::BufferUsages,
) -> wgpu::Buffer {
    let bytes = bytemuck::cast_slice(data);
    let buffer = buffer(gpu, bytes.len() as u64, usage);
    gpu.queue.write_buffer(&buffer, 0, bytes);
    buffer
}

fn upload_image(gpu: &Gpu, image: &Image) -> wgpu::Texture {
    let size =
        wgpu::Extent3d { width: image.width, height: image.height, depth_or_array_layers: 1 };
    let texture = gpu.device.create_texture(&wgpu::TextureDescriptor {
        label: Some("sheet"),
        size,
        mip_level_count: 1,
        sample_count: 1,
        dimension: wgpu::TextureDimension::D2,
        format: wgpu::TextureFormat::Rgba8Unorm,
        usage: wgpu::TextureUsages::TEXTURE_BINDING | wgpu::TextureUsages::COPY_DST,
        view_formats: &[],
        texture_binding_view_dimension: None,
    });
    gpu.queue.write_texture(
        texture.as_image_copy(),
        &image.data,
        wgpu::TexelCopyBufferLayout {
            offset: 0,
            bytes_per_row: Some(image.width * 4),
            rows_per_image: None,
        },
        size,
    );
    texture
}

fn bind(binding: u32, resource: wgpu::BindingResource<'_>) -> wgpu::BindGroupEntry<'_> {
    wgpu::BindGroupEntry { binding, resource }
}

fn uniform_entry(binding: u32, visibility: wgpu::ShaderStages) -> wgpu::BindGroupLayoutEntry {
    buffer_entry(binding, visibility, wgpu::BufferBindingType::Uniform)
}

fn storage_entry(binding: u32) -> wgpu::BindGroupLayoutEntry {
    let ty = wgpu::BufferBindingType::Storage { read_only: true };
    buffer_entry(binding, wgpu::ShaderStages::VERTEX, ty)
}

fn buffer_entry(
    binding: u32,
    visibility: wgpu::ShaderStages,
    ty: wgpu::BufferBindingType,
) -> wgpu::BindGroupLayoutEntry {
    wgpu::BindGroupLayoutEntry {
        binding,
        visibility,
        ty: wgpu::BindingType::Buffer { ty, has_dynamic_offset: false, min_binding_size: None },
        count: None,
    }
}

fn sampler_entry(binding: u32) -> wgpu::BindGroupLayoutEntry {
    wgpu::BindGroupLayoutEntry {
        binding,
        visibility: wgpu::ShaderStages::FRAGMENT,
        ty: wgpu::BindingType::Sampler(wgpu::SamplerBindingType::Filtering),
        count: None,
    }
}

fn texture_entry(binding: u32) -> wgpu::BindGroupLayoutEntry {
    wgpu::BindGroupLayoutEntry {
        binding,
        visibility: wgpu::ShaderStages::FRAGMENT,
        ty: wgpu::BindingType::Texture {
            sample_type: wgpu::TextureSampleType::Float { filterable: true },
            view_dimension: wgpu::TextureViewDimension::D2,
            multisampled: false,
        },
        count: None,
    }
}

// A pipeline of the scene pass. Culling hides what faces away from the camera, and
// nothing blends.
fn scene_pipeline(
    gpu: &Gpu,
    shader: &wgpu::ShaderModule,
    layout: &wgpu::BindGroupLayout,
    [vertex_entry, fragment_entry]: [&str; 2],
    buffers: &[Option<wgpu::VertexBufferLayout<'_>>],
) -> wgpu::RenderPipeline {
    let layout = gpu.device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
        bind_group_layouts: &[Some(layout)],
        ..Default::default()
    });
    gpu.device.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
        label: Some(vertex_entry),
        layout: Some(&layout),
        vertex: wgpu::VertexState {
            module: shader,
            entry_point: Some(vertex_entry),
            compilation_options: Default::default(),
            buffers,
        },
        primitive: wgpu::PrimitiveState { cull_mode: Some(wgpu::Face::Back), ..Default::default() },
        depth_stencil: Some(wgpu::DepthStencilState {
            format: DEPTH_FORMAT,
            depth_write_enabled: Some(true),
            depth_compare: Some(wgpu::CompareFunction::Greater),
            stencil: Default::default(),
            bias: Default::default(),
        }),
        multisample: Default::default(),
        fragment: Some(wgpu::FragmentState {
            module: shader,
            entry_point: Some(fragment_entry),
            compilation_options: Default::default(),
            targets: &[Some(SCENE_FORMAT.into())],
        }),
        multiview_mask: None,
        cache: None,
    })
}
