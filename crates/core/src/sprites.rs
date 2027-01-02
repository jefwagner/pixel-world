//! Sprites: flat cut-outs that stand upright in the world and turn to face the camera
//! in x and z. Which picture to show, where it lands, and what the GPU needs.

use crate::compass::Compass;
use crate::manifest::{Cell, Manifest, Pictures, Sprite, WALK_FRAMES};
use crate::projection::{
    BUFFER_HEIGHT, BUFFER_WIDTH, CameraView, PlacedCamera, View, camera_matrix, place_camera,
    round_half_up,
};
use crate::walls::{WALL_HEIGHT, level_height};
use crate::world::WorldObject;

/// Floats per instance: x, height, z, cell index, steps forward.
pub const SPRITE_INSTANCE_FLOATS: usize = 5;

/// Floats per cell: the atlas rectangle, size and padding.
pub const SPRITE_CELL_FLOATS: usize = 8;

/// How long each walk frame shows, in seconds.
pub const WALK_FRAME_SECONDS: f64 = 0.125;

/// Cells for each sprite: standing, then every walk frame, each facing eight ways.
pub const CELLS_PER_SPRITE: usize = (1 + WALK_FRAMES) * Compass::ALL.len();

/// Every object comes forward by a few of these steps in depth, the first in the list
/// most. So of two at the same depth the first is in front, and a sprite exactly in the
/// plane of a wall is visible. A step is well above the rounding error of a 32-bit
/// depth, and 100 of them are less than half a pixel of height.
pub const SPRITE_ORDER_STEP: f64 = 1.0 / 2_097_152.0;

/// Taken off positions before rounding. The middle of a tile falls exactly between two
/// pixel rows, where noise could round it either way.
pub const SPRITE_NUDGE: f64 = 1.0 / 256.0;

/// Pixels of height as world units.
pub fn world_height(pixels: f64) -> f64 {
    pixels * level_height() / f64::from(WALL_HEIGHT)
}

/// How many steps forward an object comes, by its place in the list.
pub fn steps_forward(index: usize, count: usize) -> usize {
    count - index
}

// 0 when standing, or 1 more than the walk frame.
fn pose_of(walked: Option<f64>) -> usize {
    walked.map_or(0, |walked| 1 + (walked / WALK_FRAME_SECONDS).floor() as usize % WALK_FRAMES)
}

fn picture_for(sprite: &Sprite, facing: Compass, pose: usize, view: Compass, clock: f64) -> Cell {
    let (direction, standing) = match &sprite.pictures {
        Pictures::Any(cell) => (0, *cell),
        Pictures::Facing { standing, walk } => {
            let direction = facing.seen_from(view).index();
            match walk {
                Some(walk) if pose > 0 => return walk[direction][pose - 1],
                _ => (direction, standing[direction]),
            }
        }
    };
    let Some(idle) = &sprite.idle else { return standing };
    // The standing picture is the first frame.
    let frames = &idle.frames[direction];
    let frame = (clock * 1000.0 / f64::from(idle.frame_ms)).floor() as usize % (1 + frames.len());
    if frame == 0 { standing } else { frames[frame - 1] }
}

/// The picture that shows an object in a view. One that isn't walking plays its idle, if
/// it has one. All idles follow the same clock, in seconds; at 0 every sprite shows its
/// standing picture.
pub fn sprite_picture(
    manifest: &Manifest,
    object: &WorldObject,
    view: Compass,
    clock: f64,
) -> Cell {
    let sprite = &manifest.sprites[object.sprite].1;
    picture_for(sprite, object.facing.unwrap_or(Compass::N), pose_of(object.walked), view, clock)
}

/// Where an object's feet are in the scene buffer, in pixels, before rounding.
pub fn project_feet(camera: &CameraView, object: &WorldObject) -> [f64; 2] {
    let c = camera_matrix(camera).map(f64::from);
    let (x, height, z) = (object.x, world_height(object.y), object.z);
    let clip_x = c[0] * x + c[4] * height + c[8] * z + c[12];
    let clip_y = c[1] * x + c[5] * height + c[9] * z + c[13];
    [
        (clip_x + 1.0) / 2.0 * f64::from(BUFFER_WIDTH),
        (1.0 - clip_y) / 2.0 * f64::from(BUFFER_HEIGHT),
    ]
}

/// Where a sprite's picture starts in the scene buffer, in whole pixels. The feet are at
/// its bottom middle.
pub fn sprite_origin(camera: &CameraView, object: &WorldObject, picture: &Cell) -> [f64; 2] {
    let [feet_x, feet_y] = project_feet(camera, object);
    [
        round_half_up(feet_x - f64::from(picture.width) / 2.0 - SPRITE_NUDGE),
        round_half_up(feet_y - SPRITE_NUDGE) - f64::from(picture.height),
    ]
}

/// Place a view so that one object stays on the same screen pixel, with its feet in the
/// middle of the window, or straight above it if they are off the ground.
///
/// The camera aims at where the picture is drawn, which is on whole pixels. Aiming at the
/// exact position would shake the object by up to a pixel in every frame.
pub fn follow_camera(
    view: View,
    object: &WorldObject,
    manifest: &Manifest,
    is_snapped: bool,
) -> PlacedCamera {
    let placed = place_camera(view, [object.x, object.z], is_snapped);
    // Only the picture's size matters, and a sprite's pictures are all the same size.
    aim_at_object(placed.camera, object, &sprite_picture(manifest, object, view.compass, 0.0))
}

/// Aim any camera at one object, so that it stays on the same screen pixel.
pub fn aim_at_object(camera: CameraView, object: &WorldObject, picture: &Cell) -> PlacedCamera {
    let [left, top] = sprite_origin(&camera, object, picture);
    let offset = [
        left + f64::from(picture.width) / 2.0 - f64::from(BUFFER_WIDTH) / 2.0,
        top + f64::from(picture.height) + object.y - f64::from(BUFFER_HEIGHT) / 2.0,
    ];
    PlacedCamera::new(camera, offset)
}

/// Vertex data for each object. It doesn't depend on the view.
pub fn sprite_instances(objects: &[WorldObject]) -> Vec<f32> {
    let instance = |(i, object): (usize, &WorldObject)| {
        let facing = object.facing.unwrap_or(Compass::N).index();
        let pose = pose_of(object.walked);
        let cell = object.sprite * CELLS_PER_SPRITE + pose * Compass::ALL.len() + facing;
        [
            object.x as f32,
            world_height(object.y) as f32,
            object.z as f32,
            cell as f32,
            steps_forward(i, objects.len()) as f32,
        ]
    };
    objects.iter().enumerate().flat_map(instance).collect()
}

/// What the shader needs to draw every sprite in one view, by cell index:
/// [u0, v0, u1, v1, width, height, 0, 0]. There is a cell for every pose and facing. A
/// sprite without a walk shows its idle or standing picture. The clock is as for
/// [`sprite_picture`].
pub fn sprite_cells(manifest: &Manifest, view: Compass, clock: f64) -> Vec<f32> {
    let mut out =
        Vec::with_capacity(manifest.sprites.len() * CELLS_PER_SPRITE * SPRITE_CELL_FLOATS);
    for (_, sprite) in &manifest.sprites {
        for pose in 0..=WALK_FRAMES {
            for facing in Compass::ALL {
                let cell = picture_for(sprite, facing, pose, view, clock);
                out.extend(manifest.rect(&cell));
                out.extend([cell.width as f32, cell.height as f32, 0.0, 0.0]);
            }
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn poses_loop_from_the_left_foot() {
        let poses = [None, Some(0.0), Some(0.124), Some(0.125), Some(0.49), Some(0.5)];
        assert_eq!(poses.map(pose_of), [0, 1, 1, 2, 4, 1]);
    }

    #[test]
    fn the_first_object_comes_forward_most() {
        assert_eq!(steps_forward(0, 3), 3);
        assert_eq!(steps_forward(2, 3), 1);
    }
}
