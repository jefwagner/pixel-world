//! Floor cells: where a tile's picture is in its sheet, and how a tile's square UVs
//! map to it in each view.

use crate::compass::Compass;

/// An affine map from a surface's UVs to texels of its cell, and the cell's size.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct CellTransform {
    pub m00: f64,
    pub m01: f64,
    pub m10: f64,
    pub m11: f64,
    pub offset_x: f64,
    pub offset_y: f64,
    pub width: f64,
    pub height: f64,
}

// The camera's square UVs turn with the view, but the cells are drawn already
// turned. This undoes the turn before the square becomes a cell, so that the
// picture is never rotated while sampling. As m00, m01, m10, m11, x, y.
fn uv_orientation(view: Compass) -> [f64; 6] {
    match view {
        Compass::N => [-1.0, 0.0, 0.0, 1.0, 1.0, 0.0],
        Compass::NE => [0.0, 1.0, -1.0, 0.0, 0.0, 1.0],
        Compass::E => [0.0, 1.0, 1.0, 0.0, 0.0, 0.0],
        Compass::SE => [1.0, 0.0, 0.0, 1.0, 0.0, 0.0],
        Compass::S => [1.0, 0.0, 0.0, -1.0, 0.0, 1.0],
        Compass::SW => [0.0, -1.0, 1.0, 0.0, 1.0, 0.0],
        Compass::W => [0.0, -1.0, -1.0, 0.0, 1.0, 1.0],
        Compass::NW => [-1.0, 0.0, 0.0, -1.0, 1.0, 1.0],
    }
}

// Cardinal cells are 14 x 7. Diagonal ones are 20 x 9: the outline is 10 high, but
// centred on a row, so half a pixel is missing at either end.
fn base_transform(is_diagonal: bool) -> CellTransform {
    if is_diagonal {
        CellTransform {
            m00: 10.0,
            m01: 10.0,
            m10: 5.0,
            m11: -5.0,
            offset_x: 0.0,
            offset_y: 4.5,
            width: 20.0,
            height: 9.0,
        }
    } else {
        CellTransform {
            m00: 14.0,
            m01: 0.0,
            m10: 0.0,
            m11: 7.0,
            offset_x: 0.0,
            offset_y: 0.0,
            width: 14.0,
            height: 7.0,
        }
    }
}

/// How a floor tile's UVs map to its cell in a view.
pub fn floor_transform(view: Compass) -> CellTransform {
    let base = base_transform(view.is_diagonal());
    let [m00, m01, m10, m11, x, y] = uv_orientation(view);
    CellTransform {
        m00: base.m00 * m00 + base.m01 * m10,
        m01: base.m00 * m01 + base.m01 * m11,
        m10: base.m10 * m00 + base.m11 * m10,
        m11: base.m10 * m01 + base.m11 * m11,
        offset_x: base.m00 * x + base.m01 * y + base.offset_x,
        offset_y: base.m10 * x + base.m11 * y + base.offset_y,
        width: base.width,
        height: base.height,
    }
}

/// The scene pass's `SceneParams` uniform for a view: the same for every tile.
pub fn scene_params(view: Compass) -> [f32; 12] {
    let t = floor_transform(view);
    [
        t.m00 as f32,
        t.m01 as f32,
        t.m10 as f32,
        t.m11 as f32,
        t.offset_x as f32,
        t.offset_y as f32,
        t.width as f32,
        t.height as f32,
        if view.is_diagonal() { 1.0 } else { 0.0 },
        0.0,
        0.0,
        0.0,
    ]
}

/// A cell's place in its sheet as [u0, v0, u1, v1].
pub fn normalise_rect(cell: [u32; 4], sheet_width: u32, sheet_height: u32) -> [f32; 4] {
    let [x, y, width, height] = cell.map(f64::from);
    let (sheet_width, sheet_height) = (f64::from(sheet_width), f64::from(sheet_height));
    [
        (x / sheet_width) as f32,
        (y / sheet_height) as f32,
        ((x + width) / sheet_width) as f32,
        ((y + height) / sheet_height) as f32,
    ]
}
