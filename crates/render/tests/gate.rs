//! The gate: can wgpu draw the `floor` reference scene here, without a GPU, exactly
//! as the browser does? It uses the camera centres in `references.json`.

use std::path::Path;

use pixelworld_core::compass::Compass;
use pixelworld_core::pixels::Image;
use pixelworld_core::projection::{CameraView, camera_matrix, view};
use pixelworld_core::tiles::normalise_rect;
use pixelworld_render::{Gpu, Renderer, block_on};
use serde_json::Value;

fn repo_file(path: &str) -> Vec<u8> {
    let path = Path::new(env!("CARGO_MANIFEST_DIR")).join("../..").join(path);
    std::fs::read(&path).unwrap_or_else(|error| panic!("{}: {error}", path.display()))
}

fn json(path: &str) -> Value {
    serde_json::from_slice(&repo_file(path)).unwrap()
}

#[test]
fn floor_scene_matches_every_reference_hash() {
    // A missing adapter must fail the test, never skip it.
    let gpu = Gpu::headless().expect("no Vulkan adapter");
    println!("adapter: {}", gpu.describe());

    let world = json("www/worlds/floor.json");
    let manifest = json("www/assets/basic/basic.json");
    let mut names: Vec<&String> = manifest["tiles"].as_object().unwrap().keys().collect();
    names.sort();

    // The top row has the highest x, and z runs from left to right.
    let rows = world["terrain"]["tiles"].as_array().unwrap();
    let mut floors: Vec<f32> = Vec::new();
    for (r, row) in rows.iter().enumerate() {
        for (z, letter) in row.as_str().unwrap().chars().enumerate() {
            let top = world["legend"][letter.to_string()]["top"].as_str().unwrap();
            let tile = names.iter().position(|name| *name == top).unwrap();
            floors.extend([(rows.len() - 1 - r) as f32, 0.0, z as f32, tile as f32]);
        }
    }

    let sheet = |name: &str| {
        Image::from_png(&repo_file(&format!("www/assets/basic/basic.{name}.png"))).unwrap()
    };
    let (cardinal, diagonal) = (sheet("cardinal"), sheet("diagonal"));
    let renderer = Renderer::new(&gpu, &cardinal, &diagonal, &floors, names.len());

    let references = json("references/references.json");
    let scene = &references["scenes"][0];
    assert_eq!(scene["name"], "floor");
    let mut failures = Vec::new();
    for (compass, expected) in Compass::ALL.into_iter().zip(scene["views"].as_array().unwrap()) {
        assert_eq!(expected["name"], compass.name());
        let center = [0, 1, 2].map(|i| expected["center"][i].as_f64().unwrap() as f32);
        let matrix = camera_matrix(&CameraView::new(view(compass), center));
        let sheet = if compass.is_diagonal() { &diagonal } else { &cardinal };
        let rects: Vec<f32> = names
            .iter()
            .flat_map(|name| {
                let cell = &manifest["tiles"][name.as_str()][compass.name()];
                let rect =
                    ["x", "y", "width", "height"].map(|key| cell[key].as_u64().unwrap() as u32);
                normalise_rect(rect, sheet.width, sheet.height)
            })
            .collect();
        renderer.draw_scene(&gpu, &matrix, compass, &rects);
        let hash = block_on(gpu.read_texture(renderer.scene_texture())).unwrap().hash();
        println!("{:2} {hash} expected {}", compass.name(), expected["hash"]);
        if expected["hash"] != hash.as_str() {
            failures.push(compass.name());
        }
    }
    assert!(failures.is_empty(), "views that differ: {failures:?}");
}
