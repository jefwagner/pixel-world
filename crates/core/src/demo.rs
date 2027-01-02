//! The demo's whole state: which world, floor and view, where the hero is, and which keys
//! are down. It knows nothing about windows or GPUs. Give it keys and time, and
//! [`Demo::frame`] says what to draw.

use crate::bundle::Bundle;
use crate::compass::Compass;
use crate::floor::{Layout, floor_layouts};
use crate::manifest::Manifest;
use crate::projection::{PlacedCamera, place_camera, view};
use crate::scene::{Surfaces, scene_surfaces};
use crate::sprites::{aim_at_object, follow_camera, sprite_picture};
use crate::turning::{Heading, turn_camera};
use crate::walking::{HeldKeys, Obstacles, find_obstacles, walk, walk_heading};
use crate::world::{World, WorldObject};

/// The world shown first, by name.
pub const START_WORLD: &str = "village";

const START_VIEW: Compass = Compass::NE;

/// The most walking and turning that one frame can do, in seconds. After a long pause,
/// such as a hidden tab, not all of it happens at once.
pub const MAX_FRAME_SECONDS: f64 = 0.1;

// How far a key press moves the camera in worlds without a player, in tiles.
const NUDGE: f64 = 0.01;
const FINE_NUDGE: f64 = 0.0025;

/// The keys that do something.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Key {
    Up,
    Down,
    Left,
    Right,
    /// `Q` and `E` turn the view.
    TurnBack,
    TurnOn,
    /// `V` jumps to the next view.
    NextView,
    /// `T` shows the world on its next floor.
    NextFloor,
    /// `B` shows the next world.
    NextWorld,
    /// `G` turns snapping the camera to its grid off and on.
    Snap,
}

impl Key {
    /// From the name that browsers give a key, in upper or lower case.
    pub fn from_name(name: &str) -> Option<Key> {
        Some(match name {
            "ArrowUp" => Key::Up,
            "ArrowDown" => Key::Down,
            "ArrowLeft" => Key::Left,
            "ArrowRight" => Key::Right,
            "q" | "Q" => Key::TurnBack,
            "e" | "E" => Key::TurnOn,
            "v" | "V" => Key::NextView,
            "t" | "T" => Key::NextFloor,
            "b" | "B" => Key::NextWorld,
            "g" | "G" => Key::Snap,
            _ => return None,
        })
    }

    pub fn is_arrow(self) -> bool {
        matches!(self, Key::Up | Key::Down | Key::Left | Key::Right)
    }
}

/// One drawing of the scene, with one view's cells.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Draw {
    pub cells: Compass,
    /// The other view in a turn, for the walls that can't be seen from the first.
    pub other_cells: Compass,
    /// Which pixels to draw: those that switch before this share of the turn. 1 is all.
    pub switched: f64,
}

/// Everything about one frame that changes from frame to frame, except the objects.
#[derive(Clone, Debug, PartialEq)]
pub struct Frame {
    pub placed: PlacedCamera,
    /// The view whose sprite pictures are shown.
    pub pictures: Compass,
    pub is_turning: bool,
    /// The time in every sprite's idle, in seconds.
    pub clock: f64,
    /// Each goes on top of the one before. A still view has one, and a turn has two: the
    /// old view's cells, and then the new view's where pixels have switched.
    pub draws: Vec<Draw>,
}

/// See the module's description.
#[derive(Clone, Debug)]
pub struct Demo {
    manifest: Manifest,
    worlds: Vec<World>,
    world_index: usize,
    layouts: Vec<Layout>,
    layout_index: usize,
    surfaces: Surfaces,
    /// Where the camera looks in worlds without a player. It stays between grid points,
    /// and the camera is snapped for each frame.
    target: [f32; 2],
    held: HeldKeys,
    obstacles: Option<Obstacles>,
    is_snapped: bool,
    heading: Heading,
    clock: f64,
}

impl Demo {
    pub fn new(bundle: &Bundle) -> Demo {
        let start = bundle.worlds.iter().position(|world| world.name == START_WORLD);
        let mut demo = Demo {
            manifest: bundle.manifest.clone(),
            worlds: bundle.worlds.clone(),
            world_index: 0,
            layouts: Vec::new(),
            layout_index: 0,
            surfaces: Surfaces::default(),
            target: [0.0; 2],
            held: HeldKeys::default(),
            obstacles: None,
            is_snapped: true,
            heading: Heading::still_at(START_VIEW),
            clock: 0.0,
        };
        demo.show_world(start.unwrap_or(0));
        demo
    }

    pub fn manifest(&self) -> &Manifest {
        &self.manifest
    }

    pub fn world(&self) -> &World {
        &self.worlds[self.world_index]
    }

    pub fn layout(&self) -> &Layout {
        &self.layouts[self.layout_index]
    }

    pub fn heading(&self) -> Heading {
        self.heading
    }

    pub fn is_snapped(&self) -> bool {
        self.is_snapped
    }

    pub fn target(&self) -> [f32; 2] {
        self.target
    }

    pub fn surfaces(&self) -> &Surfaces {
        &self.surfaces
    }

    /// Changes whenever [`Demo::surfaces`] does, so that they are only uploaded then.
    pub fn surfaces_id(&self) -> (usize, usize) {
        (self.world_index, self.layout_index)
    }

    pub fn objects(&self) -> &[WorldObject] {
        &self.world().objects
    }

    fn player(&self) -> Option<&WorldObject> {
        self.world().player.map(|player| &self.objects()[player])
    }

    /// Show a world by its place in the bundle, with the camera in the middle. Its floor
    /// is the one chosen last, by number.
    pub fn show_world(&mut self, index: usize) {
        self.world_index = index;
        let world = &self.worlds[index];
        self.layouts = floor_layouts(world, &self.manifest);
        self.target = [world.width, world.depth].map(|size| (f64::from(size) / 2.0) as f32);
        self.obstacles = world.player.map(|player| find_obstacles(world, &self.manifest, player));
        self.show_layout(self.layout_index);
    }

    /// Show the world on another floor: 0 is its own, and the rest are one tile each.
    pub fn show_layout(&mut self, index: usize) {
        self.layout_index = index;
        let world = &self.worlds[self.world_index];
        self.surfaces = scene_surfaces(&world.blocks, &world.slopes, &self.layouts[index]);
    }

    /// Show a view at once, dropping any turn under way.
    pub fn jump_to_view(&mut self, view: Compass) {
        self.heading = Heading::still_at(view);
    }

    /// Show a moment in a turn: 1 is towards the next view, and -1 the previous.
    pub fn jump_into_turn(&mut self, from: Compass, step: i32, done: f64) {
        self.heading = Heading { done, ..Heading::still_at(from).press(step) };
    }

    /// Put other objects in the current world. They must be of the same sprites, with the
    /// player in the same place in the list.
    pub fn replace_objects(&mut self, objects: Vec<WorldObject>) {
        self.worlds[self.world_index].objects = objects;
        let world = &self.worlds[self.world_index];
        self.obstacles = world.player.map(|player| find_obstacles(world, &self.manifest, player));
    }

    fn hold(&mut self, key: Key, is_held: bool) {
        match key {
            Key::Up => self.held.up = is_held,
            Key::Down => self.held.down = is_held,
            Key::Left => self.held.left = is_held,
            Key::Right => self.held.right = is_held,
            _ => {}
        }
    }

    /// A key goes down, or repeats while it is held. `is_fine` is for the shift key.
    pub fn press(&mut self, key: Key, is_repeat: bool, is_fine: bool) {
        match key {
            // Holding the key down is one press.
            Key::TurnBack | Key::TurnOn if is_repeat => {}
            Key::TurnBack => self.heading = self.heading.press(-1),
            Key::TurnOn => self.heading = self.heading.press(1),
            Key::NextView => self.jump_to_view(self.heading.view.neighbour(1)),
            Key::NextFloor => self.show_layout((self.layout_index + 1) % self.layouts.len()),
            Key::NextWorld => self.show_world((self.world_index + 1) % self.worlds.len()),
            Key::Snap => self.is_snapped = !self.is_snapped,
            Key::Up | Key::Down | Key::Left | Key::Right => {
                self.hold(key, true);
                self.nudge_target(key, if is_fine { FINE_NUDGE } else { NUDGE });
            }
        }
    }

    pub fn release(&mut self, key: Key) {
        self.hold(key, false);
    }

    /// The window lost focus. A key released meanwhile says nothing.
    pub fn release_all(&mut self) {
        self.held = HeldKeys::default();
    }

    // Move the camera's target in worlds without a player. It waits during a turn.
    fn nudge_target(&mut self, key: Key, by: f64) {
        if self.world().player.is_some() || !self.heading.is_still() {
            return;
        }
        let (axis, by) = match key {
            Key::Left => (0, -by),
            Key::Right => (0, by),
            Key::Up => (1, -by),
            _ => (1, by),
        };
        self.target[axis] = (f64::from(self.target[axis]) + by) as f32;
    }

    /// Let time pass: sprites idle, and the view turns or the hero walks. The hero waits
    /// during a turn.
    pub fn advance(&mut self, seconds: f64) {
        let seconds = seconds.min(MAX_FRAME_SECONDS);
        self.clock += seconds;
        self.heading = self.heading.advance(seconds);
        if !self.heading.is_still() {
            return;
        }
        let world = &mut self.worlds[self.world_index];
        let (Some(player), Some(obstacles)) = (world.player, &self.obstacles) else { return };
        let heading = walk_heading(self.held, self.heading.view);
        // The new position is kept in the world, so it's still there after changing worlds
        // and back.
        let object = &mut world.objects[player];
        *object = walk(object, heading, seconds, obstacles);
    }

    fn place(&self, compass: Compass) -> PlacedCamera {
        match self.player() {
            Some(player) => follow_camera(view(compass), player, &self.manifest, self.is_snapped),
            None => place_camera(view(compass), self.target.map(f64::from), self.is_snapped),
        }
    }

    /// What to draw now.
    pub fn frame(&self) -> Frame {
        let clock = self.clock;
        let Heading { view: from, step, done, .. } = self.heading;
        if step == 0 {
            let draws = vec![Draw { cells: from, other_cells: from, switched: 1.0 }];
            return Frame {
                placed: self.place(from),
                pictures: from,
                is_turning: false,
                clock,
                draws,
            };
        }
        let to = from.neighbour(step);
        // Sprites change picture halfway.
        let pictures = if done < 0.5 { from } else { to };
        let turned = turn_camera(&self.place(from), &self.place(to), done);
        let placed = self.player().map_or(turned, |player| {
            let picture = sprite_picture(&self.manifest, player, pictures, clock);
            aim_at_object(turned.camera, player, &picture)
        });
        let draws = vec![
            Draw { cells: from, other_cells: to, switched: 1.0 },
            Draw { cells: to, other_cells: from, switched: done },
        ];
        Frame { placed, pictures, is_turning: true, clock, draws }
    }
}

#[cfg(test)]
mod tests {
    use std::path::Path;

    use super::*;

    #[test]
    fn the_clock_counts_time_even_during_a_turn() {
        let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../www");
        let mut demo = Demo::new(&Bundle::from_folder(&root).unwrap());
        assert_eq!(demo.frame().clock, 0.0);
        demo.advance(0.0625);
        demo.advance(0.03125);
        assert_eq!(demo.frame().clock, 0.09375);

        // A long pause counts as a short one.
        demo.advance(60.0);
        assert_eq!(demo.frame().clock, 0.09375 + MAX_FRAME_SECONDS);

        demo.press(Key::TurnOn, false, false);
        let before = demo.frame().clock;
        demo.advance(0.0625);
        let frame = demo.frame();
        assert!(frame.is_turning);
        assert_eq!(frame.clock, before + 0.0625);
    }
}
