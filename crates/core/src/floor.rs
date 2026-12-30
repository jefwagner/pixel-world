//! Floor tiles: the floors a world can be shown with, and what the GPU needs. Flat
//! roofs are floor tiles at a higher level.

use crate::compass::Compass;
use crate::manifest::Manifest;
use crate::scene::Floor;
use crate::walls::level_height;
use crate::world::World;

/// Floats per instance: x, height, z, tile number.
pub const INSTANCE_FLOATS: usize = 4;

/// What covers the ground. Tile (x, z) is at z * width + x.
#[derive(Clone, Debug, PartialEq)]
pub struct Layout {
    pub name: String,
    pub width: i32,
    pub depth: i32,
    pub tiles: Vec<usize>,
}

/// The floors a world can be shown with: its own terrain, then the same area filled
/// with each tile in turn.
pub fn floor_layouts(world: &World, manifest: &Manifest) -> Vec<Layout> {
    let World { width, depth, .. } = *world;
    let own = Layout { name: "own".into(), width, depth, tiles: world.tiles.clone() };
    let filled = manifest.tiles.iter().enumerate().map(|(number, (name, _))| Layout {
        name: name.clone(),
        width,
        depth,
        tiles: vec![number; world.tiles.len()],
    });
    std::iter::once(own).chain(filled).collect()
}

/// Vertex data for each tile. It doesn't depend on the view.
pub fn floor_instances(floors: &[Floor]) -> Vec<f32> {
    let instance = |floor: &Floor| {
        let height = f64::from(floor.level) * level_height();
        [floor.x as f32, height as f32, floor.z as f32, floor.tile as f32]
    };
    floors.iter().flat_map(instance).collect()
}

/// Every tile's cell in one view as [u0, v0, u1, v1], by tile number.
pub fn tile_rects(manifest: &Manifest, view: Compass) -> Vec<f32> {
    let rect = |(_, cells): &(String, [_; 8])| manifest.rect(&cells[view.index()]);
    manifest.tiles.iter().flat_map(rect).collect()
}
