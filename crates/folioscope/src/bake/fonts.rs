// SPDX-License-Identifier: AGPL-3.0-or-later

//! Fonts given to the bake (docs/spec/bake.md): read for their family, weight and style, and
//! matched to what a text asks for. The system's fonts are left out, so a bake gives the same
//! result on every machine.

use std::sync::Arc;

use helpers4::font::{
    FontFace, FontRequest, FontStyle, font_count, is_italic, pick_closest, read_font_at,
    split_postscript, to_sfnt,
};
use helpers4::string::{Pattern, match_glob_ignore_case, parse_pattern};
use serde::{Deserialize, Serialize};
use skrifa::FontRef;

/// Whether `family` matches a rule: a glob (`SF Pro*`, case-insensitive) or `/regex/flags`.
fn pattern_matches(rule: &str, family: &str) -> bool {
    match parse_pattern(rule) {
        Pattern::Glob(glob) => match_glob_ignore_case(&glob, family),
        Pattern::RegExp { source, flags } => {
            compile(&source, &flags).is_ok_and(|regex| regex.is_match(family))
        }
        _ => false,
    }
}

/// A regular expression with JavaScript's `i`, `m` and `s` flags (the others change nothing
/// when matching a name once).
fn compile(source: &str, flags: &str) -> Result<regex_lite::Regex, regex_lite::Error> {
    regex_lite::RegexBuilder::new(source)
        .case_insensitive(flags.contains('i'))
        .multi_line(flags.contains('m'))
        .dot_matches_new_line(flags.contains('s'))
        .build()
}

/// Why a font, or a rule given with it, was refused.
#[derive(Debug, thiserror::Error)]
pub enum FontError {
    #[error("{0}: not a WOFF, WOFF2, TrueType or OpenType font")]
    Format(String),
    #[error("{0}: not a valid regular expression ({1})")]
    Pattern(String, String),
}

/// One face of a font file: a single font, or one of a collection.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Face {
    /// Typographic family (`name` ID 16), else the family (ID 1).
    pub family: String,
    /// PostScript name (ID 6), as Sketch names fonts (`Inter-Bold`); empty when absent.
    #[serde(skip_serializing_if = "String::is_empty")]
    pub postscript: String,
    /// Weights it covers: one, or the range of a variable font's `wght` axis.
    pub weight: [f32; 2],
    pub italic: bool,
    /// Where it came from: a path, or a name the caller gave.
    pub source: String,
    /// Index in a collection, 0 otherwise.
    #[serde(skip_serializing_if = "is_zero")]
    pub index: u32,
    /// Other family names this face answers to, case-insensitively: a name, a pattern with `*`
    /// (any run of characters) and `?` (one character) such as `SF Pro*`, or a `/regex/flags`.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub aliases: Vec<String>,
    /// The font as TrueType or OpenType (WOFF and WOFF2 decoded).
    #[serde(skip)]
    pub data: Arc<Vec<u8>>,
}

/// What the caller declares about a font file, completing or overriding what the file says of
/// itself: the `--family`, `--match`, `--weight` and `--italic` options of the command line, the
/// attributes of `<folioscope-font>` in the browser.
#[derive(Debug, Default, Clone, PartialEq, Deserialize)]
pub struct FontHints {
    /// A family name the font also answers to, besides its own.
    #[serde(default)]
    pub family: Option<String>,
    /// Family names or patterns it also answers to: it substitutes for them.
    #[serde(default, rename = "match")]
    pub matches: Vec<String>,
    /// The weight it is, instead of the one in the file.
    #[serde(default)]
    pub weight: Option<f32>,
    /// Whether it is italic, instead of what the file says.
    #[serde(default)]
    pub italic: Option<bool>,
}

#[allow(clippy::trivially_copy_pass_by_ref)] // serde's signature
fn is_zero(index: &u32) -> bool {
    *index == 0
}

impl Face {
    /// The face as `skrifa` reads it; `None` when `skrifa` cannot open its bytes.
    #[must_use]
    pub fn font(&self) -> Option<FontRef<'_>> {
        FontRef::from_index(&self.data, self.index).ok()
    }

    /// Whether the face is the one for `family`: its own family, or one of its aliases.
    fn answers(&self, family: &str) -> bool {
        self.family.eq_ignore_ascii_case(family)
            || self
                .aliases
                .iter()
                .any(|alias| pattern_matches(alias, family))
    }

    /// The face as helpers4 matches it.
    fn css(&self) -> FontFace {
        let style = if self.italic {
            FontStyle::Italic
        } else {
            FontStyle::Normal
        };
        FontFace::variable(self.weight[0].into(), self.weight[1].into(), style)
    }
}

/// The face among `faces` that CSS font matching picks for a weight and a style.
fn closest<'a>(faces: &[&'a Face], weight: f32, italic: bool) -> Option<&'a Face> {
    let css: Vec<FontFace> = faces.iter().map(|face| face.css()).collect();
    let style = if italic {
        FontStyle::Italic
    } else {
        FontStyle::Normal
    };
    pick_closest(&css, FontRequest::new(weight.into(), style)).map(|index| faces[index])
}

/// The fonts a bake may use.
#[derive(Debug, Default, Clone)]
pub struct FontLibrary {
    faces: Vec<Face>,
}

impl FontLibrary {
    /// Adds every face of a font file; returns how many.
    ///
    /// # Errors
    ///
    /// Fails when `bytes` are not a font this library reads.
    pub fn add(&mut self, source: &str, bytes: &[u8]) -> Result<usize, FontError> {
        self.add_with(source, bytes, &FontHints::default())
    }

    /// Like [`FontLibrary::add`], with what the caller says about the font: the family names it
    /// answers to, and its weight and style when the file says otherwise or nothing.
    ///
    /// # Errors
    ///
    /// Fails when `bytes` are not a font this library reads.
    pub fn add_with(
        &mut self,
        source: &str,
        bytes: &[u8],
        hints: &FontHints,
    ) -> Result<usize, FontError> {
        let error = || FontError::Format(source.to_owned());
        // A `/regex/flags` rule must compile, so a mistake shows when the font is given.
        for pattern in &hints.matches {
            if let Pattern::RegExp {
                source: regex,
                flags,
            } = parse_pattern(pattern)
            {
                compile(&regex, &flags)
                    .map_err(|e| FontError::Pattern(pattern.clone(), e.to_string()))?;
            }
        }
        // WOFF2 needs a Brotli decoder, which helpers4 does not have: `wuff` opens it. A WOFF is
        // rebuilt as an sfnt by helpers4, and a TrueType or OpenType file is kept as it is.
        let data = Arc::new(if bytes.starts_with(b"wOF2") {
            wuff::decompress_woff2(bytes).map_err(|_| error())?
        } else {
            to_sfnt(bytes).map_err(|_| error())?.into_owned()
        });
        let before = self.faces.len();
        for index in 0..font_count(&data).map_err(|_| error())? {
            // A face without a name table or a family is skipped; the other faces of its
            // collection are still added.
            let Ok(info) = read_font_at(&data, index) else {
                continue;
            };
            let weight = info
                .weight_range
                .map_or([info.weight; 2], |(min, max)| [min, max])
                .map(narrow);
            self.faces.push(Face {
                family: info.family,
                postscript: info.postscript_name.unwrap_or_default(),
                weight: hints.weight.map_or(weight, |w| [w, w]),
                italic: hints.italic.unwrap_or(info.italic),
                source: source.to_owned(),
                index: u32::try_from(index).map_err(|_| error())?,
                aliases: hints.family.iter().chain(&hints.matches).cloned().collect(),
                data: Arc::clone(&data),
            });
        }
        if self.faces.len() == before {
            return Err(error());
        }
        Ok(self.faces.len() - before)
    }

    /// Every face added, in the order given.
    #[must_use]
    pub fn faces(&self) -> &[Face] {
        &self.faces
    }

    /// The face for `family` (case-insensitive) closest to `weight` and `italic`, as CSS font
    /// matching picks it: the style first, then the weight.
    #[must_use]
    pub fn resolve(&self, family: &str, weight: f32, italic: bool) -> Option<&Face> {
        let candidates: Vec<&Face> = self.faces.iter().filter(|f| f.answers(family)).collect();
        closest(&candidates, weight, italic)
    }
}

impl FontLibrary {
    /// The face a PostScript name designates (`NeutrifPro-SemiBold`): the face of that name,
    /// else the closest face of the family before the dash (spaces ignored), at the weight and
    /// style its suffix says. A variable font's instances have no name of their own.
    #[must_use]
    pub fn resolve_postscript(&self, name: &str) -> Option<&Face> {
        if let Some(face) = self
            .faces
            .iter()
            .find(|f| f.postscript.eq_ignore_ascii_case(name))
        {
            return Some(face);
        }
        let (family_name, style) = split_postscript(name);
        let squeeze = |s: &str| s.replace(' ', "").to_ascii_lowercase();
        let family = squeeze(family_name);
        let candidates: Vec<&Face> = self
            .faces
            .iter()
            .filter(|f| {
                // PostScript names have no spaces: compare the aliases without theirs too.
                squeeze(&f.family) == family
                    || f.aliases.iter().any(|alias| match parse_pattern(alias) {
                        // A regex cannot be squeezed as a glob is: it is tried on the family as
                        // the PostScript name writes it, then on the squeezed one.
                        Pattern::RegExp { .. } => {
                            pattern_matches(alias, family_name) || pattern_matches(alias, &family)
                        }
                        Pattern::Glob(glob) => match_glob_ignore_case(&squeeze(&glob), &family),
                        _ => false,
                    })
            })
            .collect();
        closest(&candidates, weight_of_style(style), is_italic(style))
    }
}

#[allow(clippy::cast_possible_truncation)] // font weights go from 1 to 1000
fn narrow(weight: f64) -> f32 {
    weight as f32
}

/// Weight of a style name as design tools write it ("Semi Bold Italic" → 600).
#[must_use]
#[allow(clippy::cast_possible_truncation)] // named weights go from 100 to 950
pub fn weight_of_style(style: &str) -> f32 {
    helpers4::font::weight_of_style(style) as f32
}

#[cfg(test)]
mod tests {
    use super::*;

    fn inter(ext: &str) -> Vec<u8> {
        let path = format!(
            "{}/../../fixtures/fonts/Inter-Latin.{ext}",
            env!("CARGO_MANIFEST_DIR")
        );
        std::fs::read(&path).unwrap_or_else(|e| panic!("{path}: {e}"))
    }

    #[test]
    fn reads_a_variable_font_and_its_woff() {
        let mut library = FontLibrary::default();
        assert_eq!(library.add("Inter-Latin.ttf", &inter("ttf")).unwrap(), 1);
        assert_eq!(library.add("Inter-Latin.woff", &inter("woff")).unwrap(), 1);
        for face in library.faces() {
            assert_eq!(face.family, "Inter");
            assert_eq!(face.weight, [100.0, 900.0]);
            assert!(!face.italic);
        }
        assert!(library.add("not.ttf", b"nope").is_err());
    }

    #[test]
    fn matches_family_style_then_weight() {
        let mut library = FontLibrary::default();
        library.add("Inter-Latin.ttf", &inter("ttf")).unwrap();
        assert!(library.resolve("inter", 650.0, false).is_some());
        // No italic face: the upright one stands in, as in CSS.
        assert!(library.resolve("Inter", 400.0, true).is_some());
        assert!(library.resolve("Roboto", 400.0, false).is_none());
    }

    #[test]
    fn finds_a_face_by_postscript_name() {
        let mut library = FontLibrary::default();
        library.add("Inter-Latin.ttf", &inter("ttf")).unwrap();
        // The variable font is named for its default instance; a bold name falls back to it.
        assert!(library.resolve_postscript("Inter-Bold").is_some());
        assert!(library.resolve_postscript("Montserrat-Bold").is_none());
    }

    #[test]
    fn a_font_answers_to_the_names_it_is_given() {
        let mut library = FontLibrary::default();
        let hints = FontHints {
            family: Some("Brand".into()),
            matches: vec!["SF Pro*".into()],
            weight: Some(500.0),
            italic: Some(true),
        };
        library
            .add_with("Inter-Latin.ttf", &inter("ttf"), &hints)
            .unwrap();
        for name in ["Inter", "brand", "SF Pro Display"] {
            assert!(library.resolve(name, 400.0, false).is_some(), "{name}");
        }
        assert!(library.resolve("Helvetica", 400.0, false).is_none());
        // Substitutes by name, for Sketch's PostScript names too.
        assert!(library.resolve_postscript("Brand-Bold").is_some());
        assert!(library.resolve_postscript("SFProText-Regular").is_some());
        assert!(library.resolve_postscript("Helvetica-Bold").is_none());
        let face = &library.faces()[0];
        assert_eq!((face.weight, face.italic), ([500.0, 500.0], true));
    }

    #[test]
    fn a_font_answers_to_regular_expressions() {
        let mut library = FontLibrary::default();
        let hints = FontHints {
            matches: vec!["/^Helvetica( Neue)?$/i".into()],
            ..FontHints::default()
        };
        library
            .add_with("Inter-Latin.ttf", &inter("ttf"), &hints)
            .unwrap();
        for name in ["Helvetica", "helvetica neue"] {
            assert!(library.resolve(name, 400.0, false).is_some(), "{name}");
        }
        assert!(library.resolve("Helvetica Now", 400.0, false).is_none());
        assert!(library.resolve_postscript("Helvetica-Bold").is_some());
        // A regular expression that does not compile is refused when the font is given.
        let wrong = FontHints {
            matches: vec!["/(unclosed/".into()],
            ..FontHints::default()
        };
        assert!(matches!(
            FontLibrary::default().add_with("Inter-Latin.ttf", &inter("ttf"), &wrong),
            Err(FontError::Pattern(..))
        ));
    }

    #[test]
    fn weights_from_style_names() {
        assert_eq!(weight_of_style("Semi Bold Italic"), 600.0);
        assert_eq!(weight_of_style("ExtraBold"), 800.0);
        assert_eq!(weight_of_style("Regular"), 400.0);
        assert_eq!(weight_of_style("Light"), 300.0);
    }
}
