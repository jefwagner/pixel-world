//! Reads `references/references.json`: what every renderer must draw. The format is
//! described in `notes/reference-scenes.md`.

use serde::Deserialize;

use crate::compass::Compass;
use crate::demo::Demo;
use crate::manifest::{Manifest, number_of};
use crate::world::WorldObject;

#[derive(Clone, Debug, Deserialize)]
pub struct References {
    pub scenes: Vec<ReferenceScene>,
}

#[derive(Clone, Debug, Deserialize)]
pub struct ReferenceScene {
    pub name: String,
    /// The world file, from the top of the repo.
    pub world: String,
    /// The PNG beside the file.
    pub picture: String,
    objects: Vec<ReferenceObject>,
    /// In the order of [`Compass::ALL`].
    pub views: Vec<ReferenceView>,
}

#[derive(Clone, Debug, Deserialize)]
struct ReferenceObject {
    sprite: String,
    x: f64,
    y: f64,
    z: f64,
    facing: Option<i32>,
    walked: Option<f64>,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReferenceView {
    pub name: String,
    pub center: [f64; 3],
    pub picture: Point,
    pub window: Point,
    pub hash: String,
    pub window_hash: String,
}

#[derive(Clone, Copy, Debug, Deserialize, PartialEq, Eq)]
pub struct Point {
    pub x: u32,
    pub y: u32,
}

impl References {
    pub fn parse(json: &[u8]) -> Result<References, String> {
        serde_json::from_slice(json).map_err(|error| format!("references.json: {error}"))
    }
}

impl ReferenceScene {
    fn objects(&self, manifest: &Manifest) -> Result<Vec<WorldObject>, String> {
        let read = |object: &ReferenceObject| {
            let unknown = || format!("{}: unknown sprite {}", self.name, object.sprite);
            Ok(WorldObject {
                sprite: number_of(&manifest.sprites, &object.sprite).ok_or_else(unknown)?,
                x: object.x,
                y: object.y,
                z: object.z,
                facing: object.facing.and_then(Compass::from_degrees),
                walked: object.walked,
            })
        };
        self.objects.iter().map(read).collect()
    }
}

impl Demo {
    /// Set the demo up to show a reference scene, on its own terrain. The view is chosen
    /// separately, with [`Demo::jump_to_view`].
    pub fn show_reference(&mut self, scene: &ReferenceScene) -> Result<(), String> {
        let file = scene.world.rsplit('/').next().unwrap_or_default();
        let index = crate::bundle::WORLD_FILES.iter().position(|name| *name == file);
        let index = index.ok_or_else(|| format!("{}: unknown world {file}", scene.name))?;
        self.show_layout(0);
        self.show_world(index);
        let objects = scene.objects(self.manifest())?;
        self.replace_objects(objects);
        Ok(())
    }
}
