//! Pixel helpers for reading pictures back: images, their hash and what differs.

use std::io::Cursor;

/// An RGBA picture, 4 bytes a pixel, row by row from the top left.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Image {
    pub width: u32,
    pub height: u32,
    pub data: Vec<u8>,
}

impl Image {
    pub fn pixel(&self, x: u32, y: u32) -> [u8; 4] {
        let at = ((y * self.width + x) * 4) as usize;
        [self.data[at], self.data[at + 1], self.data[at + 2], self.data[at + 3]]
    }

    /// Cut a rectangle out. It must lie inside the picture.
    pub fn crop(&self, left: u32, top: u32, width: u32, height: u32) -> Image {
        assert!(left + width <= self.width && top + height <= self.height, "crop is outside");
        let mut data = Vec::with_capacity((width * height * 4) as usize);
        for y in top..top + height {
            let start = ((y * self.width + left) * 4) as usize;
            data.extend_from_slice(&self.data[start..start + (width * 4) as usize]);
        }
        Image { width, height, data }
    }

    /// Read a PNG, whatever its colour type, as 8-bit RGBA.
    pub fn from_png(bytes: &[u8]) -> Result<Image, String> {
        let mut decoder = png::Decoder::new(Cursor::new(bytes));
        decoder.set_transformations(png::Transformations::ALPHA | png::Transformations::STRIP_16);
        let mut reader = decoder.read_info().map_err(|error| error.to_string())?;
        let size = reader.output_buffer_size().ok_or("the picture is too large")?;
        let mut data = vec![0; size];
        let info = reader.next_frame(&mut data).map_err(|error| error.to_string())?;
        data.truncate(info.buffer_size());
        let data = match info.color_type {
            png::ColorType::Rgba => data,
            png::ColorType::GrayscaleAlpha => data
                .as_chunks()
                .0
                .iter()
                .flat_map(|[grey, alpha]| [*grey, *grey, *grey, *alpha])
                .collect(),
            other => return Err(format!("unexpected colour type {other:?}")),
        };
        Ok(Image { width: info.width, height: info.height, data })
    }

    pub fn to_png(&self) -> Result<Vec<u8>, String> {
        let mut out = Vec::new();
        let mut encoder = png::Encoder::new(&mut out, self.width, self.height);
        encoder.set_color(png::ColorType::Rgba);
        encoder.set_depth(png::BitDepth::Eight);
        let mut writer = encoder.write_header().map_err(|error| error.to_string())?;
        writer.write_image_data(&self.data).map_err(|error| error.to_string())?;
        writer.finish().map_err(|error| error.to_string())?;
        Ok(out)
    }

    /// The fingerprint used in `references/`: see [`hash`].
    pub fn hash(&self) -> String {
        hash(&self.data)
    }

    /// Where two pictures of the same size differ in colour, in row order. Alpha
    /// isn't part of the picture.
    pub fn differing(&self, other: &Image) -> Vec<(u32, u32)> {
        assert_eq!((self.width, self.height), (other.width, other.height), "sizes differ");
        let pairs = self.data.as_chunks::<4>().0.iter().zip(other.data.as_chunks::<4>().0);
        pairs
            .enumerate()
            .filter(|(_, (a, b))| a[..3] != b[..3])
            .map(|(i, _)| (i as u32 % self.width, i as u32 / self.width))
            .collect()
    }
}

/// 32-bit FNV-1a as eight hexadecimal digits. A cheap digest that depends on the
/// order, so a picture shifted by one texel can't pass as the same.
pub fn hash(bytes: &[u8]) -> String {
    let digest = bytes
        .iter()
        .fold(0x811c_9dc5_u32, |h, byte| (h ^ u32::from(*byte)).wrapping_mul(0x0100_0193));
    format!("{digest:08x}")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn hash_matches_the_published_example() {
        assert_eq!(hash(b"foobar"), "bf9cf968");
        assert_eq!(hash(b""), "811c9dc5");
    }

    fn picture() -> Image {
        Image { width: 3, height: 2, data: (0..24).collect() }
    }

    #[test]
    fn png_round_trips() {
        let picture = picture();
        assert_eq!(Image::from_png(&picture.to_png().unwrap()).unwrap(), picture);
        assert!(Image::from_png(b"not a png").is_err());
    }

    #[test]
    fn crop_takes_the_right_pixels() {
        let cut = picture().crop(1, 1, 2, 1);
        assert_eq!(cut.data, (16..24).collect::<Vec<u8>>());
        assert_eq!(cut.pixel(1, 0), [20, 21, 22, 23]);
    }

    #[test]
    fn differing_ignores_alpha() {
        let mut other = picture();
        other.data[3] = 99;
        assert!(picture().differing(&other).is_empty());
        other.data[17] = 99;
        assert_eq!(picture().differing(&other), [(1, 1)]);
    }
}
