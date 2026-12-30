//! The device, and reading its textures back.

use std::sync::{Arc, Mutex};
use std::task::{Poll, Waker};

use pixelworld_core::pixels::Image;

/// A device and its queue.
pub struct Gpu {
    pub device: wgpu::Device,
    pub queue: wgpu::Queue,
    pub info: wgpu::AdapterInfo,
}

impl Gpu {
    pub async fn from_adapter(adapter: &wgpu::Adapter) -> Result<Gpu, String> {
        let info = adapter.get_info();
        let (device, queue) = adapter
            .request_device(&wgpu::DeviceDescriptor::default())
            .await
            .map_err(|error| error.to_string())?;
        Ok(Gpu { device, queue, info })
    }

    /// A device without a window, on whatever Vulkan driver there is.
    #[cfg(not(target_arch = "wasm32"))]
    pub fn headless() -> Result<Gpu, String> {
        block_on(async {
            let instance = wgpu::Instance::default();
            let adapter = instance
                .request_adapter(&wgpu::RequestAdapterOptions::default())
                .await
                .map_err(|error| error.to_string())?;
            Gpu::from_adapter(&adapter).await
        })
    }

    /// The adapter's name and driver, for the log.
    pub fn describe(&self) -> String {
        let wgpu::AdapterInfo { name, driver, driver_info, backend, .. } = &self.info;
        format!("{name}, {driver} {driver_info} ({backend})")
    }

    /// Copy a texture's pixels back as RGBA. It must have `COPY_SRC`.
    pub async fn read_texture(&self, texture: &wgpu::Texture) -> Result<Image, String> {
        let (width, height) = (texture.width(), texture.height());
        // Rows come back padded to a multiple of 256 bytes.
        let bytes_per_row = (width * 4).next_multiple_of(wgpu::COPY_BYTES_PER_ROW_ALIGNMENT);
        let buffer = self.device.create_buffer(&wgpu::BufferDescriptor {
            label: Some("readback"),
            size: u64::from(bytes_per_row * height),
            usage: wgpu::BufferUsages::COPY_DST | wgpu::BufferUsages::MAP_READ,
            mapped_at_creation: false,
        });
        let mut encoder = self.device.create_command_encoder(&Default::default());
        encoder.copy_texture_to_buffer(
            texture.as_image_copy(),
            wgpu::TexelCopyBufferInfo {
                buffer: &buffer,
                layout: wgpu::TexelCopyBufferLayout {
                    offset: 0,
                    bytes_per_row: Some(bytes_per_row),
                    rows_per_image: None,
                },
            },
            texture.size(),
        );
        self.queue.submit([encoder.finish()]);
        self.map(&buffer).await?;

        let padded = buffer.get_mapped_range(..).map_err(|error| error.to_string())?;
        let mut data: Vec<u8> = padded
            .chunks_exact(bytes_per_row as usize)
            .flat_map(|row| &row[..(width * 4) as usize])
            .copied()
            .collect();
        // A canvas is often blue first.
        if texture.format() == wgpu::TextureFormat::Bgra8Unorm {
            data.as_chunks_mut::<4>().0.iter_mut().for_each(|pixel| pixel.swap(0, 2));
        }
        Ok(Image { width, height, data })
    }

    // Wait until a buffer can be read. A browser calls back in its own time;
    // elsewhere the device has to be polled.
    async fn map(&self, buffer: &wgpu::Buffer) -> Result<(), String> {
        type Slot = (Option<Result<(), wgpu::BufferAsyncError>>, Option<Waker>);
        let slot = Arc::new(Mutex::new(Slot::default()));
        let filled = slot.clone();
        buffer.map_async(wgpu::MapMode::Read, .., move |result| {
            let mut slot = filled.lock().unwrap();
            slot.0 = Some(result);
            if let Some(waker) = slot.1.take() {
                waker.wake();
            }
        });
        #[cfg(not(target_arch = "wasm32"))]
        self.device.poll(wgpu::PollType::wait_indefinitely()).map_err(|error| error.to_string())?;
        std::future::poll_fn(|context| {
            let mut slot = slot.lock().unwrap();
            match slot.0.take() {
                Some(result) => Poll::Ready(result.map_err(|error| error.to_string())),
                None => {
                    slot.1 = Some(context.waker().clone());
                    Poll::Pending
                }
            }
        })
        .await
    }
}

/// Run a future of this crate to its end. Outside a browser they never wait for
/// anything but the device, which is polled inside them.
#[cfg(not(target_arch = "wasm32"))]
pub fn block_on<T>(future: impl Future<Output = T>) -> T {
    let mut future = std::pin::pin!(future);
    let mut context = std::task::Context::from_waker(Waker::noop());
    loop {
        if let Poll::Ready(value) = future.as_mut().poll(&mut context) {
            return value;
        }
        std::thread::yield_now();
    }
}
