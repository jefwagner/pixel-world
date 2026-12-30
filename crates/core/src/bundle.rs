//! Loads the demo's worlds and the tileset they share, from wherever the files are.

use serde_json::Value;

use crate::manifest::Manifest;
use crate::pixels::Image;
use crate::world::World;

/// The worlds, in the order `B` cycles them.
pub const WORLD_FILES: [&str; 4] = ["floor.json", "block.json", "building.json", "village.json"];

const WORLDS: &str = "worlds";

/// Everything that is read from files, except the shader.
#[derive(Clone, Debug)]
pub struct Bundle {
    pub manifest: Manifest,
    /// The sheets' pixels, by their place in the manifest.
    pub sheets: Vec<Image>,
    pub worlds: Vec<World>,
}

/// The contents of a file, or a message that names it.
pub type FileResult = Result<Vec<u8>, String>;

fn file_name(path: &str) -> &str {
    path.rsplit('/').next().unwrap_or(path)
}

// Follow a relative path from a file, as in a link.
fn resolve(from: &str, path: &str) -> String {
    let mut parts: Vec<&str> = from.split('/').collect();
    parts.pop();
    for part in path.split('/') {
        match part {
            "." | "" => {}
            ".." => {
                parts.pop();
            }
            _ => parts.push(part),
        }
    }
    parts.join("/")
}

fn parse_json(path: &str, contents: FileResult) -> Result<Value, String> {
    serde_json::from_slice(&contents?).map_err(|error| format!("{}: {error}", file_name(path)))
}

impl Bundle {
    /// Load everything. `read` gets paths relative to the folder that holds `worlds/`, and
    /// returns their contents in the same order. It gets several at a time, so that a
    /// browser can fetch them together.
    pub async fn load(
        read: impl AsyncFn(Vec<String>) -> Vec<FileResult>,
    ) -> Result<Bundle, String> {
        let paths = WORLD_FILES.map(|file| format!("{WORLDS}/{file}")).to_vec();
        let contents = read(paths.clone()).await;
        let files: Vec<(String, Value)> = paths
            .into_iter()
            .zip(contents)
            .map(|(path, contents)| Ok((path.clone(), parse_json(&path, contents)?)))
            .collect::<Result<_, String>>()?;

        // The path is needed before World::parse(), which checks the world against the
        // tileset. Only one tileset is loaded.
        let mut tileset: Option<String> = None;
        for (path, json) in &files {
            let file = file_name(path);
            let relative = json.get("tileset").and_then(Value::as_str);
            let relative = relative.ok_or_else(|| format!("{file}: has no tileset"))?;
            let resolved = resolve(path, relative);
            if *tileset.get_or_insert_with(|| resolved.clone()) != resolved {
                return Err(format!("{file}: every world must use the same tileset for now"));
            }
        }
        let tileset = tileset.ok_or("there are no worlds")?;
        let contents = read(vec![tileset.clone()]).await.pop().ok_or("nothing was read")?;
        let manifest = Manifest::parse(&parse_json(&tileset, contents)?)
            .map_err(|error| format!("{}: {error}", file_name(&tileset)))?;

        let worlds = files
            .iter()
            .map(|(path, json)| {
                World::parse(json, &manifest)
                    .map_err(|error| format!("{}: {error}", file_name(path)))
            })
            .collect::<Result<_, String>>()?;

        let paths = manifest.sheets.iter().map(|sheet| resolve(&tileset, &sheet.file)).collect();
        let sheets = read(paths)
            .await
            .into_iter()
            .zip(&manifest.sheets)
            .map(|(contents, sheet)| {
                Image::from_png(&contents?).map_err(|error| format!("{}: {error}", sheet.file))
            })
            .collect::<Result<_, String>>()?;
        Ok(Bundle { manifest, sheets, worlds })
    }

    /// Load from a folder on disk, such as `www/`.
    pub fn from_folder(folder: &std::path::Path) -> Result<Bundle, String> {
        block_on(Bundle::load(async |paths: Vec<String>| {
            let read = |path: &String| {
                std::fs::read(folder.join(path))
                    .map_err(|error| format!("failed to load {}: {error}", file_name(path)))
            };
            paths.iter().map(read).collect()
        }))
    }
}

/// Run a future to its end on this thread. For futures that are always ready, or that
/// something else completes. A browser needs its own way.
pub fn block_on<T>(future: impl Future<Output = T>) -> T {
    let mut future = std::pin::pin!(future);
    let mut context = std::task::Context::from_waker(std::task::Waker::noop());
    loop {
        if let std::task::Poll::Ready(value) = future.as_mut().poll(&mut context) {
            return value;
        }
        std::thread::yield_now();
    }
}

#[cfg(test)]
mod tests {
    use std::collections::HashMap;

    use super::*;

    // Load from files that are already in memory, by path.
    fn from_files(files: &HashMap<String, Vec<u8>>) -> Result<Bundle, String> {
        block_on(Bundle::load(async |paths: Vec<String>| {
            let read = |path: &String| {
                let found = files.get(path).cloned();
                found.ok_or_else(|| format!("failed to load {}", file_name(path)))
            };
            paths.iter().map(read).collect()
        }))
    }

    fn files() -> HashMap<String, Vec<u8>> {
        let root = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../www");
        let mut paths = WORLD_FILES.map(|file| format!("worlds/{file}")).to_vec();
        paths.push("assets/basic/basic.json".into());
        for sheet in ["cardinal", "diagonal", "walls", "roofs", "sprites"] {
            paths.push(format!("assets/basic/basic.{sheet}.png"));
        }
        paths
            .into_iter()
            .map(|path| (path.clone(), std::fs::read(root.join(path)).unwrap()))
            .collect()
    }

    #[test]
    fn paths_resolve_like_links() {
        assert_eq!(resolve("worlds/a.json", "../assets/b.json"), "assets/b.json");
        assert_eq!(resolve("assets/basic/b.json", "./c.png"), "assets/basic/c.png");
        assert_eq!(resolve("a.json", "b.json"), "b.json");
    }

    #[test]
    fn the_demo_loads() {
        let bundle = from_files(&files()).unwrap();
        assert_eq!(bundle.worlds.len(), 4);
        for (sheet, image) in bundle.manifest.sheets.iter().zip(&bundle.sheets) {
            assert_eq!((sheet.width, sheet.height), (image.width, image.height), "{}", sheet.name);
        }
    }

    #[test]
    fn errors_name_the_file() {
        let load = |path: &str, contents: Option<&str>| {
            let mut files = files();
            match contents {
                Some(contents) => files.insert(path.into(), contents.into()),
                None => files.remove(path),
            };
            from_files(&files).unwrap_err()
        };
        assert_eq!(load("worlds/block.json", None), "failed to load block.json");
        assert!(load("worlds/block.json", Some("{")).starts_with("block.json: "));
        assert_eq!(load("worlds/block.json", Some("{}")), "block.json: has no tileset");
        let elsewhere = r#"{"tileset": "other.json"}"#;
        assert_eq!(
            load("worlds/block.json", Some(elsewhere)),
            "block.json: every world must use the same tileset for now"
        );
        let same = r#"{"tileset": "../assets/basic/basic.json"}"#;
        assert_eq!(
            load("worlds/block.json", Some(same)),
            "block.json: version: expected 1, found nothing"
        );
        assert_eq!(
            load("assets/basic/basic.json", Some("[]")),
            "basic.json: manifest must be an object"
        );
        assert!(load("assets/basic/basic.walls.png", Some("x")).starts_with("basic.walls.png: "));
    }
}
