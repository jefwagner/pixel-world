//! Walking: which way the keys point on the ground, and moving an object without walking
//! through things.
//!
//! An object is a circle on the ground. Walls are squares, and other objects are circles
//! too. A slope counts as a whole block. Heights only decide what is in the way: nothing
//! moves up or down.

use std::collections::HashSet;

use crate::compass::Compass;
use crate::manifest::{Manifest, Pictures};
use crate::projection::{PIX_WU, round_half_up};
use crate::walls::WALL_HEIGHT;
use crate::world::{World, WorldObject};

/// Tiles per second along the ground, the same in every direction.
pub const WALK_SPEED: f64 = 3.0;

// The longest move between two collision checks, in tiles. It must stay well under the
// size of anything solid, or an object could jump through it.
const MAX_STEP: f64 = 0.1;

// Overlaps smaller than this count as touching, in tiles.
const TOUCHING: f64 = 1e-7;

// How many times one step may be pushed out of something.
const MAX_PUSHES: usize = 8;

/// The arrow keys that are down.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct HeldKeys {
    pub up: bool,
    pub down: bool,
    pub left: bool,
    pub right: bool,
}

/// The direction the held keys point to on the ground. None if they cancel out or none is
/// held. Up is always up the screen.
pub fn walk_heading(held: HeldKeys, view: Compass) -> Option<Compass> {
    let ahead = i32::from(held.up) - i32::from(held.down);
    let across = i32::from(held.right) - i32::from(held.left);
    if ahead == 0 && across == 0 {
        return None;
    }
    let angle = f64::from(across).atan2(f64::from(ahead)) * 180.0 / std::f64::consts::PI;
    Compass::from_degrees(view.degrees() + round_half_up(angle) as i32)
}

/// Another object, as something to walk around.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Circle {
    pub x: f64,
    pub z: f64,
    pub radius: f64,
}

/// Everything that can stop one object, in tiles.
#[derive(Clone, Debug, PartialEq)]
pub struct Obstacles {
    /// The moving object's own.
    pub radius: f64,
    /// The size of the map, along x and z.
    pub width: f64,
    pub depth: f64,
    /// The tiles filled at its height, by lowest corner.
    pub blocks: Vec<[i32; 2]>,
    pub circles: Vec<Circle>,
}

/// Find what can stop an object. Its height is that of its picture, so it passes under
/// anything that starts above its head.
pub fn find_obstacles(world: &World, manifest: &Manifest, mover: usize) -> Obstacles {
    let sprite = |object: &WorldObject| &manifest.sprites[object.sprite].1;
    let radius_of = |object: &WorldObject| f64::from(sprite(object).radius) / PIX_WU;
    let top_of = |object: &WorldObject| {
        let (Pictures::Any(cell) | Pictures::Facing { standing: [cell, ..], .. }) =
            &sprite(object).pictures;
        object.y + f64::from(cell.height)
    };
    let moving = &world.objects[mover];
    let is_level = |bottom: f64, top: f64| bottom < top_of(moving) && top > moving.y;

    let columns = world
        .blocks
        .iter()
        .map(|block| (block.x, block.z, block.level))
        .chain(world.slopes.iter().map(|slope| (slope.x, slope.z, slope.level)));
    let mut seen = HashSet::new();
    let blocks = columns
        .filter(|(_, _, level)| {
            is_level(f64::from(level * WALL_HEIGHT), f64::from((level + 1) * WALL_HEIGHT))
        })
        .map(|(x, z, _)| [x, z])
        .filter(|column| seen.insert(*column)) // once, however tall the wall
        .collect();
    let circles = world
        .objects
        .iter()
        .enumerate()
        .filter(|(i, object)| {
            *i != mover && radius_of(object) > 0.0 && is_level(object.y, top_of(object))
        })
        .map(|(_, object)| Circle { x: object.x, z: object.z, radius: radius_of(object) })
        .collect();
    Obstacles {
        radius: radius_of(moving),
        width: f64::from(world.width),
        depth: f64::from(world.depth),
        blocks,
        circles,
    }
}

/// Walk for some seconds, sliding along whatever is in the way. Without a heading the
/// object stands still.
pub fn walk(
    object: &WorldObject,
    heading: Option<Compass>,
    seconds: f64,
    obstacles: &Obstacles,
) -> WorldObject {
    let Some(heading) = heading else {
        return WorldObject { walked: None, ..object.clone() };
    };
    let distance = WALK_SPEED * seconds;
    let steps = (distance / MAX_STEP).ceil();
    let radians = f64::from(heading.degrees()) * std::f64::consts::PI / 180.0;
    let step_x = radians.cos() * distance / steps;
    let step_z = radians.sin() * distance / steps;

    let mut at = [object.x, object.z];
    for _ in 0..steps as u32 {
        // Where there is no room at all, stay put.
        at = push_clear([at[0] + step_x, at[1] + step_z], obstacles).unwrap_or(at);
    }
    WorldObject {
        x: at[0],
        z: at[1],
        facing: Some(heading),
        walked: Some(object.walked.unwrap_or(0.0) + seconds),
        ..object.clone()
    }
}

// Push a circle out of everything it overlaps, the deepest overlap first. Each push is
// straight out, which leaves the movement along a wall alone. None if it can't be cleared.
fn push_clear([mut x, mut z]: [f64; 2], obstacles: &Obstacles) -> Option<[f64; 2]> {
    let Obstacles { radius, width, depth, .. } = *obstacles;
    for _ in 0..=MAX_PUSHES {
        // Not clamp(), which panics on a map narrower than the object.
        x = x.min(width - radius).max(radius);
        z = z.min(depth - radius).max(radius);
        let Some(overlap) = deepest_overlap(x, z, obstacles) else { return Some([x, z]) };
        x += overlap.out_x * overlap.by;
        z += overlap.out_z * overlap.by;
    }
    None
}

// A direction and a distance that clear an overlap.
#[derive(Clone, Copy)]
struct Overlap {
    out_x: f64,
    out_z: f64,
    by: f64,
}

fn deepest_overlap(x: f64, z: f64, obstacles: &Obstacles) -> Option<Overlap> {
    let radius = obstacles.radius;
    let mut deepest: Option<Overlap> = None;
    let mut consider = |out_x: f64, out_z: f64, by: f64| {
        if by > TOUCHING && by > deepest.map_or(0.0, |deepest| deepest.by) {
            deepest = Some(Overlap { out_x, out_z, by });
        }
    };

    for block in &obstacles.blocks {
        let [block_x, block_z] = block.map(f64::from);
        // From the nearest point of the block to the middle of the circle.
        let dx = x - x.clamp(block_x, block_x + 1.0);
        let dz = z - z.clamp(block_z, block_z + 1.0);
        let distance = dx.hypot(dz);
        if distance > 0.0 {
            consider(dx / distance, dz / distance, radius - distance);
            continue;
        }
        // The middle is inside the block: leave by the nearest side.
        let sides = [
            (-1.0, 0.0, x - block_x),
            (1.0, 0.0, block_x + 1.0 - x),
            (0.0, -1.0, z - block_z),
            (0.0, 1.0, block_z + 1.0 - z),
        ];
        let mut nearest = sides[0];
        for side in sides {
            if side.2 < nearest.2 {
                nearest = side;
            }
        }
        consider(nearest.0, nearest.1, radius + nearest.2);
    }

    for circle in &obstacles.circles {
        let (dx, dz) = (x - circle.x, z - circle.z);
        let distance = dx.hypot(dz);
        let by = radius + circle.radius - distance;
        if distance > 0.0 {
            consider(dx / distance, dz / distance, by);
        } else {
            consider(1.0, 0.0, by); // exactly on top of it: any way out will do
        }
    }
    deepest
}

#[cfg(test)]
mod tests {
    use super::*;

    const UP: HeldKeys = HeldKeys { up: true, down: false, left: false, right: false };

    #[test]
    fn keys_point_the_same_way_on_screen_in_every_view() {
        for view in Compass::ALL {
            assert_eq!(walk_heading(UP, view), Some(view));
            let across = walk_heading(HeldKeys { right: true, ..UP }, view);
            assert_eq!(across, Some(view.neighbour(1)));
        }
        assert_eq!(walk_heading(HeldKeys::default(), Compass::N), None);
        assert_eq!(walk_heading(HeldKeys { down: true, ..UP }, Compass::N), None);
    }

    fn open_ground() -> Obstacles {
        Obstacles { radius: 0.5, width: 10.0, depth: 10.0, blocks: vec![], circles: vec![] }
    }

    fn walker(x: f64, z: f64) -> WorldObject {
        WorldObject { sprite: 0, x, y: 0.0, z, facing: Some(Compass::N), walked: None }
    }

    #[test]
    fn walking_covers_the_same_ground_every_way_until_it_stops() {
        for heading in Compass::ALL {
            let after = walk(&walker(5.0, 5.0), Some(heading), 1.0, &open_ground());
            let distance = (after.x - 5.0).hypot(after.z - 5.0);
            assert!((distance - WALK_SPEED).abs() < 1e-9, "{heading:?}");
            assert_eq!(after.walked, Some(1.0));
            assert_eq!(walk(&after, None, 1.0, &open_ground()).walked, None);
        }
    }

    #[test]
    fn a_wall_stops_what_heads_for_it_and_lets_it_slide() {
        let obstacles = Obstacles { blocks: vec![[7, 5]], ..open_ground() };
        let straight = walk(&walker(5.0, 5.5), Some(Compass::N), 1.0, &obstacles);
        assert!((straight.x - 6.5).abs() < 1e-6 && straight.z == 5.5);
        let along = walk(&walker(6.0, 5.2), Some(Compass::NE), 0.2, &obstacles);
        assert!((along.x - 6.4).abs() < 0.11 && along.z > 5.5);
    }

    #[test]
    fn nothing_leaves_the_map() {
        let after = walk(&walker(9.0, 9.0), Some(Compass::NE), 3.0, &open_ground());
        assert_eq!([after.x, after.z], [9.5, 9.5]);
    }
}
