//! The eight compass directions, which name both the views and the ways a sprite
//! can face.

/// A direction, in 45-degree steps from north.
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub enum Compass {
    N,
    NE,
    E,
    SE,
    S,
    SW,
    W,
    NW,
}

impl Compass {
    pub const ALL: [Compass; 8] = [
        Compass::N,
        Compass::NE,
        Compass::E,
        Compass::SE,
        Compass::S,
        Compass::SW,
        Compass::W,
        Compass::NW,
    ];

    /// Its place in [`Compass::ALL`], which is also the view's index.
    pub fn index(self) -> usize {
        self as usize
    }

    pub fn name(self) -> &'static str {
        ["N", "NE", "E", "SE", "S", "SW", "W", "NW"][self.index()]
    }

    pub fn from_name(name: &str) -> Option<Compass> {
        Compass::ALL.into_iter().find(|compass| compass.name() == name)
    }

    pub fn degrees(self) -> i32 {
        self.index() as i32 * 45
    }

    /// The direction for an angle, which is taken modulo 360. None if it isn't a
    /// multiple of 45.
    pub fn from_degrees(degrees: i32) -> Option<Compass> {
        let normalised = degrees.rem_euclid(360);
        (normalised % 45 == 0).then(|| Compass::ALL[(normalised / 45) as usize])
    }

    pub fn is_diagonal(self) -> bool {
        self.index() % 2 == 1
    }

    /// The direction as seen from a view: what faces the way the view looks shows
    /// its back, as N does in view N.
    pub fn seen_from(self, view: Compass) -> Compass {
        Compass::ALL[(self.index() + 8 - view.index()) % 8]
    }

    /// The direction one step away, clockwise for 1 and back for -1.
    pub fn neighbour(self, step: i32) -> Compass {
        Compass::ALL[(self.index() as i32 + step).rem_euclid(8) as usize]
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn degrees_wrap_and_reject_what_lies_between() {
        assert_eq!(Compass::from_degrees(0), Some(Compass::N));
        assert_eq!(Compass::from_degrees(-45), Some(Compass::NW));
        assert_eq!(Compass::from_degrees(360 + 90), Some(Compass::E));
        assert_eq!(Compass::from_degrees(44), None);
    }

    #[test]
    fn names_and_degrees_round_trip() {
        for compass in Compass::ALL {
            assert_eq!(Compass::from_name(compass.name()), Some(compass));
            assert_eq!(Compass::from_degrees(compass.degrees()), Some(compass));
        }
        assert_eq!(Compass::from_name("any"), None);
    }

    #[test]
    fn neighbours_wrap_both_ways() {
        assert_eq!(Compass::NW.neighbour(1), Compass::N);
        assert_eq!(Compass::N.neighbour(-1), Compass::NW);
    }

    #[test]
    fn a_direction_turns_against_the_view() {
        assert_eq!(Compass::E.seen_from(Compass::N), Compass::E);
        assert_eq!(Compass::E.seen_from(Compass::E), Compass::N);
        assert_eq!(Compass::N.seen_from(Compass::NE), Compass::NW);
    }
}
