//! Draws the five reference scenes in all eight views, and compares every pixel with
//! `references/`. The camera comes from the core, not from the file.

use std::path::{Path, PathBuf};

use pixelworld_core::bundle::{Bundle, block_on};
use pixelworld_core::compass::Compass;
use pixelworld_core::demo::{Demo, Frame};
use pixelworld_core::pixels::Image;
use pixelworld_core::projection::{
    BUFFER_HEIGHT, BUFFER_WIDTH, CROP_ORIGIN_X, CROP_ORIGIN_Y, SCREEN_HEIGHT, SCREEN_WIDTH,
};
use pixelworld_core::references::References;
use pixelworld_render::{Gpu, Renderer, SCENE_FORMAT};

// The demo's scale on a screen of 640 x 480 or a little more.
const SCALE: u32 = 4;

fn repo(path: &str) -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../..").join(path)
}

// What differs, for the message: how much, and where it starts.
fn describe(actual: &Image, expected: &Image) -> String {
    let differing = actual.differing(expected);
    format!("{} pixels differ, first at {:?}", differing.len(), differing.first())
}

// Each scene by itself, so that they run side by side and one failure says which.
#[test]
fn floor_matches() {
    check("floor");
}

#[test]
fn block_matches() {
    check("block");
}

#[test]
fn building_matches() {
    check("building");
}

#[test]
fn village_matches() {
    check("village");
}

// The JavaScript version was never compared with a GPU here, only predicted.
#[test]
fn village_alley_matches() {
    check("village-alley");
}

fn check(scene: &str) {
    // A missing adapter must fail the test, never skip it.
    let gpu = Gpu::headless().expect("no Vulkan adapter");
    println!("adapter: {}", gpu.describe());
    let bundle = Bundle::from_folder(&repo("www")).unwrap();
    let references =
        References::parse(&std::fs::read(repo("references/references.json")).unwrap()).unwrap();
    let mut renderer = Renderer::new(&gpu, &bundle, SCENE_FORMAT).unwrap();
    let mut demo = Demo::new(&bundle);

    let (mut hashes, mut window_hashes, mut failures) = (0, 0, Vec::new());
    assert_eq!(references.scenes.len(), 5);
    let scene = references.scenes.iter().find(|other| other.name == scene).unwrap();
    demo.show_reference(scene).unwrap();
    let picture = std::fs::read(repo("references").join(&scene.picture)).unwrap();
    let picture = Image::from_png(&picture).unwrap();
    assert_eq!(scene.views.len(), 8);
    for (compass, expected) in Compass::ALL.into_iter().zip(&scene.views) {
        assert_eq!(expected.name, compass.name());
        let what = format!("{} {}", scene.name, expected.name);
        demo.jump_to_view(compass);
        let frame = renderer.draw(&gpu, &demo);
        let center = frame.placed.camera.center.map(f64::from);
        assert_eq!(center, expected.center, "{what}: center");
        let window = [expected.window.x, expected.window.y].map(|value| value as i32);
        assert_eq!(frame.placed.window_origin(), window, "{what}: window");

        let read = |texture: &wgpu::Texture| block_on(gpu.read_texture(texture)).unwrap();
        let buffer = read(renderer.scene_texture());
        let start = expected.picture;
        let wanted = picture.crop(start.x, start.y, BUFFER_WIDTH, BUFFER_HEIGHT);
        if buffer.hash() == expected.hash {
            hashes += 1;
        } else {
            failures.push(format!("{what} buffer: {}", describe(&buffer, &wanted)));
        }

        // The hash is of a window that starts on a whole pixel. The demo's starting
        // target is half a pixel off the grid in the diagonal views of worlds without a
        // player, so there it shows a window between pixels, which is compared below.
        let whole = Frame { placed: frame.placed.with_whole_window(), ..frame.clone() };
        let small = read(&renderer.present_to_texture(&gpu, &whole, 1));
        let wanted = wanted.crop(expected.window.x, expected.window.y, SCREEN_WIDTH, SCREEN_HEIGHT);
        if small.hash() == expected.window_hash {
            window_hashes += 1;
        } else {
            failures.push(format!("{what} window: {}", describe(&small, &wanted)));
        }

        // At a larger scale every art pixel is a whole square of one colour.
        let large = read(&renderer.present_to_texture(&gpu, &whole, SCALE));
        let is_enlarged = (0..large.height).all(|y| {
            (0..large.width).all(|x| large.pixel(x, y) == small.pixel(x / SCALE, y / SCALE))
        });
        if !is_enlarged {
            failures.push(format!("{what}: not enlarged exactly"));
        }

        // What the demo shows: each screen pixel is the buffer pixel under its middle.
        let shown = read(&renderer.present_to_texture(&gpu, &frame, SCALE));
        let [left, top] = [
            CROP_ORIGIN_X + frame.placed.crop_offset[0],
            CROP_ORIGIN_Y + frame.placed.crop_offset[1],
        ];
        let under =
            |start: f64, at: u32| (start + (f64::from(at) + 0.5) / f64::from(SCALE)).floor() as u32;
        let is_shown = (0..shown.height).all(|y| {
            (0..shown.width)
                .all(|x| shown.pixel(x, y) == buffer.pixel(under(left, x), under(top, y)))
        });
        if !is_shown {
            failures.push(format!("{what}: the demo's own window isn't exact"));
        }
    }
    println!("{}: {hashes} of 8 hash, {window_hashes} of 8 windowHash", scene.name);
    assert!(failures.is_empty(), "{}", failures.join("\n"));
    assert_eq!((hashes, window_hashes), (8, 8));
}
