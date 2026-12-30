//! Projection constants, the eight views, and the matrices made from them.

use std::sync::LazyLock;

use crate::compass::Compass;

/// The visible window in pixels: what the present pass samples.
pub const SCREEN_WIDTH: u32 = 160;
pub const SCREEN_HEIGHT: u32 = 120;

/// The internal scene buffer. It is larger than the window both ways, so the
/// window can slide without drawing the scene again.
pub const BUFFER_WIDTH: u32 = 180;
pub const BUFFER_HEIGHT: u32 = 150;

/// Pixels per world unit. One tile is one unit.
pub const PIX_WU: f64 = 14.0;

// The size of the buffer in world units, and the depth range, which is simply
// large.
const VW: f64 = BUFFER_WIDTH as f64 / PIX_WU;
const VH: f64 = BUFFER_HEIGHT as f64 / PIX_WU;
const VDN: f64 = -100.0;
const VDF: f64 = 100.0;

/// Where the visible window starts in the buffer when it is centred.
pub const CROP_ORIGIN_X: f64 = (BUFFER_WIDTH - SCREEN_WIDTH) as f64 / 2.0;
pub const CROP_ORIGIN_Y: f64 = (BUFFER_HEIGHT - SCREEN_HEIGHT) as f64 / 2.0;

/// A 4 x 4 matrix by columns: element (row, column) is at column * 4 + row.
pub type Matrix = [f32; 16];

/// One of the eight views, or any camera angle between them.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct View {
    /// Which still view it is.
    pub compass: Compass,
    /// Degrees.
    pub azimuth: f64,
    /// Degrees above the horizon.
    pub elevation: f64,
    /// How much the picture is stretched, so that diagonal views fall on whole
    /// pixels.
    pub stretch_width: f64,
    pub stretch_height: f64,
}

/// The views, by [`Compass::index`]. In cardinal views a tile is 14 x 7 pixels. The
/// diagonal ones are stretched so that it is a diamond of exactly 20 x 10, with
/// half-diagonals 10 and 5.
static VIEWS: LazyLock<[View; 8]> = LazyLock::new(|| {
    let sqrt2 = std::f64::consts::SQRT_2;
    let cos30 = (30.0 * std::f64::consts::PI / 180.0).cos();
    let stretch_x = (sqrt2 * 10.0) / 14.0;
    let stretch_y = (cos30.powi(2) + (2.0 * 25.0) / 196.0).sqrt();
    let elevation = ((sqrt2 * 5.0) / (stretch_y * 14.0)).asin() * 180.0 / std::f64::consts::PI;
    Compass::ALL.map(|compass| {
        let azimuth = f64::from(compass.degrees());
        if compass.is_diagonal() {
            View {
                compass,
                azimuth,
                elevation,
                stretch_width: stretch_x,
                stretch_height: stretch_y,
            }
        } else {
            View { compass, azimuth, elevation: 30.0, stretch_width: 1.0, stretch_height: 1.0 }
        }
    })
});

/// The view that looks towards a compass direction.
pub fn view(compass: Compass) -> View {
    VIEWS[compass.index()]
}

/// JavaScript's `Math.round`: halves go up, not away from zero.
pub fn round_half_up(value: f64) -> f64 {
    let floor = value.floor();
    if value - floor >= 0.5 { floor + 1.0 } else { floor }
}

/// Everything needed to build the camera matrix.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct CameraView {
    /// The world point in the middle of the buffer.
    pub center: [f32; 3],
    pub azimuth: f64,
    pub elevation: f64,
    pub stretch_width: f64,
    pub stretch_height: f64,
}

impl CameraView {
    pub fn new(view: View, center: [f32; 3]) -> CameraView {
        CameraView {
            center,
            azimuth: view.azimuth,
            elevation: view.elevation,
            stretch_width: view.stretch_width,
            stretch_height: view.stretch_height,
        }
    }
}

// Column-major product. The sum is f64, and is rounded once when it is stored.
fn multiply(left: &Matrix, right: &Matrix) -> Matrix {
    let mut out = [0.0; 16];
    for column in 0..4 {
        for row in 0..4 {
            let mut sum = 0.0;
            for k in 0..4 {
                sum += f64::from(left[k * 4 + row]) * f64::from(right[column * 4 + k]);
            }
            out[column * 4 + row] = sum as f32;
        }
    }
    out
}

fn cross(a: [f32; 3], b: [f32; 3]) -> [f32; 3] {
    let [a, b] = [a.map(f64::from), b.map(f64::from)];
    [
        (a[1] * b[2] - a[2] * b[1]) as f32,
        (a[2] * b[0] - a[0] * b[2]) as f32,
        (a[0] * b[1] - a[1] * b[0]) as f32,
    ]
}

// Moves the centre to the origin.
#[rustfmt::skip]
fn translation(center: [f32; 3]) -> Matrix {
    [
        1.0, 0.0, 0.0, 0.0,
        0.0, 1.0, 0.0, 0.0,
        0.0, 0.0, 1.0, 0.0,
        -center[0], -center[1], -center[2], 1.0,
    ]
}

// Maps the buffer's extent onto clip space, and the depth range onto 0 to 1.
#[rustfmt::skip]
fn ortho_scale(stretch_width: f64, stretch_height: f64) -> Matrix {
    [
        (2.0 * stretch_width / VW) as f32, 0.0, 0.0, 0.0,
        0.0, (2.0 * stretch_height / VH) as f32, 0.0, 0.0,
        0.0, 0.0, (1.0 / (VDF - VDN)) as f32, 0.0,
        0.0, 0.0, (-VDN / (VDF - VDN)) as f32, 1.0,
    ]
}

/// The rotation into camera axes. Its rows are right, up and towards the camera.
/// Azimuth turns around the y axis, and elevation tilts down towards the ground.
#[rustfmt::skip]
pub fn view_rotation(azimuth: f64, elevation: f64) -> Matrix {
    let azimuth = azimuth * std::f64::consts::PI / 180.0;
    let elevation = elevation * std::f64::consts::PI / 180.0;
    let dir = [
        (elevation.cos() * azimuth.cos()) as f32,
        (-elevation.sin()) as f32,
        (azimuth.sin() * elevation.cos()) as f32,
    ];
    let right = [(-azimuth.sin()) as f32, 0.0, azimuth.cos() as f32];
    let up = cross(right, dir);
    [
        right[0], up[0], -dir[0], 0.0,
        right[1], up[1], -dir[1], 0.0,
        right[2], up[2], -dir[2], 0.0,
        0.0, 0.0, 0.0, 1.0,
    ]
}

/// The full camera matrix: scale * rotation * translation.
///
/// Texel-exactness depends on the order of the products, and on setting tiny
/// residues to zero here, where it is deterministic, and not on the GPU.
pub fn camera_matrix(camera: &CameraView) -> Matrix {
    let scale = ortho_scale(camera.stretch_width, camera.stretch_height);
    let rotation = view_rotation(camera.azimuth, camera.elevation);
    multiply(&multiply(&scale, &rotation), &translation(camera.center))
        .map(|value| if f64::from(value).abs() < 1.0e-15 { 0.0 } else { value })
}

/// A camera, and which part of the buffer to show.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct PlacedCamera {
    pub camera: CameraView,
    /// How far the window is from the middle of the buffer, in pixels, y down.
    pub crop_offset: [f64; 2],
    /// The window for the present shader, in normalised buffer UVs: origin, then size.
    pub window: [f32; 4],
}

impl PlacedCamera {
    pub fn new(camera: CameraView, crop_offset: [f64; 2]) -> PlacedCamera {
        let (width, height) = (f64::from(BUFFER_WIDTH), f64::from(BUFFER_HEIGHT));
        let window = [
            ((CROP_ORIGIN_X + crop_offset[0]) / width) as f32,
            ((CROP_ORIGIN_Y + crop_offset[1]) / height) as f32,
            (f64::from(SCREEN_WIDTH) / width) as f32,
            (f64::from(SCREEN_HEIGHT) / height) as f32,
        ];
        PlacedCamera { camera, crop_offset, window }
    }

    /// Where the window starts in the buffer, to the nearest whole pixel.
    pub fn window_origin(&self) -> [i32; 2] {
        [CROP_ORIGIN_X + self.crop_offset[0], CROP_ORIGIN_Y + self.crop_offset[1]]
            .map(|value| round_half_up(value) as i32)
    }

    /// The same camera with the window moved to whole pixels, as [`Self::window_origin`]
    /// gives. A window between pixels is only sharp when it is enlarged.
    pub fn with_whole_window(&self) -> PlacedCamera {
        let [x, y] = self.window_origin().map(f64::from);
        PlacedCamera::new(self.camera, [x - CROP_ORIGIN_X, y - CROP_ORIGIN_Y])
    }
}

// Snap a target [x, z] onto the view's grid. Returns the camera centre and what is
// left over, in buffer pixels.
//
// Where the ground meets the middle of the buffer, in pixels, must be whole in x. In y
// it must be whole in cardinal views, and halfway in diagonal ones. That puts a
// diamond's middle row on pixel centres, which gives the 9 rows that tile cleanly.
fn snap(view: View, [target_x, target_z]: [f64; 2]) -> ([f32; 3], [f64; 2]) {
    // The ground's x and z to buffer pixels. The rotation's rows are right and up, and
    // the buffer's y points down.
    let rotation = view_rotation(view.azimuth, view.elevation);
    let scale_x = PIX_WU * view.stretch_width;
    let scale_y = PIX_WU * view.stretch_height;
    let m00 = scale_x * f64::from(rotation[0]);
    let m01 = scale_x * f64::from(rotation[8]);
    let m10 = -scale_y * f64::from(rotation[1]);
    let m11 = -scale_y * f64::from(rotation[9]);

    let raw_x = m00 * target_x + m01 * target_z;
    let raw_y = m10 * target_x + m11 * target_z;
    let snapped_x = round_half_up(raw_x);
    let snapped_y =
        if view.compass.is_diagonal() { raw_y.floor() + 0.5 } else { round_half_up(raw_y) };

    // Move the target by the inverse of the difference.
    let determinant = m00 * m11 - m01 * m10;
    let error_x = snapped_x - raw_x;
    let error_y = snapped_y - raw_y;
    let dx = (m11 * error_x - m01 * error_y) / determinant;
    let dz = (-m10 * error_x + m00 * error_y) / determinant;
    let center = [(target_x + dx) as f32, 0.0, (target_z + dz) as f32];
    (center, [raw_x - snapped_x, raw_y - snapped_y])
}

/// Place a view at a target [x, z] on the ground. The camera goes to the nearest point
/// on the view's grid, and the window makes up the difference.
///
/// Without snapping the camera sits exactly at the target. That is only for showing
/// what goes wrong.
pub fn place_camera(view: View, target: [f64; 2], is_snapped: bool) -> PlacedCamera {
    let (center, crop_offset) = if is_snapped {
        snap(view, target)
    } else {
        ([target[0] as f32, 0.0, target[1] as f32], [0.0, 0.0])
    };
    PlacedCamera::new(CameraView::new(view, center), crop_offset)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn halves_round_up_as_in_javascript() {
        for (value, expected) in [(2.5, 3.0), (-2.5, -2.0), (-0.5, 0.0), (1.4, 1.0), (-1.6, -2.0)] {
            assert_eq!(round_half_up(value), expected, "{value}");
        }
        assert_eq!(round_half_up(0.499_999_999_999_999_94), 0.0);
    }

    #[test]
    fn one_tile_is_a_whole_number_of_pixels_in_every_view() {
        for compass in Compass::ALL {
            let view = view(compass);
            let matrix = camera_matrix(&CameraView::new(view, [0.0; 3]));
            for axis in [0, 8] {
                let x = f64::from(matrix[axis]) * f64::from(BUFFER_WIDTH) / 2.0;
                let y = f64::from(matrix[axis + 1]) * f64::from(BUFFER_HEIGHT) / 2.0;
                assert!((x - x.round()).abs() < 1e-5, "{compass:?} {x}");
                assert!((y - y.round()).abs() < 1e-5, "{compass:?} {y}");
            }
        }
    }

    #[test]
    fn snapping_moves_the_camera_by_less_than_a_pixel() {
        for compass in Compass::ALL {
            let placed = place_camera(view(compass), [3.21, 4.56], true);
            assert!(placed.crop_offset.iter().all(|offset| offset.abs() <= 0.5), "{compass:?}");
            // The new centre is already on the grid, so it stays where it is, except that
            // f32 rounding can put it just below a half.
            let [x, _, z] = placed.camera.center.map(f64::from);
            let again = place_camera(view(compass), [x, z], true);
            assert!(again.crop_offset.iter().all(|offset| offset.abs() <= 0.5));
        }
    }
}
