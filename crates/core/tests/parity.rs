//! Compares the port with the JavaScript, using the numbers that `tools/make-parity.mjs`
//! wrote to `data/`. `f64` values may differ by 1e-9 and `f32` ones by 1e-6, absolute or
//! relative. Integers, names and choices must be equal.

use std::path::Path;

use pixelworld_core::bundle::Bundle;
use pixelworld_core::compass::Compass;
use pixelworld_core::demo::{Demo, Key, START_WORLD};
use pixelworld_core::floor::{floor_instances, floor_layouts, tile_rects};
use pixelworld_core::manifest::Manifest;
use pixelworld_core::projection::{PlacedCamera, camera_matrix, place_camera, view};
use pixelworld_core::roofs::{roof_cells, roof_instances};
use pixelworld_core::scene::{Wall, scene_surfaces};
use pixelworld_core::sprites::{
    aim_at_object, follow_camera, sprite_cells, sprite_instances, sprite_picture,
};
use pixelworld_core::tiles::scene_params;
use pixelworld_core::turning::{Heading, turn_camera};
use pixelworld_core::walking::{HeldKeys, find_obstacles, walk, walk_heading};
use pixelworld_core::walls::{wall_cells, wall_instances};
use pixelworld_core::world::{World, WorldObject};
use serde_json::Value;

fn data(name: &str) -> Value {
    let path = Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/data").join(name);
    serde_json::from_slice(&std::fs::read(path).unwrap()).unwrap()
}

fn bundle() -> Bundle {
    let www = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../www");
    Bundle::from_folder(&www).unwrap()
}

fn list(value: &Value) -> &Vec<Value> {
    value.as_array().unwrap_or_else(|| panic!("not a list: {value}"))
}

fn number(value: &Value) -> f64 {
    value.as_f64().unwrap_or_else(|| panic!("not a number: {value}"))
}

fn whole(value: &Value) -> i64 {
    value.as_i64().unwrap_or_else(|| panic!("not a whole number: {value}"))
}

fn compass(index: &Value) -> Compass {
    Compass::ALL[whole(index) as usize]
}

#[track_caller]
fn assert_close(actual: f64, expected: &Value, tolerance: f64, what: &str) {
    let expected = number(expected);
    let allowed = tolerance * expected.abs().max(1.0);
    assert!((actual - expected).abs() <= allowed, "{what}: {actual}, expected {expected}");
}

#[track_caller]
fn assert_f64s(actual: &[f64], expected: &Value, what: &str) {
    assert_eq!(actual.len(), list(expected).len(), "{what}: length");
    for (i, (actual, expected)) in actual.iter().zip(list(expected)).enumerate() {
        assert_close(*actual, expected, 1e-9, &format!("{what}[{i}]"));
    }
}

#[track_caller]
fn assert_f32s(actual: &[f32], expected: &Value, what: &str) {
    assert_eq!(actual.len(), list(expected).len(), "{what}: length");
    for (i, (actual, expected)) in actual.iter().zip(list(expected)).enumerate() {
        assert_close(f64::from(*actual), expected, 1e-6, &format!("{what}[{i}]"));
    }
}

#[track_caller]
fn assert_camera(actual: &PlacedCamera, expected: &Value, what: &str) {
    let camera = &actual.camera;
    let angles = [camera.azimuth, camera.elevation, camera.stretch_width, camera.stretch_height];
    assert_f32s(&camera.center, &expected["center"], &format!("{what} center"));
    assert_f64s(&angles, &expected["angles"], &format!("{what} angles"));
    assert_f64s(&actual.crop_offset, &expected["crop"], &format!("{what} crop"));
    assert_f32s(&actual.window, &expected["window"], &format!("{what} window"));
    assert_f32s(&camera_matrix(camera), &expected["matrix"], &format!("{what} matrix"));
}

#[test]
fn cameras_match() {
    let cases = data("cameras.json");
    assert_eq!(list(&cases).len(), 8 * 9 * 2);
    for case in list(&cases) {
        let (compass, snap) = (compass(&case["view"]), case["snap"].as_bool().unwrap());
        let target = [0, 1].map(|i| number(&case["target"][i]));
        let placed = place_camera(view(compass), target, snap);
        assert_camera(&placed, case, &format!("{compass:?} at {target:?}, snap {snap}"));
    }
}

#[test]
fn cells_match_in_every_view_and_turn() {
    let manifest = bundle().manifest;
    let cases = data("cells.json");
    for (compass, case) in Compass::ALL.into_iter().zip(list(&cases)) {
        let what = |name: &str| format!("{compass:?} {name}");
        assert_f32s(&scene_params(compass), &case["params"], &what("params"));
        assert_f32s(&tile_rects(&manifest, compass), &case["tiles"], &what("tiles"));
        assert_f32s(&sprite_cells(&manifest, compass, 0.0), &case["sprites"], &what("sprites"));
        let idling = sprite_cells(&manifest, compass, number(&case["clock"]));
        assert_f32s(&idling, &case["idling"], &what("idling"));
        assert_eq!(list(&case["surfaces"]).len(), 3);
        for turn in list(&case["surfaces"]) {
            let other = compass.neighbour(whole(&turn["step"]) as i32);
            let walls = wall_cells(&manifest, compass, other);
            assert_f32s(&walls, &turn["walls"], &what("walls"));
            let roofs = roof_cells(&manifest, compass, other);
            assert_f32s(&roofs, &turn["roofs"], &what("roofs"));
        }
    }
}

// An object as the JavaScript writes it.
fn assert_object(actual: &WorldObject, expected: &Value, manifest: &Manifest, what: &str) {
    assert_eq!(manifest.sprites[actual.sprite].0, expected["sprite"], "{what}");
    assert_f64s(
        &[actual.x, actual.y, actual.z],
        &Value::from(["x", "y", "z"].map(|key| number(&expected[key])).to_vec()),
        what,
    );
    let facing = actual.facing.map(|facing| i64::from(facing.degrees()));
    assert_eq!(facing, expected["facing"].as_i64(), "{what} facing");
}

fn assert_walls(actual: &[Wall], expected: &Value, manifest: &Manifest, what: &str) {
    assert_eq!(actual.len(), list(expected).len(), "{what}: how many");
    for (wall, expected) in actual.iter().zip(list(expected)) {
        let place = [wall.x, wall.z, wall.level].map(i64::from);
        assert_eq!(place, ["x", "z", "level"].map(|key| whole(&expected[key])), "{what}");
        assert_eq!(wall.face.name(), expected["face"], "{what}");
        assert_eq!(manifest.walls[wall.wall].0, expected["wall"], "{what}");
    }
}

fn assert_world(world: &World, expected: &Value, manifest: &Manifest) {
    let name = &world.name;
    assert_eq!(*name, expected["name"]);
    assert_eq!(world.tileset, expected["tileset"]);
    assert_eq!(i64::from(world.width), whole(&expected["width"]));
    assert_eq!(i64::from(world.depth), whole(&expected["depth"]));
    let tiles: Vec<usize> =
        list(&expected["tiles"]).iter().map(|tile| whole(tile) as usize).collect();
    assert_eq!(world.tiles, tiles, "{name} tiles");

    assert_eq!(world.blocks.len(), list(&expected["blocks"]).len(), "{name} blocks");
    for (block, expected) in world.blocks.iter().zip(list(&expected["blocks"])) {
        let place = [block.x, block.z, block.level].map(i64::from);
        assert_eq!(place, ["x", "z", "level"].map(|key| whole(&expected[key])), "{name}");
        assert_eq!(manifest.walls[block.wall].0, expected["wall"]);
        assert_eq!(manifest.tiles[block.roof].0, expected["roof"]);
    }
    assert_eq!(world.slopes.len(), list(&expected["slopes"]).len(), "{name} slopes");
    for (slope, expected) in world.slopes.iter().zip(list(&expected["slopes"])) {
        let place = [slope.x, slope.z, slope.level].map(i64::from);
        assert_eq!(place, ["x", "z", "level"].map(|key| whole(&expected[key])), "{name}");
        assert_eq!(slope.uphill.name(), expected["uphill"]);
        assert_eq!(manifest.walls[slope.wall].0, expected["wall"]);
        assert_eq!(manifest.roofs[slope.roof].0, expected["roof"]);
    }
    assert_eq!(world.objects.len(), list(&expected["objects"]).len(), "{name} objects");
    for (i, (object, expected)) in world.objects.iter().zip(list(&expected["objects"])).enumerate()
    {
        assert_object(object, expected, manifest, &format!("{name} object {i}"));
    }
    assert_eq!(world.player.map(|player| player as i64), expected["player"].as_i64());
}

#[test]
fn worlds_and_what_is_drawn_for_them_match() {
    let Bundle { manifest, worlds, .. } = bundle();
    let cases = data("worlds.json");
    assert_eq!(list(&cases).len(), worlds.len());
    for (world, case) in worlds.iter().zip(list(&cases)) {
        let name = &world.name;
        assert_world(world, &case["world"], &manifest);

        let layouts = floor_layouts(world, &manifest);
        assert_eq!(layouts.len(), list(&case["layouts"]).len());
        for (layout, expected) in layouts.iter().zip(list(&case["layouts"])) {
            assert_eq!(layout.name, expected["name"]);
            let tiles: String = layout.tiles.iter().map(usize::to_string).collect();
            assert_eq!(tiles, expected["tiles"], "{name} {}", layout.name);
        }

        let surfaces = scene_surfaces(&world.blocks, &world.slopes, &layouts[0]);
        let expected = &case["surfaces"];
        assert_walls(&surfaces.walls, &expected["walls"], &manifest, name);
        assert_walls(&surfaces.left_gables, &expected["leftGables"], &manifest, name);
        assert_walls(&surfaces.right_gables, &expected["rightGables"], &manifest, name);

        assert_f32s(&floor_instances(&surfaces.floors), &case["floorInstances"], name);
        let walls =
            surfaces.walls.iter().chain(&surfaces.left_gables).chain(&surfaces.right_gables);
        assert_f32s(&wall_instances(walls), &case["wallInstances"], name);
        assert_f32s(&roof_instances(&surfaces.slopes), &case["roofInstances"], name);
        assert_f32s(&sprite_instances(&world.objects), &case["spriteInstances"], name);

        for (compass, expected) in Compass::ALL.into_iter().zip(list(&case["cameras"])) {
            let middle = [world.width, world.depth].map(|size| f64::from(size) / 2.0);
            let placed = match world.player {
                None => place_camera(view(compass), middle, true),
                Some(player) => {
                    follow_camera(view(compass), &world.objects[player], &manifest, true)
                }
            };
            assert_camera(&placed, expected, &format!("{name} {compass:?}"));
        }
    }
}

#[test]
fn bad_files_get_the_same_messages() {
    let manifest = bundle().manifest;
    let cases = data("errors.json");
    let check = |kind: &str, read: &dyn Fn(&Value) -> Result<(), String>| {
        let cases = list(&cases[kind]);
        let accepted = cases.iter().filter(|case| case["message"].is_null()).count();
        assert!(accepted > 0 && cases.len() > accepted + 50, "{kind}: too few cases");
        for case in cases {
            let message = read(&case["json"]).err();
            assert_eq!(message.as_deref(), case["message"].as_str(), "{}", case["json"]);
        }
    };
    check("manifests", &|json| Manifest::parse(json).map(drop));
    check("worlds", &|json| World::parse(json, &manifest).map(drop));
}

#[test]
fn turns_match() {
    let Bundle { manifest, worlds, .. } = bundle();
    let village = worlds.iter().find(|world| world.name == START_WORLD).unwrap();
    let case = data("turns.json");
    let [x, z] = ["x", "z"].map(|key| number(&case["player"][key]));
    let player = WorldObject { x, z, ..village.objects[village.player.unwrap()].clone() };
    let target = [0, 1].map(|i| number(&case["target"][i]));

    assert_eq!(list(&case["cameras"]).len(), 16 * 10);
    for expected in list(&case["cameras"]) {
        let (from, done) = (compass(&expected["view"]), number(&expected["done"]));
        let to = from.neighbour(whole(&expected["step"]) as i32);
        let what = format!("{from:?} to {to:?} at {done}");

        let follow = |compass| follow_camera(view(compass), &player, &manifest, true);
        let turned = turn_camera(&follow(from), &follow(to), done);
        let pictures = if done < 0.5 { from } else { to };
        let picture = sprite_picture(&manifest, &player, pictures, 0.0);
        let followed = aim_at_object(turned.camera, &player, &picture);
        assert_camera(&followed, &expected["followed"], &format!("{what}, followed"));

        let place = |compass| place_camera(view(compass), target, true);
        let free = turn_camera(&place(from), &place(to), done);
        assert_camera(&free, &expected["free"], &format!("{what}, free"));
    }

    for motion in list(&case["motions"]) {
        let seconds = number(&motion["seconds"]);
        let mut heading = Heading::still_at(compass(&motion["start"]));
        for (i, expected) in list(&motion["frames"]).iter().enumerate() {
            for press in list(&motion["presses"]) {
                if whole(&press[0]) == i as i64 {
                    heading = heading.press(whole(&press[1]) as i32);
                }
            }
            heading = heading.advance(seconds);
            let what = format!("{} at {seconds}, frame {i}", motion["name"]);
            assert_eq!(heading.view, compass(&expected[0]), "{what}");
            assert_eq!(i64::from(heading.step), whole(&expected[1]), "{what}");
            assert_close(heading.done, &expected[2], 1e-9, &what);
            assert_close(heading.speed, &expected[3], 1e-9, &what);
            assert_eq!(i64::from(heading.next), whole(&expected[4]), "{what}");
        }
    }
}

#[test]
fn walks_match() {
    let Bundle { manifest, worlds, .. } = bundle();
    let village = worlds.iter().find(|world| world.name == START_WORLD).unwrap();
    let player = village.player.unwrap();
    let case = data("walks.json");

    let obstacles = find_obstacles(village, &manifest, player);
    let expected = &case["obstacles"];
    assert_close(obstacles.radius, &expected["radius"], 1e-9, "radius");
    assert_close(obstacles.width, &expected["width"], 1e-9, "width");
    assert_close(obstacles.depth, &expected["depth"], 1e-9, "depth");
    let blocks: Vec<[i64; 2]> = list(&expected["blocks"])
        .iter()
        .map(|block| [whole(&block[0]), whole(&block[1])])
        .collect();
    let found: Vec<_> = obstacles.blocks.iter().map(|block| block.map(i64::from)).collect();
    assert_eq!(found, blocks);
    assert_eq!(obstacles.circles.len(), list(&expected["circles"]).len());
    for (circle, expected) in obstacles.circles.iter().zip(list(&expected["circles"])) {
        assert_f64s(&[circle.x, circle.z, circle.radius], expected, "circle");
    }

    let mut frames = 0;
    for case in list(&case["walks"]) {
        let [x, z] = [0, 1].map(|i| number(&case["start"][i]));
        // The hero goes on from the port's own position, so that differences add up.
        let mut object = WorldObject { x, z, ..village.objects[player].clone() };
        for leg in list(&case["legs"]) {
            let keys = whole(&leg["keys"]);
            let held = HeldKeys {
                up: keys & 1 != 0,
                down: keys & 2 != 0,
                left: keys & 4 != 0,
                right: keys & 8 != 0,
            };
            let heading = walk_heading(held, compass(&leg["view"]));
            for expected in list(&leg["frames"]) {
                object = walk(&object, heading, number(&leg["seconds"]), &obstacles);
                let what = format!("{} frame {frames}", case["name"]);
                assert_close(object.x, &expected[0], 1e-9, &what);
                assert_close(object.z, &expected[1], 1e-9, &what);
                let facing = object.facing.unwrap().degrees();
                assert_eq!(i64::from(facing), whole(&expected[2]), "{what}");
                assert_close(object.walked.unwrap_or(-1.0), &expected[3], 1e-9, &what);
                frames += 1;
            }
        }
    }
    assert!(frames >= 2000, "only {frames} frames");
}

// --- the demo's state, which demo.js keeps to itself -----------------------------

fn demo() -> Demo {
    Demo::new(&bundle())
}

fn press(demo: &mut Demo, name: &str) {
    demo.press(Key::from_name(name).unwrap(), false, false);
}

fn hero(demo: &Demo) -> WorldObject {
    demo.objects()[demo.world().player.unwrap()].clone()
}

#[test]
fn the_demo_opens_on_the_village_from_the_north_east() {
    let demo = demo();
    assert_eq!(demo.world().name, "village");
    assert_eq!(demo.layout().name, "own");
    assert_eq!(demo.heading(), Heading::still_at(Compass::NE));
    assert!(demo.is_snapped());
}

#[test]
fn held_arrows_walk_the_hero_until_released_or_out_of_focus() {
    let mut demo = demo();
    let start = hero(&demo);
    demo.advance(0.05);
    assert_eq!(hero(&demo), start);

    press(&mut demo, "ArrowUp");
    demo.advance(0.05);
    let walking = hero(&demo);
    assert_eq!((walking.facing, walking.walked), (Some(Compass::NE), Some(0.05)));
    demo.release(Key::Up);
    demo.advance(0.05);
    assert_eq!(hero(&demo), WorldObject { walked: None, ..walking });

    press(&mut demo, "ArrowUp");
    demo.release_all();
    demo.advance(0.05);
    assert_eq!(hero(&demo).walked, None);
}

#[test]
fn a_frame_moves_time_by_a_tenth_of_a_second_at_most() {
    let mut demo = demo();
    press(&mut demo, "ArrowUp");
    demo.advance(60.0);
    assert_eq!(hero(&demo).walked, Some(0.1));
}

#[test]
fn a_held_turn_key_is_one_press_and_the_hero_waits() {
    let mut demo = demo();
    press(&mut demo, "ArrowUp");
    press(&mut demo, "e");
    let before = hero(&demo);
    for _ in 0..5 {
        demo.press(Key::TurnOn, true, false);
        demo.advance(0.02);
    }
    assert_eq!(demo.heading().next, 0);
    assert_eq!(hero(&demo), before);
    let frame = demo.frame();
    assert!(frame.is_turning);
    assert_eq!(frame.draws.len(), 2);
    assert_eq!((frame.draws[0].cells, frame.draws[1].cells), (Compass::NE, Compass::E));
    assert_eq!(frame.draws[1].switched, demo.heading().done);
    for _ in 0..12 {
        demo.advance(0.02);
    }
    assert_eq!(demo.heading(), Heading::still_at(Compass::E));

    press(&mut demo, "Q");
    demo.advance(0.02);
    assert_eq!(demo.heading().step, -1);
}

#[test]
fn debug_keys_change_the_view_world_floor_and_snapping() {
    let mut demo = demo();
    press(&mut demo, "v");
    assert_eq!(demo.heading(), Heading::still_at(Compass::E));
    let id = demo.surfaces_id();
    press(&mut demo, "t");
    assert_eq!(demo.layout().name, "dirt");
    assert_ne!(demo.surfaces_id(), id);
    // The floor stays the same by number, and the worlds go round.
    for name in ["floor", "block", "building", "village"] {
        press(&mut demo, "b");
        assert_eq!((demo.world().name.as_str(), demo.layout().name.as_str()), (name, "dirt"));
    }
    press(&mut demo, "g");
    assert!(!demo.is_snapped());
    assert_eq!(Key::from_name("s"), None);
}

#[test]
fn the_hero_stays_where_it_was_after_visiting_other_worlds() {
    let mut demo = demo();
    press(&mut demo, "ArrowDown");
    demo.advance(0.1);
    demo.release_all();
    demo.advance(0.1);
    let before = hero(&demo);
    for _ in 0..4 {
        press(&mut demo, "b");
    }
    assert_eq!(hero(&demo), before);
}

#[test]
fn without_a_player_the_arrows_move_the_camera() {
    let mut demo = demo();
    press(&mut demo, "b");
    assert_eq!(demo.target(), [4.0, 4.0]);
    press(&mut demo, "ArrowRight");
    demo.press(Key::Up, true, true);
    assert_eq!(demo.target(), [4.01, 3.9975]);
    // The target waits during a turn.
    press(&mut demo, "e");
    press(&mut demo, "ArrowRight");
    assert_eq!(demo.target(), [4.01, 3.9975]);
    // A world opens in its middle again.
    press(&mut demo, "b");
    assert_ne!(demo.target(), [4.01, 3.9975]);
}
