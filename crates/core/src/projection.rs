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
