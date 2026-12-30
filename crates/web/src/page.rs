// The page's elements, its size, and its files.

use pixelworld_core::bundle::FileResult;
use pixelworld_core::page::{Failure, Fit, fit_picture};
use wasm_bindgen::prelude::*;
use wasm_bindgen_futures::JsFuture;
use web_sys::{Document, HtmlCanvasElement, HtmlElement, Response, Window};

pub fn window() -> Window {
    web_sys::window().expect("this runs in a page")
}

fn document() -> Document {
    window().document().expect("a page has a document")
}

/// The parts of `index.html` that the demo uses, and its canvas.
#[derive(Clone)]
pub struct Page {
    pub canvas: HtmlCanvasElement,
    demo: HtmlElement,
    help: HtmlElement,
    message: HtmlElement,
}

impl Page {
    /// Find the elements, and put a new canvas in the page.
    pub fn find() -> Page {
        let find = |id: &str| -> HtmlElement {
            let element = document().get_element_by_id(id);
            element.unwrap_or_else(|| panic!("index.html has no #{id}")).unchecked_into()
        };
        let canvas: HtmlCanvasElement =
            document().create_element("canvas").expect("canvas is an element").unchecked_into();
        canvas.set_id("demoCanvas");
        let demo = find("demo");
        demo.append_child(&canvas).expect("a div can hold a canvas");
        Page { canvas, demo, help: find("help"), message: find("message") }
    }

    /// Make the picture as large as fits above the help line. This sets the size it is
    /// shown at; the number of pixels in the canvas belongs to its surface, except before
    /// there is one.
    pub fn fit(&self) -> Fit {
        let root = document().document_element().expect("a page has a root");
        let fit = fit_picture(
            f64::from(root.client_width()),
            f64::from(root.client_height() - self.help.offset_height()),
            window().device_pixel_ratio(),
        );
        let style = self.canvas.style();
        for (name, value) in [("width", fit.css_width), ("height", fit.css_height)] {
            style.set_property(name, &format!("{value}px")).expect("it is a valid length");
        }
        fit
    }

    /// Show a message in place of the picture.
    pub fn show_failure(&self, failure: &Failure) {
        self.message.set_text_content(Some(failure.message()));
        self.message.set_hidden(false);
        self.help.set_hidden(true);
        self.demo.set_hidden(true);
    }
}

/// Fetch files at the same time, by their paths from the page.
pub async fn fetch_all(paths: Vec<String>) -> Vec<FileResult> {
    let requests: Vec<_> =
        paths.iter().map(|path| JsFuture::from(window().fetch_with_str(path))).collect();
    let mut contents = Vec::new();
    for (path, request) in paths.iter().zip(requests) {
        let file = path.rsplit('/').next().unwrap_or(path);
        contents
            .push(read_body(request).await.map_err(|why| format!("failed to load {file}: {why}")));
    }
    contents
}

async fn read_body(request: JsFuture) -> Result<Vec<u8>, String> {
    let describe = |error: JsValue| format!("{error:?}");
    let response: Response = request.await.map_err(describe)?.unchecked_into();
    if !response.ok() {
        return Err(response.status().to_string());
    }
    let body = JsFuture::from(response.array_buffer().map_err(describe)?);
    Ok(js_sys::Uint8Array::new(&body.await.map_err(describe)?).to_vec())
}
