// SPDX-License-Identifier: AGPL-3.0-or-later

//! Reader for `.fig` files: a ZIP archive whose `canvas.fig` entry holds a Kiwi schema and a
//! Kiwi message with every node of the document. See `docs/format-figma.md`.

pub mod instance;
pub mod ir;
pub mod prototype;
pub mod tree;

use std::collections::HashMap;
use std::io::{Cursor, Read};

use helpers4::bytes::{Endian, read_u32};

use crate::kiwi::{FieldType, Kind, KiwiError, Schema, Value};

/// The bytes a zstd frame starts with.
const ZSTD_MAGIC: [u8; 4] = [0x28, 0xb5, 0x2f, 0xfd];
/// `canvas.fig` opens with eight ASCII characters naming the kind of file: `fig-kiwi`.
const PRELUDE_LEN: usize = 8;

/// Why a `.fig` could not be decoded.
#[derive(Debug, thiserror::Error)]
pub enum FigError {
    #[error("not a ZIP archive: {0}")]
    Zip(#[from] zip::result::ZipError),
    #[error("cannot read the archive: {0}")]
    Io(#[from] std::io::Error),
    #[error("canvas.fig is truncated")]
    Truncated,
    #[error("unknown prelude {0:?}")]
    Prelude(String),
    #[error("canvas.fig has {0} chunk(s), expected at least 2")]
    MissingChunks(usize),
    #[error("cannot decompress chunk {chunk}: {reason}")]
    Decompress { chunk: usize, reason: String },
    #[error("the schema of canvas.fig has a struct that holds no data: {0:?}")]
    EmptyStruct(String),
    #[error(transparent)]
    Kiwi(#[from] KiwiError),
}

/// A decoded `.fig` file, before any interpretation of its nodes.
#[derive(Debug)]
pub struct FigFile {
    /// `fig-kiwi` for design files; `fig-jam.` and `fig-deck` for `FigJam` and slides.
    pub prelude: String,
    pub version: u32,
    pub schema: Schema,
    /// The root `Message`, whose `nodeChanges` array lists every node.
    pub message: Value,
    /// `images/<sha1>` entries of the archive, by hex SHA-1.
    pub images: HashMap<String, Vec<u8>>,
}

/// Decodes a `.fig` archive.
///
/// # Errors
///
/// Fails when the archive has no `canvas.fig`, when a chunk cannot be decompressed, or when the
/// message does not match the schema embedded in the file.
pub fn decode(archive: &[u8]) -> Result<FigFile, FigError> {
    let mut zip = zip::ZipArchive::new(Cursor::new(archive))?;
    let mut canvas = Vec::new();
    zip.by_name("canvas.fig")?.read_to_end(&mut canvas)?;
    let mut file = decode_canvas(&canvas)?;
    for i in 0..zip.len() {
        let mut entry = zip.by_index(i)?;
        let name = entry.name()?.into_owned();
        if let Some(hash) = name.strip_prefix("images/")
            && !hash.is_empty()
        {
            let hash = hash.to_owned();
            let mut bytes = Vec::new();
            entry.read_to_end(&mut bytes)?;
            file.images.insert(hash, bytes);
        }
    }
    Ok(file)
}

/// Decodes the `canvas.fig` entry of a `.fig` archive: the prelude, a little-endian `u32`
/// version, then chunks, each a `u32` length followed by that many compressed bytes. The first
/// chunk is the Kiwi schema, the second the message it describes; later chunks are not read.
///
/// # Errors
///
/// See [`decode`].
pub fn decode_canvas(canvas: &[u8]) -> Result<FigFile, FigError> {
    let prelude = canvas.get(..PRELUDE_LEN).ok_or(FigError::Truncated)?;
    let prelude = String::from_utf8_lossy(prelude).into_owned();
    if !prelude.starts_with("fig-") {
        return Err(FigError::Prelude(prelude));
    }
    let version = read_u32(canvas, PRELUDE_LEN, Endian::Little).ok_or(FigError::Truncated)?;

    let mut chunks = Vec::new();
    let mut offset = PRELUDE_LEN + 4;
    while offset < canvas.len() {
        let len = read_u32(canvas, offset, Endian::Little).ok_or(FigError::Truncated)? as usize;
        let start = offset + 4;
        // Checked: on a 32-bit target (WebAssembly) a length near `u32::MAX` would wrap around.
        let end = start.checked_add(len).ok_or(FigError::Truncated)?;
        chunks.push(canvas.get(start..end).ok_or(FigError::Truncated)?);
        offset = end;
    }
    if chunks.len() < 2 {
        return Err(FigError::MissingChunks(chunks.len()));
    }

    let schema = Schema::parse(&decompress(0, chunks[0])?)?;
    if let Some(name) = empty_struct(&schema) {
        return Err(FigError::EmptyStruct(name));
    }
    let message = schema.decode(&decompress(1, chunks[1])?, "Message")?;
    Ok(FigFile {
        prelude,
        version,
        schema,
        message,
        images: HashMap::new(),
    })
}

/// The name of a struct of the schema whose values take no byte of the message, if there is one:
/// a struct with no field, or with only such structs as fields.
///
/// The schema comes from the file, and the message is decoded as the schema says. Every other
/// value takes at least a byte, so a message cannot describe more values than it has bytes; a
/// struct that takes none breaks that bound, and a few bytes could then ask for an array of four
/// billion of them. Figma's own schemas have no such struct, so a file with one is refused.
fn empty_struct(schema: &Schema) -> Option<String> {
    let definitions = &schema.definitions;
    let mut empty = vec![false; definitions.len()];
    // To a fixed point: a struct is empty once every struct it is made of is known to be.
    loop {
        let found = definitions
            .iter()
            .enumerate()
            .position(|(index, definition)| {
                !empty[index]
                    && definition.kind == Kind::Struct
                    && definition.fields.iter().all(|field| {
                        !field.is_array
                            && matches!(field.field_type, Some(FieldType::Definition(of))
                            if empty.get(of) == Some(&true))
                    })
            });
        match found {
            Some(index) => empty[index] = true,
            None => break,
        }
    }
    let index = empty.iter().position(|&is_empty| is_empty)?;
    Some(definitions[index].name.to_string())
}

/// Chunks are zstd-compressed in current files and raw-deflated in older ones.
fn decompress(chunk: usize, data: &[u8]) -> Result<Vec<u8>, FigError> {
    let error = |reason: String| FigError::Decompress { chunk, reason };
    if data.starts_with(&ZSTD_MAGIC) {
        let mut out = Vec::new();
        ruzstd::decoding::StreamingDecoder::new(data)
            .map_err(|e| error(e.to_string()))?
            .read_to_end(&mut out)
            .map_err(|e| error(e.to_string()))?;
        Ok(out)
    } else {
        let mut out = Vec::new();
        flate2::read::DeflateDecoder::new(data)
            .read_to_end(&mut out)
            .map_err(|e| error(e.to_string()))?;
        Ok(out)
    }
}
