//! The tileset's manifest: which sheets there are, and where every cell is. The
//! format is described in `notes/tile-sheet-format.md`.

use serde_json::{Map, Value};

use crate::compass::Compass;
use crate::json::{integer, object, show, text, truthy, unknown_field};
use crate::tiles::normalise_rect;

/// Pictures in one walk cycle: a step with each foot.
pub const WALK_FRAMES: usize = 4;

const WALL_CELLS: [&str; 3] = ["front", "left", "right"];
const ROOF_CELLS: [&str; 5] = ["up", "left", "right", "upLeft", "upRight"];

/// A spritesheet, by its place in [`Manifest::sheets`].
#[derive(Clone, Debug, PartialEq)]
pub struct Sheet {
    pub name: String,
    /// Relative to the manifest.
    pub file: String,
    pub width: u32,
    pub height: u32,
}

/// A rectangle of a sheet, in pixels.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Cell {
    pub sheet: usize,
    pub x: u32,
    pub y: u32,
    pub width: u32,
    pub height: u32,
}

#[derive(Clone, Debug, PartialEq)]
pub struct Sprite {
    /// The size of the circle on the ground that stops others, in pixels. 0 stops
    /// nothing.
    pub radius: u32,
    pub pictures: Pictures,
    pub idle: Option<Idle>,
}

/// The pictures that follow the standing one while a sprite stands still.
#[derive(Clone, Debug, PartialEq)]
pub struct Idle {
    /// How long each picture shows, in milliseconds.
    pub frame_ms: u32,
    /// By [`Compass::index`], or a single list for [`Pictures::Any`]. All the lists are
    /// equally long.
    pub frames: Vec<Vec<Cell>>,
}

#[derive(Clone, Debug, PartialEq)]
pub enum Pictures {
    /// It looks the same from every side.
    Any(Cell),
    /// One for each direction, by [`Compass::index`]. They are all the same size.
    Facing { standing: [Cell; 8], walk: Option<Box<[[Cell; WALK_FRAMES]; 8]>> },
}

/// Things by name, sorted. Elsewhere they are known by their number: the place in
/// this list.
pub type Named<T> = Vec<(String, T)>;

/// A checked manifest.
#[derive(Clone, Debug, PartialEq)]
pub struct Manifest {
    pub sheets: Vec<Sheet>,
    /// Cells by [`Compass::index`].
    pub tiles: Named<[Cell; 8]>,
    /// Cells by [`crate::walls::WallCell`].
    pub walls: Named<[Cell; 3]>,
    /// Cells by [`crate::roofs::RoofCell`].
    pub roofs: Named<[Cell; 5]>,
    pub sprites: Named<Sprite>,
}

/// The number of a name in a sorted list.
pub fn number_of<T>(named: &Named<T>, name: &str) -> Option<usize> {
    named.binary_search_by(|(other, _)| other.as_str().cmp(name)).ok()
}

impl Manifest {
    pub fn sheet(&self, name: &str) -> Option<usize> {
        self.sheets.iter().position(|sheet| sheet.name == name)
    }

    /// A cell's place in its sheet as [u0, v0, u1, v1].
    pub fn rect(&self, cell: &Cell) -> [f32; 4] {
        let sheet = &self.sheets[cell.sheet];
        normalise_rect([cell.x, cell.y, cell.width, cell.height], sheet.width, sheet.height)
    }

    /// Check a manifest and every cell in it. Fails on the first problem.
    pub fn parse(json: &Value) -> Result<Manifest, String> {
        let manifest = json.as_object().ok_or("manifest must be an object")?;
        if manifest.get("version").and_then(Value::as_f64) != Some(6.0) {
            // As JavaScript puts a missing or a text version into a message.
            let version = match manifest.get("version") {
                None => "undefined".into(),
                Some(Value::String(version)) => version.clone(),
                version => show(version),
            };
            return Err(format!("unsupported manifest version: {version}"));
        }
        let sheets = read_sheets(manifest.get("spritesheets"))?;

        let tiles = object(manifest.get("tiles"))
            .filter(|tiles| !tiles.is_empty())
            .ok_or("manifest.tiles must be a non-empty object")?;
        let tiles = read_named(tiles, |name, tile| {
            let tile = tile.as_object().ok_or(format!("tile {name} must be an object"))?;
            read_cells(Compass::ALL.map(Compass::name), |view| {
                let cell = truthy(tile, view)
                    .ok_or_else(|| format!("tile {name} is missing view {view}"))?;
                read_cell(cell, &format!("tile {name}/{view}"), &sheets)
            })
        })?;

        // These three may be empty.
        let walls = section(manifest, "walls")?;
        let walls = read_named(walls, |name, wall| {
            read_shapes(WALL_CELLS, &format!("wall {name}"), wall, &sheets)
        })?;
        let roofs = section(manifest, "roofs")?;
        let roofs = read_named(roofs, |name, roof| {
            read_shapes(ROOF_CELLS, &format!("roof {name}"), roof, &sheets)
        })?;
        let sprites = section(manifest, "sprites")?;
        let sprites = read_named(sprites, |name, sprite| {
            read_sprite(sprite, &format!("sprite {name}"), &sheets)
        })?;
        Ok(Manifest { sheets, tiles, walls, roofs, sprites })
    }
}

fn section<'a>(
    manifest: &'a Map<String, Value>,
    name: &str,
) -> Result<&'a Map<String, Value>, String> {
    object(manifest.get(name)).ok_or_else(|| format!("manifest.{name} must be an object"))
}

fn read_named<T>(
    entries: &Map<String, Value>,
    read: impl Fn(&str, &Value) -> Result<T, String>,
) -> Result<Named<T>, String> {
    let mut named: Named<T> = entries
        .iter()
        .map(|(name, entry)| Ok((name.clone(), read(name, entry)?)))
        .collect::<Result<_, String>>()?;
    named.sort_by(|(a, _), (b, _)| a.cmp(b));
    Ok(named)
}

// Read one cell for each name, stopping at the first problem.
fn read_cells<const N: usize>(
    names: [&str; N],
    read: impl Fn(&str) -> Result<Cell, String>,
) -> Result<[Cell; N], String> {
    let mut cells = [Cell { sheet: 0, x: 0, y: 0, width: 0, height: 0 }; N];
    for (cell, name) in cells.iter_mut().zip(names) {
        *cell = read(name)?;
    }
    Ok(cells)
}

// The cells of a wall or a roof.
fn read_shapes<const N: usize>(
    names: [&str; N],
    label: &str,
    entry: &Value,
    sheets: &[Sheet],
) -> Result<[Cell; N], String> {
    read_cells(names, |shape| {
        let cell = entry
            .as_object()
            .and_then(|entry| truthy(entry, shape))
            .ok_or_else(|| format!("{label} is missing {shape}"))?;
        read_cell(cell, &format!("{label}/{shape}"), sheets)
    })
}

fn read_sheets(value: Option<&Value>) -> Result<Vec<Sheet>, String> {
    let entries = value
        .and_then(Value::as_array)
        .filter(|entries| !entries.is_empty())
        .ok_or("manifest.spritesheets must be a non-empty array")?;
    let mut sheets: Vec<Sheet> = Vec::new();
    for entry in entries {
        if !entry.is_object() && !entry.is_array() {
            return Err("manifest spritesheet must be an object".into());
        }
        let name = text(entry.get("name")).ok_or("spritesheet name must be a non-empty string")?;
        if sheets.iter().any(|sheet| sheet.name == name) {
            return Err(format!("duplicate spritesheet name: {name}"));
        }
        let file =
            text(entry.get("file")).ok_or_else(|| format!("spritesheet {name} has no file"))?;
        let size = |field| whole(entry.get(field)).filter(|size| *size > 0);
        let (Some(width), Some(height)) = (size("width"), size("height")) else {
            return Err(format!("spritesheet {name} has invalid dimensions"));
        };
        sheets.push(Sheet { name: name.into(), file: file.into(), width, height });
    }
    Ok(sheets)
}

// A whole number from 0 up.
fn whole(value: Option<&Value>) -> Option<u32> {
    u32::try_from(integer(value)?).ok()
}

// Check that a cell is a whole-pixel rectangle inside a known sheet.
fn read_cell(cell: &Value, label: &str, sheets: &[Sheet]) -> Result<Cell, String> {
    let name = cell.get("sheet").and_then(Value::as_str);
    let Some(sheet) = sheets.iter().position(|sheet| Some(sheet.name.as_str()) == name) else {
        let name = name.map_or_else(
            || cell.get("sheet").map_or("undefined".into(), |other| show(Some(other))),
            String::from,
        );
        return Err(format!("{label} references unknown spritesheet: {name}"));
    };
    let field = |field| whole(cell.get(field));
    let (Some(x), Some(y), Some(width), Some(height)) =
        (field("x"), field("y"), field("width"), field("height"))
    else {
        return Err(format!("{label} has an invalid rect"));
    };
    if width == 0 || height == 0 {
        return Err(format!("{label} has an invalid rect"));
    }
    let Sheet { name, width: sheet_width, height: sheet_height, .. } = &sheets[sheet];
    let fits = |start: u32, size: u32, room: u32| u64::from(start) + u64::from(size) <= room.into();
    if !fits(x, width, *sheet_width) || !fits(y, height, *sheet_height) {
        return Err(format!("{label} is outside sheet {name}"));
    }
    Ok(Cell { sheet, x, y, width, height })
}

// A sprite has one picture, 'any', or one for each direction. They must be the same
// size, or the feet would move as the sprite turns.
fn read_sprite(value: &Value, label: &str, sheets: &[Sheet]) -> Result<Sprite, String> {
    let sprite = value.as_object().ok_or_else(|| format!("{label} must be an object"))?;
    if let Some(field) = unknown_field(sprite, &["radius", "pictures", "idle", "walk"]) {
        return Err(format!("{label} has an unknown field: {field}"));
    }
    let radius = whole(sprite.get("radius"))
        .ok_or_else(|| format!("{label} needs a radius in whole pixels, 0 or more"))?;

    let pictures =
        object(sprite.get("pictures")).ok_or_else(|| format!("{label} has no pictures"))?;
    let views = Compass::ALL.map(Compass::name);
    if let Some(unknown) =
        pictures.keys().find(|name| *name != "any" && !views.contains(&name.as_str()))
    {
        return Err(format!("{label} has an unknown picture: {unknown}"));
    }
    let any = truthy(pictures, "any");
    if any.is_some() && pictures.len() > 1 {
        return Err(format!("{label} has both any and directions"));
    }
    if let Some(any) = any {
        let cell = read_cell(any, &format!("{label}/any"), sheets)?;
        if sprite.contains_key("walk") {
            return Err(format!("{label} can't walk: it has only one picture"));
        }
        let idle = read_idle(sprite.get("idle"), label, sheets, &["any"], cell)?;
        return Ok(Sprite { radius, pictures: Pictures::Any(cell), idle });
    }

    let standing = read_cells(views, |name| {
        let cell = truthy(pictures, name).ok_or_else(|| format!("{label} is missing {name}"))?;
        read_cell(cell, &format!("{label}/{name}"), sheets)
    })?;
    standing.iter().try_for_each(|cell| check_size(cell, &standing[0], label))?;
    let walk =
        sprite.get("walk").map(|walk| read_walk(walk, label, sheets, standing[0])).transpose()?;
    let idle = read_idle(sprite.get("idle"), label, sheets, &views, standing[0])?;
    Ok(Sprite { radius, pictures: Pictures::Facing { standing, walk }, idle })
}

// A sprite's pictures are all the same size.
fn check_size(cell: &Cell, standing: &Cell, label: &str) -> Result<(), String> {
    if (cell.width, cell.height) == (standing.width, standing.height) {
        Ok(())
    } else {
        Err(format!("{label} has pictures of different sizes"))
    }
}

// Every walk frame for each direction.
fn read_walk(
    walk: &Value,
    label: &str,
    sheets: &[Sheet],
    standing: Cell,
) -> Result<Box<[[Cell; WALK_FRAMES]; 8]>, String> {
    let views = Compass::ALL.map(Compass::name);
    let walk =
        walk.as_object().ok_or_else(|| format!("{label} has a walk that isn't an object"))?;
    if let Some(unknown) = unknown_field(walk, &views) {
        return Err(format!("{label} has an unknown walk direction: {unknown}"));
    }
    let mut frames = Box::new([[standing; WALK_FRAMES]; 8]);
    for (cells, name) in frames.iter_mut().zip(views) {
        let entries = walk
            .get(name)
            .and_then(Value::as_array)
            .filter(|entries| entries.len() == WALK_FRAMES)
            .ok_or_else(|| format!("{label} needs {WALK_FRAMES} walk frames for {name}"))?;
        for (i, entry) in entries.iter().enumerate() {
            cells[i] = read_cell(entry, &format!("{label}/walk {name} {i}"), sheets)?;
            check_size(&cells[i], &standing, label)?;
        }
    }
    Ok(frames)
}

// The pictures that follow the standing one: as many for each direction.
fn read_idle(
    idle: Option<&Value>,
    label: &str,
    sheets: &[Sheet],
    directions: &[&str],
    standing: Cell,
) -> Result<Option<Idle>, String> {
    let Some(idle) = idle else { return Ok(None) };
    let idle =
        idle.as_object().ok_or_else(|| format!("{label} has an idle that isn't an object"))?;
    if let Some(field) = unknown_field(idle, &["frameMs", "frames"]) {
        return Err(format!("{label}/idle has an unknown field: {field}"));
    }
    let frame_ms = whole(idle.get("frameMs"))
        .filter(|ms| *ms > 0)
        .ok_or_else(|| format!("{label}/idle needs a frameMs in whole milliseconds, 1 or more"))?;
    let lists = object(idle.get("frames")).ok_or_else(|| format!("{label}/idle has no frames"))?;
    if let Some(unknown) = unknown_field(lists, directions) {
        return Err(format!("{label} has an unknown idle direction: {unknown}"));
    }

    let mut frames: Vec<Vec<Cell>> = Vec::with_capacity(directions.len());
    for name in directions {
        let entries = lists
            .get(*name)
            .and_then(Value::as_array)
            .filter(|entries| !entries.is_empty())
            .ok_or_else(|| format!("{label} needs idle frames for {name}"))?;
        if frames.first().is_some_and(|first| first.len() != entries.len()) {
            let first = directions[0];
            return Err(format!("{label} needs as many idle frames for {name} as for {first}"));
        }
        let read = |(i, entry)| {
            let cell = read_cell(entry, &format!("{label}/idle {name} {i}"), sheets)?;
            check_size(&cell, &standing, label)?;
            Ok(cell)
        };
        frames.push(entries.iter().enumerate().map(read).collect::<Result<_, String>>()?);
    }
    Ok(Some(Idle { frame_ms, frames }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_demos_idles_are_read() {
        let json = include_str!("../../../www/assets/basic/basic.json");
        let manifest = Manifest::parse(&serde_json::from_str(json).unwrap()).unwrap();
        let idles: Vec<_> = (manifest.sprites.iter())
            .filter_map(|(name, sprite)| {
                let idle = sprite.idle.as_ref()?;
                Some((name.as_str(), idle.frame_ms, idle.frames.len(), idle.frames[0].len()))
            })
            .collect();
        // The name, the time, and how many directions and further frames.
        assert_eq!(idles, [("bush", 500, 1, 1), ("hero", 250, 8, 3), ("tree", 500, 1, 1)]);
    }
}
