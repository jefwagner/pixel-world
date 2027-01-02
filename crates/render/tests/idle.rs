//! Plays the village's idles on a GPU, without walking or turning.

use std::path::Path;

use pixelworld_core::bundle::{Bundle, block_on};
use pixelworld_core::demo::Demo;
use pixelworld_render::{Gpu, Renderer, SCENE_FORMAT};

#[test]
fn the_village_moves_and_comes_back() {
    let gpu = Gpu::headless().expect("no Vulkan adapter");
    let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../www");
    let bundle = Bundle::from_folder(&root).unwrap();
    let mut renderer = Renderer::new(&gpu, &bundle, SCENE_FORMAT).unwrap();
    let mut demo = Demo::new(&bundle); // opens on the village
    let mut read = |demo: &Demo| {
        renderer.draw(&gpu, demo);
        block_on(gpu.read_texture(renderer.scene_texture())).unwrap()
    };
    // Sixteenths of a second add up exactly.
    let wait = |demo: &mut Demo, sixteenths| {
        (0..sixteenths).for_each(|_| demo.advance(0.0625));
    };

    let start = read(&demo);
    wait(&mut demo, 10);
    let later = read(&demo);
    assert!(!later.differing(&start).is_empty(), "nothing moved after 0.625 s");
    // The hero's four frames and the plants' two both take a second.
    wait(&mut demo, 6);
    assert!(read(&demo) == start, "not the same after a second");
}
