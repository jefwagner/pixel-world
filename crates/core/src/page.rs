//! What the window around the picture needs: the picture's size, and what to tell a
//! visitor when it can't be shown.

use crate::projection::{SCREEN_HEIGHT, SCREEN_WIDTH};

/// The picture's size on screen.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Fit {
    pub scale: u32,
    /// In real screen pixels.
    pub width: u32,
    pub height: u32,
    /// In CSS pixels.
    pub css_width: f64,
    pub css_height: f64,
}

/// The largest whole-number scale at which the picture fits, and at least 1. The room is
/// in CSS pixels.
///
/// The scale counts real screen pixels, so that every art pixel is an equal square on
/// high-density screens and with zoom too.
pub fn fit_picture(width: f64, height: f64, pixel_ratio: f64) -> Fit {
    let across = width * pixel_ratio / f64::from(SCREEN_WIDTH);
    let down = height * pixel_ratio / f64::from(SCREEN_HEIGHT);
    let scale = across.min(down).floor().max(1.0) as u32;
    let (width, height) = (SCREEN_WIDTH * scale, SCREEN_HEIGHT * scale);
    Fit {
        scale,
        width,
        height,
        css_width: f64::from(width) / pixel_ratio,
        css_height: f64::from(height) / pixel_ratio,
    }
}

/// Why the demo can't start.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Failure {
    /// There is no usable WebGPU.
    NoWebGpu(String),
    /// Anything else, such as a file that didn't load.
    Other(String),
}

impl Failure {
    /// What to tell a visitor, in plain words.
    pub fn message(&self) -> &'static str {
        match self {
            Failure::NoWebGpu(_) => {
                "This demo needs WebGPU, which this browser doesn't offer. \
                 Try a current version of Chrome, Edge or Safari on a computer."
            }
            Failure::Other(_) => "The demo couldn't load. Try reloading the page.",
        }
    }

    /// The details, which belong in the console.
    pub fn details(&self) -> &str {
        let (Failure::NoWebGpu(details) | Failure::Other(details)) = self;
        details
    }
}

impl From<String> for Failure {
    fn from(details: String) -> Failure {
        Failure::Other(details)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_largest_whole_scale_that_fits() {
        let fit = fit_picture(800.0, 600.0, 1.0);
        assert_eq!((fit.scale, fit.width, fit.height), (5, 800, 600));
        assert_eq!(fit_picture(799.0, 600.0, 1.0).scale, 4);
        let dense = fit_picture(400.0, 300.0, 2.0);
        assert_eq!((dense.scale, dense.css_width, dense.css_height), (5, 400.0, 300.0));
    }

    #[test]
    fn a_tiny_window_still_gets_a_picture() {
        assert_eq!(fit_picture(50.0, 0.0, 1.0).scale, 1);
        assert_eq!(fit_picture(50.0, -20.0, 1.0).scale, 1);
    }

    #[test]
    fn a_visitor_is_told_about_webgpu_only_when_it_is_missing() {
        assert!(Failure::NoWebGpu(String::new()).message().contains("WebGPU"));
        assert!(!Failure::from(String::from("no file")).message().contains("no file"));
    }
}
