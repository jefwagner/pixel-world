//! PixelWorld's logic: everything that needs neither a GPU nor a browser.
//!
//! This is a port of the pure modules in `www/`, one Rust module for each. The
//! JavaScript is the answer key, so the numbers keep its precision: a
//! `Float32Array` is `f32`, rounded at the same point, and an ordinary number is
//! `f64`. Don't reassociate the arithmetic. `tests/parity.rs` compares the two.
//!
//! [`demo::Demo`] holds the whole state of the demo. A window only has to pass it
//! keys and time, and draw what it says.

pub mod bundle;
pub mod compass;
pub mod demo;
pub mod floor;
mod json;
pub mod manifest;
pub mod page;
pub mod pixels;
pub mod projection;
pub mod references;
pub mod roofs;
pub mod scene;
pub mod sprites;
pub mod tiles;
pub mod turning;
pub mod walking;
pub mod walls;
pub mod world;
