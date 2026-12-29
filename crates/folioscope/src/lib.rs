// SPDX-License-Identifier: AGPL-3.0-or-later

#![doc = include_str!("../README.md")]

#[cfg(feature = "bake")]
pub mod bake;
pub mod families;
pub mod figma;
pub mod ir;
/// The Kiwi decoder `.fig` files are read with, from helpers4.
pub use helpers4::kiwi;
pub mod penpot;
pub mod sketch;
pub mod summary;
pub mod xd;

use std::io::{Cursor, Read};

/// How deep a node may sit under its page; what is deeper is left out. A `.fig` and a `.penpot`
/// store their nodes as a flat list that names parents or children, and the walks over the tree
/// built from it are recursive: a file must not be able to make them run out of stack. The JSON
/// trees of `.sketch` and `.xd` are bounded by the JSON parser, which refuses deeper nesting.
pub(crate) const MAX_DEPTH: usize = 64;

/// How deep a walk goes once it also enters instances (`.fig`) and symbols (`.sketch`): an
/// instance holds no node of its own, so a walk continues in its component, which may hold
/// instances of other components. A thousand components, each holding an instance of the next,
/// would take a walk a thousand trees down. What is deeper than this is left out.
pub(crate) const MAX_WALK_DEPTH: usize = 128;

/// Version of the IR schema, written into every baked `.folio` so players can refuse
/// incompatible files.
pub const IR_VERSION: u32 = 1;

/// A design file format, as [`detect`] recognizes it.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Format {
    Fig,
    Sketch,
    Xd,
    Penpot,
}

/// Why a design file could not be read: an unknown format, or the error of its importer.
#[derive(Debug, thiserror::Error)]
pub enum Error {
    #[error("not a .fig, .sketch, .xd or .penpot file")]
    UnknownFormat,
    #[error(transparent)]
    Fig(#[from] figma::FigError),
    #[error(transparent)]
    Sketch(#[from] sketch::SketchError),
    #[error(transparent)]
    Xd(#[from] xd::XdError),
    #[error(transparent)]
    Penpot(#[from] penpot::PenpotError),
}

/// Detects the format from the archive's contents, never from a file name: all four formats are
/// ZIP archives, told apart by an entry only one of them has.
#[must_use]
pub fn detect(archive: &[u8]) -> Option<Format> {
    let mut zip = zip::ZipArchive::new(Cursor::new(archive)).ok()?;
    let names: Vec<String> = zip
        .file_names()
        .filter_map(|name| name.ok().map(std::borrow::Cow::into_owned))
        .collect();
    let has = |name: &str| names.iter().any(|n| n == name);
    if has("canvas.fig") {
        return Some(Format::Fig);
    }
    if has("document.json") {
        return Some(Format::Sketch);
    }
    if has("mimetype") {
        let mut mimetype = String::new();
        zip.by_name("mimetype")
            .ok()?
            .read_to_string(&mut mimetype)
            .ok()?;
        if mimetype.contains("application/vnd.adobe.sparkler.project+dcxucf") {
            return Some(Format::Xd);
        }
    }
    if has("manifest.json") && names.iter().any(|n| n.starts_with("files/")) {
        return Some(Format::Penpot);
    }
    None
}

/// Decodes any supported design file and summarizes its prototype.
///
/// # Errors
///
/// Fails on an unknown or not yet supported format, or when the file cannot be decoded.
pub fn summarize(archive: &[u8]) -> Result<summary::Summary, Error> {
    match detect(archive).ok_or(Error::UnknownFormat)? {
        Format::Fig => Ok(figma::prototype::summarize(&figma::decode(archive)?)),
        Format::Sketch => Ok(sketch::summarize(&sketch::decode(archive)?)),
        Format::Xd => Ok(xd::summarize(&xd::decode(archive)?)),
        Format::Penpot => Ok(penpot::summarize(&penpot::decode(archive)?)),
    }
}
