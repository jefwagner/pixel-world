//! Reads a world file: checks it against its tileset, and turns it into numbers and
//! blocks. The format is described in `notes/world-format.md`.
//!
//! Messages start with the place in the file, with rows and columns counted from 0.

use std::collections::HashMap;

use serde_json::{Map, Value};

use crate::compass::Compass;
use crate::json::{self, number_text, show, text};
use crate::manifest::{Manifest, Pictures, number_of};
use crate::scene::{Block, Slope};
use crate::walls::{Face, WALL_HEIGHT};

/// Something drawn as a sprite. x and z are where its feet are, in tiles.
#[derive(Clone, Debug, PartialEq)]
pub struct WorldObject {
    /// Its sprite's number in the manifest.
    pub sprite: usize,
    pub x: f64,
    /// Height of the feet, in whole pixels.
    pub y: f64,
    pub z: f64,
    /// None if it looks the same from every side.
    pub facing: Option<Compass>,
    /// Seconds spent walking so far. None while it stands.
    pub walked: Option<f64>,
}

#[derive(Clone, Debug, PartialEq)]
pub struct World {
    pub name: String,
    /// Path to the manifest, relative to the world file.
    pub tileset: String,
    /// Tiles along x.
    pub width: i32,
    /// Tiles along z.
    pub depth: i32,
    /// Tile numbers. Tile (x, z) is at z * width + x.
    pub tiles: Vec<usize>,
    pub blocks: Vec<Block>,
    pub slopes: Vec<Slope>,
    pub objects: Vec<WorldObject>,
    /// Which object the player is, if any.
    pub player: Option<usize>,
}

type Checked<T> = Result<T, String>;
type Fields = Map<String, Value>;

fn fail<T>(place: impl std::fmt::Display, problem: impl std::fmt::Display) -> Checked<T> {
    Err(format!("{place}: {problem}"))
}

// What a block is made of, as numbers in the manifest.
struct LegendEntry {
    top: usize,
    wall: Option<usize>,
    slope: Option<usize>,
}

type Legend = HashMap<char, LegendEntry>;

fn check_object<'a>(
    value: Option<&'a Value>,
    place: &str,
    fields: Option<&[&str]>,
) -> Checked<&'a Fields> {
    let Some(object) = json::object(value) else { return fail(place, "expected an object") };
    match fields.and_then(|fields| json::unknown_field(object, fields)) {
        Some(unknown) => fail(place, format!("unknown field \"{unknown}\"")),
        None => Ok(object),
    }
}

fn check_string<'a>(value: Option<&'a Value>, place: &str) -> Checked<&'a str> {
    text(value).ok_or_else(|| format!("{place}: expected a non-empty string"))
}

fn check_integer(value: Option<&Value>, place: &str) -> Checked<i64> {
    json::integer(value)
        .ok_or_else(|| format!("{place}: expected a whole number, found {}", show(value)))
}

fn check_number(value: Option<&Value>, place: &str) -> Checked<f64> {
    value
        .and_then(Value::as_f64)
        .ok_or_else(|| format!("{place}: expected a number, found {}", show(value)))
}

// The height of a building's base or an object's feet.
fn check_base(value: Option<&Value>, place: &str) -> Checked<i64> {
    let y = check_integer(value, place)?;
    if y < 0 { fail(place, format!("{y} is not supported yet (use 0 or more)")) } else { Ok(y) }
}

fn check_filled_array<'a>(value: Option<&'a Value>, place: &str) -> Checked<&'a [Value]> {
    match value.and_then(Value::as_array) {
        Some(array) if !array.is_empty() => Ok(array),
        _ => fail(place, "expected a non-empty array"),
    }
}

// Heights can only be whole wall cells until there is a rule for cutting one short.
fn check_multiple(value: i64, place: &str) -> Checked<()> {
    if value % i64::from(WALL_HEIGHT) == 0 {
        return Ok(());
    }
    fail(place, format!("{value} is not supported yet (use multiples of {WALL_HEIGHT})"))
}

// Rows of whole numbers, all of the given length.
fn check_number_rows(rows: &[Value], place: &str, columns: usize) -> Checked<Vec<Vec<i64>>> {
    let read_row = |(r, row): (usize, &Value)| {
        let Some(row) = row.as_array() else {
            return fail(format!("{place}[{r}]"), "expected an array");
        };
        if row.len() != columns {
            let found = row.len();
            return fail(
                format!("{place}[{r}]"),
                format!("expected {columns} numbers, found {found}"),
            );
        }
        let cells = row.iter().enumerate();
        cells.map(|(c, value)| check_integer(Some(value), &format!("{place}[{r}][{c}]"))).collect()
    };
    rows.iter().enumerate().map(read_row).collect()
}

fn read_legend(value: Option<&Value>, manifest: &Manifest) -> Checked<Legend> {
    let entries = check_object(value, "legend", None)?;
    if entries.is_empty() {
        return fail("legend", "has no entries");
    }
    let mut legend = Legend::new();
    for (key, entry) in entries {
        let place = format!("legend.{key}");
        let mut letters = key.chars();
        let (Some(letter), None) = (letters.next(), letters.next()) else {
            return fail(place, "expected a one-character key");
        };
        let entry = check_object(Some(entry), &place, Some(&["top", "wall", "slope"]))?;
        let find = |field: &str, kind: &str, numbers: &dyn Fn(&str) -> Option<usize>| {
            let place = format!("{place}.{field}");
            let name = check_string(entry.get(field), &place)?;
            numbers(name).ok_or_else(|| format!("{place}: unknown {kind} \"{name}\""))
        };
        let optional = |field: &str, kind: &str, numbers: &dyn Fn(&str) -> Option<usize>| {
            entry.get(field).map(|_| find(field, kind, numbers)).transpose()
        };
        let top = find("top", "tile", &|name| number_of(&manifest.tiles, name))?;
        let wall = optional("wall", "wall", &|name| number_of(&manifest.walls, name))?;
        let slope = optional("slope", "roof", &|name| number_of(&manifest.roofs, name))?;
        legend.insert(letter, LegendEntry { top, wall, slope });
    }
    Ok(legend)
}

struct Terrain {
    width: usize,
    depth: usize,
    tiles: Vec<usize>,
}

// Maps read like the screen in view N: the top row has the highest x, and z runs from
// left to right.
fn read_terrain(value: Option<&Value>, legend: &Legend) -> Checked<Terrain> {
    let terrain = check_object(value, "terrain", Some(&["tiles", "height"]))?;
    let rows = check_filled_array(terrain.get("tiles"), "terrain.tiles")?;
    let rows: Vec<Vec<char>> = rows
        .iter()
        .enumerate()
        .map(|(r, row)| {
            Ok(check_string(Some(row), &format!("terrain.tiles[{r}]"))?.chars().collect())
        })
        .collect::<Checked<_>>()?;
    let (width, depth) = (rows.len(), rows[0].len());

    let mut tiles = vec![0; width * depth];
    for (r, row) in rows.iter().enumerate() {
        if row.len() != depth {
            let found = row.len();
            return fail(
                format!("terrain.tiles[{r}]"),
                format!("expected {depth} letters, found {found}"),
            );
        }
        for (z, letter) in row.iter().enumerate() {
            let Some(entry) = legend.get(letter) else {
                return fail(
                    format!("terrain.tiles[{r}][{z}]"),
                    format!("unknown letter \"{letter}\""),
                );
            };
            tiles[z * width + (width - 1 - r)] = entry.top;
        }
    }

    if let Some(height) = terrain.get("height") {
        let rows = check_filled_array(Some(height), "terrain.height")?;
        if rows.len() != width {
            let found = rows.len();
            return fail("terrain.height", format!("expected {width} rows, found {found}"));
        }
        for (r, row) in check_number_rows(rows, "terrain.height", depth)?.iter().enumerate() {
            if let Some(z) = row.iter().position(|value| *value != 0) {
                return fail(
                    format!("terrain.height[{r}][{z}]"),
                    "raised ground is not supported yet",
                );
            }
        }
    }
    Ok(Terrain { width, depth, tiles })
}

// Check a map of slopes against the height map it goes with. Each slope is the way it
// rises, or None where the roof is flat.
fn read_slope_rows(
    value: &Value,
    place: &str,
    height: &[Vec<i64>],
    entry: &LegendEntry,
    letter: &str,
) -> Checked<Vec<Vec<Option<Face>>>> {
    let rows = check_filled_array(Some(value), place)?;
    if rows.len() != height.len() {
        return fail(place, format!("expected {} rows, found {}", height.len(), rows.len()));
    }
    let read_row = |(r, text): (usize, &Value)| {
        let place = format!("{place}[{r}]");
        let row: Vec<char> = check_string(Some(text), &place)?.chars().collect();
        if row.len() != height[r].len() {
            let (expected, found) = (height[r].len(), row.len());
            return fail(place, format!("expected {expected} characters, found {found}"));
        }
        let read_arrow = |(c, arrow): (usize, &char)| {
            let place = format!("{place}[{c}]");
            // Maps read like the screen in view N, so ^ is towards +x.
            let uphill = match arrow {
                '.' => return Ok(None),
                '^' => Face::PlusX,
                'v' => Face::MinusX,
                '>' => Face::PlusZ,
                '<' => Face::MinusZ,
                _ => {
                    return fail(place, format!("unknown slope \"{arrow}\" (use ^, v, <, > or .)"));
                }
            };
            if entry.slope.is_none() {
                return fail(place, format!("legend entry \"{letter}\" has no slope"));
            }
            if height[r][c] == 0 {
                return fail(place, "a slope needs a height above 0");
            }
            Ok(Some(uphill))
        };
        row.iter().enumerate().map(read_arrow).collect()
    };
    rows.iter().enumerate().map(read_row).collect()
}

// Collects every building's blocks and slopes, and which building fills each space.
#[derive(Default)]
struct Buildings {
    blocks: Vec<Block>,
    slopes: Vec<Slope>,
    owners: HashMap<(i64, i64, i64), String>,
}

impl Buildings {
    fn claim(&mut self, space: (i64, i64, i64), building: &str, at: &str) -> Checked<()> {
        if let Some(owner) = self.owners.get(&space) {
            return fail(at, format!("shares space with {owner}"));
        }
        self.owners.insert(space, building.into());
        Ok(())
    }

    fn add(
        &mut self,
        value: &Value,
        place: &str,
        legend: &Legend,
        terrain: &Terrain,
    ) -> Checked<()> {
        let fields = ["x", "y", "z", "block", "height", "slopes"];
        let building = check_object(Some(value), place, Some(&fields))?;
        let base_x = check_integer(building.get("x"), &format!("{place}.x"))?;
        let base_z = check_integer(building.get("z"), &format!("{place}.z"))?;
        let y = check_base(building.get("y"), &format!("{place}.y"))?;
        check_multiple(y, &format!("{place}.y"))?;

        let at_block = format!("{place}.block");
        let letter = check_string(building.get("block"), &at_block)?;
        let mut letters = letter.chars();
        let entry = match (letters.next(), letters.next()) {
            (Some(letter), None) => legend.get(&letter),
            _ => None,
        };
        let Some(entry) = entry else {
            return fail(at_block, format!("unknown letter \"{letter}\""));
        };
        let Some(wall) = entry.wall else {
            return fail(at_block, format!("legend entry \"{letter}\" has no wall"));
        };

        let at_height = format!("{place}.height");
        let rows = check_filled_array(building.get("height"), &at_height)?;
        let columns = check_filled_array(rows.first(), &format!("{at_height}[0]"))?.len();
        let height = check_number_rows(rows, &at_height, columns)?;
        if height.iter().flatten().all(|value| *value == 0) {
            return fail(at_height, "every height is 0");
        }
        let arrows = building
            .get("slopes")
            .map(|slopes| {
                read_slope_rows(slopes, &format!("{place}.slopes"), &height, entry, letter)
            })
            .transpose()?;

        let level_of = |pixels: i64| pixels / i64::from(WALL_HEIGHT);
        for (r, row) in height.iter().enumerate() {
            for (c, &value) in row.iter().enumerate() {
                let at = format!("{at_height}[{r}][{c}]");
                if value < 0 {
                    return fail(at, format!("expected 0 or more, found {value}"));
                }
                check_multiple(value, &at)?;
                if value == 0 {
                    continue;
                }
                let x = base_x.saturating_add((height.len() - 1 - r) as i64);
                let z = base_z.saturating_add(c as i64);
                let inside = |value: i64, size: usize| value >= 0 && value < size as i64;
                if !inside(x, terrain.width) || !inside(z, terrain.depth) {
                    return fail(at, format!("outside the map, at x {x}, z {z}"));
                }
                let (column_x, column_z) = (x as i32, z as i32);
                let top = level_of(y.saturating_add(value));
                for level in level_of(y)..top {
                    self.claim((x, z, level), place, &at)?;
                    let (level, roof) = (level as i32, entry.top);
                    self.blocks.push(Block { x: column_x, z: column_z, level, wall, roof });
                }
                let uphill = arrows.as_ref().and_then(|arrows| arrows[r][c]);
                if let (Some(uphill), Some(roof)) = (uphill, entry.slope) {
                    self.claim((x, z, top), place, &format!("{place}.slopes[{r}][{c}]"))?;
                    let (x, z, level) = (column_x, column_z, top as i32);
                    self.slopes.push(Slope { x, z, level, uphill, wall, roof });
                }
            }
        }
        Ok(())
    }
}

// Objects may overlap anything: the depth test decides what is seen.
fn read_object(
    value: &Value,
    place: &str,
    manifest: &Manifest,
    terrain: &Terrain,
) -> Checked<WorldObject> {
    let fields = ["sprite", "x", "y", "z", "facing", "player"];
    let object = check_object(Some(value), place, Some(&fields))?;
    let at_sprite = format!("{place}.sprite");
    let name = check_string(object.get("sprite"), &at_sprite)?;
    let Some(sprite) = number_of(&manifest.sprites, name) else {
        return fail(at_sprite, format!("unknown sprite \"{name}\""));
    };
    let x = check_number(object.get("x"), &format!("{place}.x"))?;
    let y = check_base(object.get("y"), &format!("{place}.y"))? as f64;
    let z = check_number(object.get("z"), &format!("{place}.z"))?;
    if x < 0.0 || x >= terrain.width as f64 || z < 0.0 || z >= terrain.depth as f64 {
        let (x, z) = (number_text(x), number_text(z));
        return fail(place, format!("feet are outside the map, at x {x}, z {z}"));
    }

    let at_facing = format!("{place}.facing");
    let facing = object.get("facing");
    let facing = match (&manifest.sprites[sprite].1.pictures, facing) {
        (Pictures::Any(_), None) => None,
        (Pictures::Any(_), Some(_)) => {
            return fail(at_facing, format!("\"{name}\" looks the same from every side"));
        }
        (Pictures::Facing { .. }, None) => {
            let because = format!("because \"{name}\" has eight pictures");
            return fail(at_facing, format!("expected a direction, {because}"));
        }
        (Pictures::Facing { .. }, Some(value)) => {
            match value.as_str().and_then(Compass::from_name) {
                Some(direction) => Some(direction),
                None => return fail(at_facing, format!("unknown direction {}", show(facing))),
            }
        }
    };
    Ok(WorldObject { sprite, x, y, z, facing, walked: None })
}

// Find the object marked as the player. The objects have been checked already.
fn read_player(
    values: &[Value],
    objects: &[WorldObject],
    manifest: &Manifest,
) -> Checked<Option<usize>> {
    let mut player = None;
    for (i, (value, object)) in values.iter().zip(objects).enumerate() {
        let Some(mark) = value.get("player") else { continue };
        let place = format!("objects[{i}].player");
        if *mark != Value::Bool(true) {
            return fail(place, format!("expected true, found {}", show(Some(mark))));
        }
        let (name, sprite) = &manifest.sprites[object.sprite];
        if matches!(sprite.pictures, Pictures::Any(_)) {
            return fail(place, format!("\"{name}\" can't be the player: it has only one picture"));
        }
        if let Some(other) = player {
            return fail(place, format!("objects[{other}] is already the player"));
        }
        player = Some(i);
    }
    Ok(player)
}

// An optional list: missing and null both mean none.
fn optional_array<'a>(world: &'a Fields, field: &str) -> Checked<&'a [Value]> {
    match world.get(field) {
        None | Some(Value::Null) => Ok(&[]),
        Some(Value::Array(array)) => Ok(array),
        Some(_) => fail(field, "expected an array"),
    }
}

impl World {
    /// Check a world file against its tileset. Fails on the first problem.
    pub fn parse(json: &Value, manifest: &Manifest) -> Result<World, String> {
        let world = check_object(Some(json), "world", None)?;
        let version = world.get("version");
        if version.and_then(Value::as_f64) != Some(1.0) {
            return fail("version", format!("expected 1, found {}", show(version)));
        }
        let fields = ["version", "name", "tileset", "legend", "terrain", "buildings", "objects"];
        if let Some(unknown) = json::unknown_field(world, &fields) {
            return Err(format!("unknown field \"{unknown}\""));
        }
        let name = check_string(world.get("name"), "name")?.to_owned();
        let tileset = check_string(world.get("tileset"), "tileset")?.to_owned();
        let legend = read_legend(world.get("legend"), manifest)?;
        let terrain = read_terrain(world.get("terrain"), &legend)?;

        let mut buildings = Buildings::default();
        for (i, building) in optional_array(world, "buildings")?.iter().enumerate() {
            buildings.add(building, &format!("buildings[{i}]"), &legend, &terrain)?;
        }
        let values = optional_array(world, "objects")?;
        let objects: Vec<WorldObject> = values
            .iter()
            .enumerate()
            .map(|(i, value)| read_object(value, &format!("objects[{i}]"), manifest, &terrain))
            .collect::<Checked<_>>()?;
        let player = read_player(values, &objects, manifest)?;
        Ok(World {
            name,
            tileset,
            width: terrain.width as i32,
            depth: terrain.depth as i32,
            tiles: terrain.tiles,
            blocks: buildings.blocks,
            slopes: buildings.slopes,
            objects,
            player,
        })
    }
}
