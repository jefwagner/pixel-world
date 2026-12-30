//! PixelWorld's logic: everything that needs neither a GPU nor a browser.
//!
//! This is a port of the pure modules in `www/`, one Rust module for each. The
//! JavaScript is the answer key, so the numbers keep its precision: a
//! `Float32Array` is `f32`, rounded at the same point, and an ordinary number is
//! `f64`. Don't reassociate the arithmetic.

pub mod compass;
pub mod pixels;
pub mod projection;
pub mod tiles;
