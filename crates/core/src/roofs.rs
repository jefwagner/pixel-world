//! Sloped roofs. A slope is the top of one tile that rises one wall level, 12 px,
//! from its low edge to its ridge: 45 degrees. At this pitch every slope covers the
//! same pixels in a view, so each texel is one pixel.
//!
//! Its UVs are (s, t) as seen from the low side: s runs left to right along the
//! ridge, and t runs down from it.

use crate::compass::Compass;
use crate::manifest::Manifest;
use crate::scene::Slope;
use crate::tiles::CellTransform;
use crate::walls::{Face, dot, level_height, pack_cells, towards_viewer};

/// Which picture of a slope a view shows, named after the way it rises on screen.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum RoofCell {
    Up,
    Left,
    Right,
    UpLeft,
    UpRight,
}

/// Which cell shows a slope in a view. None if it faces away.
pub fn roof_cell(uphill: Face, view: Compass) -> Option<RoofCell> {
    let [x, z] = uphill.normal();
    let towards = towards_viewer(view);
    let up = -dot([x, z], towards);
    let right = x * towards[1] - z * towards[0];
    match (up, right) {
        (1, 0) => Some(RoofCell::Up),
        (1, 1) => Some(RoofCell::UpRight),
        (0, 1) => Some(RoofCell::Right),
        (0, -1) => Some(RoofCell::Left),
        (1, -1) => Some(RoofCell::UpLeft),
        _ => None,
    }
}

/// How a slope's UVs map to its cell, wherever the slope is.
pub fn roof_transform(cell: RoofCell) -> CellTransform {
    let ([m00, m01, m10, m11, offset_x, offset_y], width, height) = match cell {
        RoofCell::Up => ([14.0, 0.0, 0.0, 19.0, 0.0, 0.0], 14.0, 19.0),
        RoofCell::Left => ([0.0, 14.0, -7.0, 12.0, 0.0, 7.0], 14.0, 19.0),
        RoofCell::Right => ([0.0, -14.0, 7.0, 12.0, 14.0, 0.0], 14.0, 19.0),
        RoofCell::UpLeft => ([10.0, 10.0, -5.0, 17.0, 0.0, 4.5], 20.0, 21.0),
        RoofCell::UpRight => ([10.0, -10.0, 5.0, 17.0, 10.0, -0.5], 20.0, 21.0),
    };
    CellTransform { m00, m01, m10, m11, offset_x, offset_y, width, height }
}

/// Vertex data for each slope, laid out as for walls: the left end of the ridge, the
/// direction along it, and the cell index. The slope leans out from the ridge to the
/// side that a wall there would face.
pub fn roof_instances(slopes: &[Slope]) -> Vec<f32> {
    let instance = |slope: &Slope| {
        let low_side = slope.uphill.opposite();
        let ([left, near], [right_x, right_z]) = (low_side.origin(), low_side.right());
        let [uphill_x, uphill_z] = slope.uphill.normal();
        [
            (slope.x + left + uphill_x) as f32,
            (f64::from(slope.level + 1) * level_height()) as f32,
            (slope.z + near + uphill_z) as f32,
            right_x as f32,
            right_z as f32,
            (slope.roof * Face::ALL.len() + slope.uphill as usize) as f32,
        ]
    };
    slopes.iter().flat_map(instance).collect()
}

/// What the shader needs to sample every slope in one view, as for
/// [`crate::walls::wall_cells`], by roof number * 4 + the uphill direction.
pub fn roof_cells(manifest: &Manifest, view: Compass, other: Compass) -> Vec<f32> {
    pack_cells(manifest, &manifest.roofs, |uphill, cells| {
        let cell = roof_cell(uphill, view).or_else(|| roof_cell(uphill, other))?;
        Some((roof_transform(cell), cells[cell as usize]))
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_slope_shows_in_five_views() {
        for uphill in Face::ALL {
            let seen = Compass::ALL.into_iter().filter(|view| roof_cell(uphill, *view).is_some());
            assert_eq!(seen.count(), 5, "{uphill:?}");
        }
        assert_eq!(roof_cell(Face::PlusX, Compass::N), Some(RoofCell::Up));
        assert_eq!(roof_cell(Face::PlusX, Compass::S), None);
    }

    #[test]
    fn every_slope_seen_during_a_turn_is_seen_from_one_of_its_ends() {
        for view in Compass::ALL {
            for uphill in Face::ALL {
                let next = roof_cell(uphill, view.neighbour(1));
                let hidden = roof_cell(uphill, view).or(next).is_none();
                // The ends are hidden together only when the slope faces well away.
                let faces_away = dot(uphill.normal(), towards_viewer(view)) > 0
                    || dot(uphill.normal(), towards_viewer(view.neighbour(1))) > 0;
                assert!(!hidden || faces_away, "{view:?} {uphill:?}");
            }
        }
    }
}
