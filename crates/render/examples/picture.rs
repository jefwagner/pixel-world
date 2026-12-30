//! Writes a PNG of any world, from any view or in the middle of a turn. No window or GPU is
//! needed: a software Vulkan driver will do.

use std::path::Path;

use pixelworld_core::bundle::{Bundle, block_on};
use pixelworld_core::compass::Compass;
use pixelworld_core::demo::Demo;
use pixelworld_render::{Gpu, Renderer, SCENE_FORMAT};

const USAGE: &str = "\
usage: cargo run -p pixelworld-render --example picture -- WORLD VIEW OUT.png [options]

  WORLD                floor, block, building or village
  VIEW                 N, NE, E, SE, S, SW, W or NW
  --turn next DONE     part of the way to the next view, clockwise: DONE is 0 to 1
  --turn back DONE     or to the previous one
  --at X Z             put the hero here, in tiles
  --buffer             the whole 180 x 150 buffer, not the visible window
  --scale N            enlarge the window N times (1 by default)";

struct Options {
    world: String,
    view: Compass,
    out: String,
    turn: Option<(i32, f64)>,
    at: Option<(f64, f64)>,
    is_buffer: bool,
    scale: u32,
}

fn read_options(args: impl Iterator<Item = String>) -> Result<Options, String> {
    let mut args = args;
    let mut next = |what: &str| args.next().ok_or(format!("expected {what}"));
    fn number<T: std::str::FromStr>(text: String) -> Result<T, String> {
        text.parse().map_err(|_| format!("not a number: {text}"))
    }
    let world = next("a world")?;
    let view = next("a view")?;
    let view = Compass::from_name(&view).ok_or(format!("unknown view: {view}"))?;
    let out = next("a file to write")?;
    let mut options =
        Options { world, view, out, turn: None, at: None, is_buffer: false, scale: 1 };
    while let Ok(option) = next("") {
        match option.as_str() {
            "--turn" => {
                let step = match next("next or back")?.as_str() {
                    "next" => 1,
                    "back" => -1,
                    other => return Err(format!("expected next or back, found {other}")),
                };
                options.turn = Some((step, number(next("a share of the turn")?)?));
            }
            "--at" => options.at = Some((number(next("x")?)?, number(next("z")?)?)),
            "--buffer" => options.is_buffer = true,
            "--scale" => options.scale = number(next("a scale")?)?,
            other => return Err(format!("unknown option: {other}")),
        }
    }
    if options.scale == 0 || options.scale > 40 {
        return Err("the scale must be from 1 to 40".into());
    }
    Ok(options)
}

fn draw(options: &Options) -> Result<(), String> {
    let gpu = Gpu::headless()?;
    eprintln!("adapter: {}", gpu.describe());
    let www = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../www");
    let bundle = Bundle::from_folder(&www)?;
    let mut demo = Demo::new(&bundle);
    let world = bundle.worlds.iter().position(|world| world.name == options.world);
    demo.show_world(world.ok_or(format!("unknown world: {}", options.world))?);
    if let Some((x, z)) = options.at {
        let player = demo.world().player.ok_or("this world has no hero")?;
        let mut objects = demo.objects().to_vec();
        (objects[player].x, objects[player].z) = (x, z);
        demo.replace_objects(objects);
    }
    match options.turn {
        Some((step, done)) => demo.jump_into_turn(options.view, step, done),
        None => demo.jump_to_view(options.view),
    }

    let mut renderer = Renderer::new(&gpu, &bundle, SCENE_FORMAT)?;
    let frame = renderer.draw(&gpu, &demo);
    let image = if options.is_buffer {
        block_on(gpu.read_texture(renderer.scene_texture()))?
    } else {
        block_on(gpu.read_texture(&renderer.present_to_texture(&gpu, &frame, options.scale)))?
    };
    let png = image.to_png()?;
    std::fs::write(&options.out, png).map_err(|error| format!("{}: {error}", options.out))?;
    println!("{}: {} x {}, hash {}", options.out, image.width, image.height, image.hash());
    Ok(())
}

fn main() {
    let options = read_options(std::env::args().skip(1)).unwrap_or_else(|error| {
        eprintln!("{error}\n\n{USAGE}");
        std::process::exit(2);
    });
    if let Err(error) = draw(&options) {
        eprintln!("{error}");
        std::process::exit(1);
    }
}
