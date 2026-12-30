//! Compares the turns between views with the CPU prediction in `data/turns.png`, which
//! `tools/make-turns.mjs` writes.
//!
//! Between the views nothing lines up with the pixel grid, so a few samples can round
//! differently. More than 1% of a frame would point to a mistake. notes/rust-port.md has the
//! counts for lavapipe.

use std::path::Path;

use pixelworld_core::bundle::{Bundle, block_on};
use pixelworld_core::compass::Compass;
use pixelworld_core::demo::Demo;
use pixelworld_core::pixels::Image;
use pixelworld_core::projection::{BUFFER_HEIGHT, BUFFER_WIDTH};
use pixelworld_render::{Gpu, Renderer, SCENE_FORMAT};

const POINTS: [f64; 4] = [0.1, 0.45, 0.55, 0.9];
const ONE_PERCENT: usize = (BUFFER_WIDTH * BUFFER_HEIGHT / 100) as usize;

#[test]
fn every_turn_is_close_to_the_prediction() {
    let gpu = Gpu::headless().expect("no Vulkan adapter");
    println!("adapter: {}", gpu.describe());
    let root = Path::new(env!("CARGO_MANIFEST_DIR"));
    let bundle = Bundle::from_folder(&root.join("../../www")).unwrap();
    let predicted = std::fs::read(root.join("tests/data/turns.png")).unwrap();
    let predicted = Image::from_png(&predicted).unwrap();
    let mut renderer = Renderer::new(&gpu, &bundle, SCENE_FORMAT).unwrap();
    let mut demo = Demo::new(&bundle); // opens on the village
    let mut read = |demo: &Demo| {
        renderer.draw(&gpu, demo);
        block_on(gpu.read_texture(renderer.scene_texture())).unwrap()
    };

    let mut counts = Vec::new();
    let turns = Compass::ALL.into_iter().flat_map(|from| [(from, 1), (from, -1)]);
    for (row, (from, step)) in (0..).zip(turns) {
        let row_counts = POINTS.map(|done| {
            let column = POINTS.iter().position(|point| *point == done).unwrap() as u32;
            demo.jump_into_turn(from, step, done);
            let (left, top) = (column * BUFFER_WIDTH, row * BUFFER_HEIGHT);
            let expected = predicted.crop(left, top, BUFFER_WIDTH, BUFFER_HEIGHT);
            read(&demo).differing(&expected).len()
        });
        let to = from.neighbour(step);
        println!("{:>2} to {:<2} {row_counts:3?}", from.name(), to.name());
        counts.extend(row_counts);

        // A turn starts and ends exactly on the still views.
        for (still, done) in [(from, 0.0), (to, 1.0)] {
            demo.jump_into_turn(from, step, done);
            let turning = read(&demo);
            demo.jump_to_view(still);
            assert!(turning == read(&demo), "{from:?} to {to:?} at {done} isn't {still:?}");
        }
    }
    let total: usize = counts.iter().sum();
    println!("{} frames, {total} pixels differ in all", counts.len());
    assert_eq!(counts.len(), 64);
    assert!(counts.iter().all(|count| *count <= ONE_PERCENT), "over 1% of a frame: {counts:?}");
}
