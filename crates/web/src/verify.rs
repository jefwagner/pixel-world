// `await verifyReferences()` in the browser's console: the reference scenes on a real GPU.

use std::rc::Rc;

use pixelworld_core::bundle::Bundle;
use pixelworld_core::compass::Compass;
use pixelworld_core::demo::Demo;
use pixelworld_core::references::References;
use pixelworld_render::{Gpu, Renderer, SCENE_FORMAT};
use wasm_bindgen::prelude::*;
use wasm_bindgen_futures::future_to_promise;
use web_sys::console;

use crate::page::{fetch_all, window};

/// Make the function available to the console.
pub fn install(gpu: Rc<Gpu>, bundle: Rc<Bundle>) {
    let verify = Closure::<dyn Fn() -> js_sys::Promise>::new(move || {
        let (gpu, bundle) = (gpu.clone(), bundle.clone());
        future_to_promise(async move { Ok(verify(&gpu, &bundle).await?.into()) })
    });
    set(&window(), "verifyReferences", verify.as_ref());
    verify.forget();
}

fn set(object: &JsValue, name: &str, value: &JsValue) {
    js_sys::Reflect::set(object, &name.into(), value).expect("it is an ordinary object");
}

// Draw five scenes in eight views, compare their 80 hashes, and print a table. It returns the
// table's rows. It has a demo and a renderer of its own, so the one on screen isn't disturbed.
async fn verify(gpu: &Gpu, bundle: &Bundle) -> Result<js_sys::Array, String> {
    let file = fetch_all(vec!["references.json".into()]).await.remove(0)?;
    let references = References::parse(&file)?;
    let mut demo = Demo::new(bundle);
    let mut renderer = Renderer::new(gpu, bundle, SCENE_FORMAT)?;

    let rows = js_sys::Array::new();
    let mut matching = [0, 0];
    for scene in &references.scenes {
        demo.show_reference(scene)?;
        for (compass, expected) in Compass::ALL.into_iter().zip(&scene.views) {
            demo.jump_to_view(compass);
            let images = renderer.read_reference(gpu, &demo).await?;
            let row = js_sys::Object::new();
            set(&row, "scene", &scene.name.as_str().into());
            set(&row, "view", &expected.name.as_str().into());
            let hashes = [("hash", &expected.hash), ("windowHash", &expected.window_hash)];
            for (i, (name, expected)) in hashes.into_iter().enumerate() {
                let actual = images[i].hash();
                let is_same = actual == *expected;
                matching[i] += u32::from(is_same);
                let result =
                    if is_same { "ok".into() } else { format!("{actual}, not {expected}") };
                set(&row, name, &result.into());
            }
            rows.push(&row);
        }
    }
    console::table_1(&rows);
    let [buffers, windows] = matching;
    console::log_1(&format!("{buffers} of 40 hash, {windows} of 40 windowHash").into());
    Ok(rows)
}
