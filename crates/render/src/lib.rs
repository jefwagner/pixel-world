//! Draws PixelWorld with wgpu, into any texture it is given.
//!
//! The port of the GPU half of `www/demo.js`. It uses `www/shader.wgsl` as it is.

mod gpu;
mod renderer;

pub use gpu::Gpu;
#[cfg(not(target_arch = "wasm32"))]
pub use gpu::block_on;
pub use renderer::{Renderer, SCENE_FORMAT};
