//! Vertical walls: the sides of unit blocks. Their UVs are (s, t) as seen from
//! outside: s runs left to right and t runs down, so nothing is mirrored and,
//! unlike floors, they need no turning for each view.

use crate::compass::Compass;
use crate::manifest::Manifest;
use crate::projection::PIX_WU;
use crate::scene::Wall;
use crate::tiles::CellTransform;

/// Height of one wall level in pixels. A building's storey is two levels.
pub const WALL_HEIGHT: i32 = 12;

/// The same height in world units. The diagonal views are stretched so that heights
/// come out the same as in cardinal views, where the elevation is 30 degrees.
pub fn level_height() -> f64 {
    f64::from(WALL_HEIGHT) / (PIX_WU * (30.0 * std::f64::consts::PI / 180.0).cos())
}

/// The way one side of a block faces, or the way a slope rises.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum Face {
    PlusX,
    MinusX,
    PlusZ,
    MinusZ,
}

impl Face {
    /// In the order of the cells that the shader reads.
    pub const ALL: [Face; 4] = [Face::PlusX, Face::MinusX, Face::PlusZ, Face::MinusZ];

    pub fn name(self) -> &'static str {
        ["+x", "-x", "+z", "-z"][self as usize]
    }

    /// The direction it faces, as [x, z].
    pub fn normal(self) -> [i32; 2] {
        [[1, 0], [-1, 0], [0, 1], [0, -1]][self as usize]
    }

    /// Its top-left corner as seen from outside, from the block's lowest corner.
    pub fn origin(self) -> [i32; 2] {
        [[1, 1], [0, 0], [0, 1], [1, 0]][self as usize]
    }

    /// Left to right along the wall, as seen from outside.
    pub fn right(self) -> [i32; 2] {
        [[0, -1], [0, 1], [1, 0], [-1, 0]][self as usize]
    }

    pub fn opposite(self) -> Face {
        [Face::MinusX, Face::PlusX, Face::MinusZ, Face::PlusZ][self as usize]
    }
}

/// Which picture of a wall a view shows. In diagonal views, `Left` and `Right` are
/// the walls on either side of a block's near corner.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum WallCell {
    Front,
    Left,
    Right,
}

/// Floats per instance: corner x, y, z, right x, z, cell index.
pub const WALL_INSTANCE_FLOATS: usize = 6;

/// Floats per cell: the transform, size and atlas rectangle.
pub const CELL_FLOATS: usize = 12;

// Half the short diagonal of a floor diamond: how far a wall's edge rises or falls
// across its 10 pixels in a diagonal view.
const SLANT: f64 = 5.0;

/// The horizontal direction from the scene towards the viewer, as [x, z]. Each part
/// is -1, 0 or 1.
pub fn towards_viewer(view: Compass) -> [i32; 2] {
    match view {
        Compass::N => [-1, 0],
        Compass::NE => [-1, -1],
        Compass::E => [0, -1],
        Compass::SE => [1, -1],
        Compass::S => [1, 0],
        Compass::SW => [1, 1],
        Compass::W => [0, 1],
        Compass::NW => [-1, 1],
    }
}

pub(crate) fn dot(a: [i32; 2], b: [i32; 2]) -> i32 {
    a[0] * b[0] + a[1] * b[1]
}

/// Which cell a wall uses in a view. None if it faces away or is edge-on.
pub fn wall_cell(face: Face, view: Compass) -> Option<WallCell> {
    let towards = towards_viewer(view);
    if dot(face.normal(), towards) <= 0 {
        None
    } else if !view.is_diagonal() {
        Some(WallCell::Front)
    } else if dot(face.right(), towards) > 0 {
        // The nearer end is lower on screen, so a left wall runs towards the viewer.
        Some(WallCell::Left)
    } else {
        Some(WallCell::Right)
    }
}

/// How a wall's UVs map to its cell.
///
/// Diagonal cells are parallelograms: x depends only on s, and each column is moved
/// down along the slant. The half pixel puts texel centres where the diagonal snap
/// puts pixel centres, as for floor diamonds.
pub fn wall_transform(cell: WallCell) -> CellTransform {
    let height = f64::from(WALL_HEIGHT);
    let slanted = |slant, offset_y| CellTransform {
        m00: 10.0,
        m01: 0.0,
        m10: slant,
        m11: height,
        offset_x: 0.0,
        offset_y,
        width: 10.0,
        height: height + SLANT - 1.0,
    };
    match cell {
        WallCell::Front => CellTransform {
            m00: PIX_WU,
            m01: 0.0,
            m10: 0.0,
            m11: height,
            offset_x: 0.0,
            offset_y: 0.0,
            width: PIX_WU,
            height,
        },
        WallCell::Left => slanted(SLANT, -0.5),
        WallCell::Right => slanted(-SLANT, SLANT - 0.5),
    }
}

/// Vertex data for each wall. It doesn't depend on the view: the ones that face away
/// are left to culling.
pub fn wall_instances<'a>(walls: impl IntoIterator<Item = &'a Wall>) -> Vec<f32> {
    let instance = |wall: &Wall| {
        let ([left, near], [right_x, right_z]) = (wall.face.origin(), wall.face.right());
        [
            (wall.x + left) as f32,
            (f64::from(wall.level + 1) * level_height()) as f32,
            (wall.z + near) as f32,
            right_x as f32,
            right_z as f32,
            (wall.wall * Face::ALL.len() + wall.face as usize) as f32,
        ]
    };
    walls.into_iter().flat_map(instance).collect()
}

/// What the shader needs to sample every wall in one view, by wall number * 4 + face.
/// During a turn, `other` is the second view, for walls that can't be seen from the
/// first. Entries that neither sees are zero.
pub fn wall_cells(manifest: &Manifest, view: Compass, other: Compass) -> Vec<f32> {
    pack_cells(manifest, &manifest.walls, |face, cells| {
        let cell = wall_cell(face, view).or_else(|| wall_cell(face, other))?;
        Some((wall_transform(cell), cells[cell as usize]))
    })
}

/// [m00, m01, m10, m11, x, y, width, height, u0, v0, u1, v1] for every named thing
/// and direction, or zeros where `choose` finds nothing. Roofs use it too.
pub(crate) fn pack_cells<T>(
    manifest: &Manifest,
    named: &[(String, T)],
    choose: impl Fn(Face, &T) -> Option<(CellTransform, crate::manifest::Cell)>,
) -> Vec<f32> {
    let mut out = Vec::with_capacity(named.len() * Face::ALL.len() * CELL_FLOATS);
    for (_, cells) in named {
        for face in Face::ALL {
            let Some((t, cell)) = choose(face, cells) else {
                out.extend([0.0; CELL_FLOATS]);
                continue;
            };
            let transform = [t.m00, t.m01, t.m10, t.m11, t.offset_x, t.offset_y, t.width, t.height];
            out.extend(transform.map(|value| value as f32));
            out.extend(manifest.rect(&cell));
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_cardinal_view_sees_one_side_and_a_diagonal_one_two() {
        for view in Compass::ALL {
            let seen: Vec<_> =
                Face::ALL.into_iter().filter_map(|face| wall_cell(face, view)).collect();
            if view.is_diagonal() {
                assert_eq!(seen.len(), 2, "{view:?}");
                assert!(seen.contains(&WallCell::Left) && seen.contains(&WallCell::Right));
            } else {
                assert_eq!(seen, [WallCell::Front], "{view:?}");
            }
        }
        assert_eq!(wall_cell(Face::MinusX, Compass::N), Some(WallCell::Front));
    }

    #[test]
    fn right_is_a_quarter_turn_from_the_normal() {
        for face in Face::ALL {
            let [x, z] = face.normal();
            assert_eq!(face.right(), [z, -x], "{face:?}");
            assert_eq!(face.opposite().normal(), [-x, -z]);
        }
    }

    #[test]
    fn towards_the_viewer_is_against_the_azimuth() {
        for view in Compass::ALL {
            let radians = f64::from(view.degrees()).to_radians();
            let expected = [-radians.cos().round() as i32, -radians.sin().round() as i32];
            assert_eq!(towards_viewer(view), expected, "{view:?}");
        }
    }
}
