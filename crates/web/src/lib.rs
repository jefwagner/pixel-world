//! The demo in a web page: the canvas, files, keys, frame loop and messages. What the demo
//! does is in the core, and how it is drawn is in the renderer.
#![cfg(target_arch = "wasm32")]

mod page;
mod verify;

use std::cell::RefCell;
use std::rc::Rc;

use pixelworld_core::bundle::Bundle;
use pixelworld_core::demo::{Demo, Key};
use pixelworld_core::page::{Failure, Fit};
use pixelworld_render::{Gpu, Renderer};
use wasm_bindgen::prelude::*;
use web_sys::{HtmlCanvasElement, KeyboardEvent, console};

use page::{Page, fetch_all};

/// Runs as soon as the module has loaded.
#[wasm_bindgen(start)]
fn start() {
    std::panic::set_hook(Box::new(|info| console::error_1(&info.to_string().into())));
    wasm_bindgen_futures::spawn_local(async {
        let page = Page::find();
        if let Err(failure) = run(&page).await {
            console::error_1(&failure.details().into());
            page.show_failure(&failure);
        }
    });
}

async fn run(page: &Page) -> Result<(), Failure> {
    page.fit();
    let (gpu, surface, config) = open_canvas(&page.canvas).await?;
    let gpu = Rc::new(gpu);
    console::log_1(&format!("adapter: {}", gpu.describe()).into());

    let bundle = Rc::new(Bundle::load(fetch_all).await?);
    let renderer = Renderer::new(&gpu, &bundle, config.format)?;
    let demo = Demo::new(&bundle);
    let app = App { gpu: gpu.clone(), surface, config, renderer, demo, last: None };
    let app = Rc::new(RefCell::new(app));
    // The window may have changed size while everything loaded.
    app.borrow_mut().resize(page.fit());

    listen_for_resizing(page, &app);
    listen_for_keys(&app);
    verify::install(gpu, bundle);
    start_loop(app);
    Ok(())
}

// Get a device, and set the canvas up for it. Without either there is no usable WebGPU.
async fn open_canvas(
    canvas: &HtmlCanvasElement,
) -> Result<(Gpu, wgpu::Surface<'static>, wgpu::SurfaceConfiguration), Failure> {
    fn missing(error: impl ToString) -> Failure {
        Failure::NoWebGpu(error.to_string())
    }
    let instance = wgpu::Instance::default();
    let adapter = instance.request_adapter(&Default::default()).await.map_err(missing)?;
    let gpu = Gpu::from_adapter(&adapter).await.map_err(missing)?;
    let target = wgpu::SurfaceTarget::Canvas(canvas.clone());
    let surface = instance.create_surface(target).map_err(missing)?;
    // The browser's preferred format, which is never sRGB.
    let config = surface
        .get_default_config(&adapter, canvas.width(), canvas.height())
        .ok_or_else(|| missing("the canvas has no format"))?;
    surface.configure(&gpu.device, &config);
    Ok((gpu, surface, config))
}

struct App {
    gpu: Rc<Gpu>,
    surface: wgpu::Surface<'static>,
    config: wgpu::SurfaceConfiguration,
    renderer: Renderer,
    demo: Demo,
    // When the last frame was drawn, in milliseconds.
    last: Option<f64>,
}

impl App {
    fn resize(&mut self, fit: Fit) {
        // Setting a size clears the canvas, even if it's the same size.
        if (self.config.width, self.config.height) != (fit.width, fit.height) {
            (self.config.width, self.config.height) = (fit.width, fit.height);
            self.configure();
        }
    }

    // This also gives the canvas its size.
    fn configure(&self) {
        self.surface.configure(&self.gpu.device, &self.config);
    }

    // The core limits how much one frame can move.
    fn draw(&mut self, now: f64) {
        self.demo.advance((now - self.last.unwrap_or(now)) / 1000.0);
        self.last = Some(now);
        let frame = self.renderer.draw(&self.gpu, &self.demo);

        use wgpu::CurrentSurfaceTexture::{Lost, Outdated, Suboptimal, Success};
        match self.surface.get_current_texture() {
            Success(target) | Suboptimal(target) => {
                let view = target.texture.create_view(&Default::default());
                self.renderer.present(&self.gpu, &frame, &view);
                self.gpu.queue.present(target);
            }
            Outdated | Lost => self.configure(),
            _ => {} // try again in the next frame
        }
    }

    fn press(&mut self, event: &KeyboardEvent) {
        // Leave the browser's own shortcuts alone, such as Ctrl+S.
        if event.ctrl_key() || event.alt_key() || event.meta_key() {
            return;
        }
        let Some(key) = Key::from_name(&event.key()) else { return };
        if key.is_arrow() {
            event.prevent_default(); // it would scroll the page
        }
        self.demo.press(key, event.repeat(), event.shift_key());
        if let Key::NextView | Key::NextFloor | Key::NextWorld | Key::Snap = key {
            console::log_1(&self.describe().into());
        }
    }

    // For the debugging keys, whose effect isn't always plain to see.
    fn describe(&self) -> String {
        format!(
            "view {}, world {}, floor {}, snapping {}",
            self.demo.heading().view.name(),
            self.demo.world().name,
            self.demo.layout().name,
            if self.demo.is_snapped() { "on" } else { "off" },
        )
    }
}

// Call a function for every event of a kind on the window, for as long as the page is open.
fn listen<E: JsCast + 'static>(kind: &str, mut handle: impl FnMut(E) + 'static) {
    let handler = Closure::<dyn FnMut(_)>::new(move |event: web_sys::Event| {
        handle(event.unchecked_into());
    });
    page::window()
        .add_event_listener_with_callback(kind, handler.as_ref().unchecked_ref())
        .expect("adding a listener never fails");
    handler.forget();
}

fn listen_for_resizing(page: &Page, app: &Rc<RefCell<App>>) {
    let (page, app) = (page.clone(), app.clone());
    listen("resize", move |_: web_sys::Event| app.borrow_mut().resize(page.fit()));
}

fn listen_for_keys(app: &Rc<RefCell<App>>) {
    let pressed = app.clone();
    listen("keydown", move |event: KeyboardEvent| pressed.borrow_mut().press(&event));
    let released = app.clone();
    listen("keyup", move |event: KeyboardEvent| {
        if let Some(key) = Key::from_name(&event.key()) {
            released.borrow_mut().demo.release(key);
        }
    });
    // A key released while the page is out of focus sends no keyup.
    let app = app.clone();
    listen("blur", move |_: web_sys::Event| app.borrow_mut().demo.release_all());
}

// Draw whenever the display refreshes.
fn start_loop(app: Rc<RefCell<App>>) {
    fn request(callback: &Closure<dyn FnMut(f64)>) {
        page::window()
            .request_animation_frame(callback.as_ref().unchecked_ref())
            .expect("asking for a frame never fails");
    }
    // The callback asks for itself again, so it has to be able to find itself.
    let callback = Rc::new(RefCell::new(None));
    let again = callback.clone();
    *callback.borrow_mut() = Some(Closure::new(move |now: f64| {
        app.borrow_mut().draw(now);
        request(again.borrow().as_ref().expect("it is set before the first frame"));
    }));
    request(callback.borrow().as_ref().expect("it was just set"));
}
