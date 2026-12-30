//! The surfaces that a world is made of.

use std::collections::{HashMap, HashSet};

use crate::floor::Layout;
use crate::walls::{Face, dot};

/// A unit block: walls on its four sides and a floor tile as its roof.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Block {
    pub x: i32,
    pub z: i32,
    /// 0 on the ground.
    pub level: i32,
    /// Its wall's number in the manifest.
    pub wall: usize,
    /// Its roof's tile number.
    pub roof: usize,
}

/// The top of one tile, rising one level from its low edge to its ridge. It has a
/// tall back below the ridge and a gable on either side.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Slope {
    pub x: i32,
    pub z: i32,
    /// The level it rises through, on top of its blocks.
    pub level: i32,
    pub uphill: Face,
    /// The wall of its back and gables.
    pub wall: usize,
    /// Its roof's number in the manifest.
    pub roof: usize,
}

/// A piece of ground, or a flat roof above it.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Floor {
    pub x: i32,
    pub z: i32,
    pub level: i32,
    pub tile: usize,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Wall {
    pub x: i32,
    pub z: i32,
    pub level: i32,
    pub face: Face,
    pub wall: usize,
}

/// Everything to draw except the sprites. A gable is a wall cut along its diagonal,
/// tall on its left or right side as seen from outside.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Surfaces {
    pub floors: Vec<Floor>,
    pub walls: Vec<Wall>,
    pub slopes: Vec<Slope>,
    pub left_gables: Vec<Wall>,
    pub right_gables: Vec<Wall>,
}

/// Find the surfaces of a world. Those that solid things cover completely are left
/// out.
pub fn scene_surfaces(blocks: &[Block], slopes: &[Slope], layout: &Layout) -> Surfaces {
    let occupied: HashSet<_> = blocks.iter().map(|b| (b.x, b.z, b.level)).collect();
    let slope_at: HashMap<_, _> = slopes.iter().map(|s| ((s.x, s.z, s.level), s)).collect();
    let beside = |x: i32, z: i32, level: i32, face: Face| {
        let [out_x, out_z] = face.normal();
        (x + out_x, z + out_z, level)
    };
    // Whether a block or a slope's tall back stands against a whole side of a tile. A
    // back does if its slope rises towards that side.
    let is_covered = |x, z, level, face: Face| {
        let next = beside(x, z, level, face);
        match slope_at.get(&next) {
            Some(slope) => slope.uphill == face.opposite(),
            None => occupied.contains(&next),
        }
    };

    let mut floors: Vec<Floor> = (0..layout.depth)
        .flat_map(|z| (0..layout.width).map(move |x| (x, z)))
        .zip(&layout.tiles)
        .map(|((x, z), &tile)| Floor { x, z, level: 0, tile })
        .collect();
    let mut walls = Vec::new();
    for &Block { x, z, level, wall, roof } in blocks {
        let above = (x, z, level + 1);
        if !occupied.contains(&above) && !slope_at.contains_key(&above) {
            floors.push(Floor { x, z, level: level + 1, tile: roof });
        }
        let open = Face::ALL.into_iter().filter(|face| !is_covered(x, z, level, *face));
        walls.extend(open.map(|face| Wall { x, z, level, face, wall }));
    }

    let (mut left_gables, mut right_gables) = (Vec::new(), Vec::new());
    for &Slope { x, z, level, uphill, wall, .. } in slopes {
        for face in Face::ALL {
            if is_covered(x, z, level, face) {
                continue;
            }
            let side = Wall { x, z, level, face, wall };
            if face == uphill {
                walls.push(side);
                continue;
            }
            // How the slope rises from left to right along this side: 0 is its low
            // edge, where there is nothing to draw.
            let slant = dot(face.right(), uphill.normal());
            let next = slope_at.get(&beside(x, z, level, face));
            let goes_on = next.is_some_and(|next| next.uphill == uphill);
            if slant > 0 && !goes_on {
                right_gables.push(side);
            } else if slant < 0 && !goes_on {
                left_gables.push(side);
            }
        }
    }
    Surfaces { floors, walls, slopes: slopes.to_vec(), left_gables, right_gables }
}
