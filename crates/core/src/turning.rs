//! The turn between two neighbouring views: which one is under way, and where the camera
//! is part of the way through.
//!
//! Between the views nothing lines up with the pixel grid. At both ends the camera is
//! exactly the still view's.

use crate::compass::Compass;
use crate::projection::{CameraView, PlacedCamera};

/// How long a single turn of 45 degrees takes.
pub const TURN_SECONDS: f64 = 0.3;

// How fast a turn speeds up and brakes, in turns per second squared. Speeding up for the
// first half and braking for the second takes TURN_SECONDS.
const ACCELERATION: f64 = 4.0 / (TURN_SECONDS * TURN_SECONDS);

// Motion is worked out in steps of at most this many seconds, so that it doesn't depend
// on the frame rate.
const TIME_STEP: f64 = 0.0005;

/// The camera part of the way through a turn, which goes the short way round. `done` is
/// the share of the turn completed.
///
/// The snapped centre and the window's offset differ between the views, so they change
/// gradually too, or the picture would jump at one end.
///
/// # Panics
///
/// If the views aren't neighbours.
pub fn turn_camera(from: &PlacedCamera, to: &PlacedCamera, done: f64) -> PlacedCamera {
    let (a, b) = (&from.camera, &to.camera);
    let turn = ((b.azimuth - a.azimuth + 540.0) % 360.0) - 180.0; // -180 to 180
    assert!(turn.abs() == 45.0, "views must be 45 degrees apart: {} and {}", a.azimuth, b.azimuth);
    if done <= 0.0 {
        return *from;
    }
    if done >= 1.0 {
        return *to;
    }
    let blend = |start: f64, end: f64| start + (end - start) * done;
    let center = [0, 1, 2].map(|i| blend(f64::from(a.center[i]), f64::from(b.center[i])) as f32);
    let camera = CameraView {
        center,
        azimuth: (a.azimuth + turn * done + 360.0) % 360.0,
        elevation: blend(a.elevation, b.elevation),
        stretch_width: blend(a.stretch_width, b.stretch_width),
        stretch_height: blend(a.stretch_height, b.stretch_height),
    };
    PlacedCamera::new(camera, [0, 1].map(|i| blend(from.crop_offset[i], to.crop_offset[i])))
}

/// Which way the camera looks: a still view, or a turn under way.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Heading {
    /// The view it's in, or that the turn started from.
    pub view: Compass,
    /// 1 or -1 while turning to a neighbour, 0 when still.
    pub step: i32,
    /// Share of the turn completed.
    pub done: f64,
    /// Turns per second.
    pub speed: f64,
    /// The remembered press: 1, -1, or 0 for none.
    pub next: i32,
}

impl Heading {
    /// Looking at one view, with no turn under way.
    pub fn still_at(view: Compass) -> Heading {
        Heading { view, step: 0, done: 0.0, speed: 0.0, next: 0 }
    }

    pub fn is_still(&self) -> bool {
        self.step == 0
    }

    /// Start a turn, or remember the press if one is under way. Only the latest press is
    /// remembered, so the view doesn't go on turning long after the keys stop.
    pub fn press(self, step: i32) -> Heading {
        if self.is_still() {
            Heading { step, ..Heading::still_at(self.view) }
        } else {
            Heading { next: step, ..self }
        }
    }

    /// Let time pass. A turn speeds up, and brakes only as it nears the last view it's
    /// heading for. So a remembered press the same way carries on through the view between
    /// without stopping, and one the other way stops there and turns back.
    pub fn advance(self, seconds: f64) -> Heading {
        let mut now = self;
        let steps = (seconds / TIME_STEP).ceil();
        let dt = seconds / steps;
        for _ in 0..steps as u32 {
            if now.is_still() {
                break;
            }
            let goes_on = now.next == now.step;
            let left = 1.0 - now.done + if goes_on { 1.0 } else { 0.0 };
            // Never faster than it can still brake from.
            now.speed = (now.speed + ACCELERATION * dt).min((2.0 * ACCELERATION * left).sqrt());
            now.done += now.speed * dt;
            if now.done < 1.0 {
                continue;
            }
            now.view = now.view.neighbour(now.step);
            if goes_on {
                now.done -= 1.0;
                now.next = 0;
            } else {
                now = Heading { step: now.next, ..Heading::still_at(now.view) };
            }
        }
        now
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::projection::{place_camera, view};

    // Seconds until the turn ends, in frames of the given length.
    fn time_to_stop(mut heading: Heading, frame: f64) -> f64 {
        let mut time = 0.0;
        while !heading.is_still() {
            heading = heading.advance(frame);
            time += frame;
            assert!(time < 5.0);
        }
        time
    }

    #[test]
    fn a_turn_takes_its_time_at_any_frame_rate() {
        for frame in [1.0 / 30.0, 1.0 / 60.0, 1.0 / 240.0] {
            let time = time_to_stop(Heading::still_at(Compass::N).press(1), frame);
            assert!((time - TURN_SECONDS).abs() <= frame + 0.005, "{frame}: {time}");
        }
    }

    #[test]
    fn a_second_press_goes_on_and_an_opposite_one_goes_back() {
        let run = |second: i32| {
            let mut heading = Heading::still_at(Compass::N).press(1).advance(0.1).press(second);
            while !heading.is_still() {
                heading = heading.advance(0.01);
            }
            heading.view
        };
        assert_eq!(run(1), Compass::E);
        assert_eq!(run(-1), Compass::N);
    }

    #[test]
    fn a_turn_starts_and_ends_exactly_on_the_still_views() {
        let place = |compass| place_camera(view(compass), [3.3, 4.7], true);
        let (from, to) = (place(Compass::NW), place(Compass::N));
        assert_eq!(turn_camera(&from, &to, 0.0), from);
        assert_eq!(turn_camera(&from, &to, 1.0), to);
        // The short way, through 337.5 and not 157.5.
        assert_eq!(turn_camera(&from, &to, 0.5).camera.azimuth, 337.5);
    }

    #[test]
    #[should_panic(expected = "45 degrees apart: 0 and 90")]
    fn only_neighbours_can_be_joined() {
        let place = |compass| place_camera(view(compass), [0.0; 2], true);
        turn_camera(&place(Compass::N), &place(Compass::E), 0.5);
    }
}
