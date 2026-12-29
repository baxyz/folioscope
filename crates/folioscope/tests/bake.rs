// SPDX-License-Identifier: AGPL-3.0-or-later

//! The `.folio` writer: what a bake writes, on fixtures and on documents built here (`flat`).

use folioscope::bake::folio::{BakeOptions, bake_fig};
use folioscope::figma::decode;

#[test]
fn navigation_bakes_to_a_folio_folder() {
    let input = format!(
        "{}/../../fixtures/figma/navigation.fig",
        env!("CARGO_MANIFEST_DIR")
    );
    let out = std::env::temp_dir().join(format!("folioscope-bake-{}", std::process::id()));
    let file = decode(&std::fs::read(input).unwrap()).unwrap();

    let report = bake_fig(&file, &out, &BakeOptions::default()).unwrap();
    // Two flat screens: each one SVG file, lighter than its images (docs/spec/bake.md).
    assert_eq!((report.frames, report.layers, report.svg_layers), (2, 2, 2));

    let index: serde_json::Value =
        serde_json::from_slice(&std::fs::read(out.join("index.json")).unwrap()).unwrap();
    assert_eq!(index["folio"], 1);
    assert_eq!(index["irVersion"], folioscope::IR_VERSION);
    let home = &index["pages"][0]["frames"][0];
    assert_eq!(home["name"], "Home");
    let layer = home["layers"][0]["src"].as_str().unwrap();
    assert_eq!(home["layers"][0]["format"], "svg");
    assert!(out.join(format!("layers/{layer}.svg")).is_file());
    assert!(out.join("poster.webp").is_file());

    // Without SVG, a flat screen is lossless WebP: AVIF is only tried on large, photo-like
    // layers.
    let raster = out.join("raster");
    let options = BakeOptions {
        svg: false,
        ..BakeOptions::default()
    };
    let report = bake_fig(&file, &raster, &options).unwrap();
    assert_eq!((report.layers, report.svg_layers), (4, 0));
    let index: serde_json::Value =
        serde_json::from_slice(&std::fs::read(raster.join("index.json")).unwrap()).unwrap();
    let home = &index["pages"][0]["frames"][0];
    let layer = home["layers"][0]["src"].as_str().unwrap();
    assert_eq!(home["layers"][0]["format"], "webp");
    for density in [1, 2] {
        assert!(
            raster
                .join(format!("layers/{layer}@{density}x.webp"))
                .is_file()
        );
    }

    // Layers are named by content: baking again changes nothing.
    let again = out.join("again");
    bake_fig(&file, &again, &BakeOptions::default()).unwrap();
    assert_eq!(
        std::fs::read(out.join("index.json")).unwrap(),
        std::fs::read(again.join("index.json")).unwrap()
    );
    std::fs::remove_dir_all(&out).unwrap();
}

/// A `.fig` stores the layout of the variant an instance shows only: another variant is laid
/// out again for the instance's overrides. The chip's label is overridden with a longer one; its
/// selected variant (a check before the label, 84 px wide in the component) hugs it.
#[test]
fn another_variant_is_laid_out_again_for_the_overrides() {
    use folioscope::bake::folio::bake_file_into;
    use folioscope::bake::fonts::FontLibrary;

    let root = env!("CARGO_MANIFEST_DIR");
    let fig = std::fs::read(format!("{root}/../../fixtures/figma/components.fig")).unwrap();
    let inter = std::fs::read(format!("{root}/../../fixtures/fonts/Inter-Latin.ttf")).unwrap();

    // The selected state of the Filter chip: its bounds and its variant's hotspot.
    let bake = |with_inter: bool| {
        let mut fonts = FontLibrary::default();
        if with_inter {
            fonts.add("Inter-Latin.ttf", &inter).unwrap();
        }
        let options = BakeOptions {
            fonts,
            ..BakeOptions::default()
        };
        let mut index = serde_json::Value::Null;
        let report = bake_file_into(&fig, &options, &mut |path, bytes| {
            if path == "index.json" {
                index = serde_json::from_slice(bytes).unwrap();
            }
            Ok(())
        })
        .unwrap();
        let chip = index["pages"][0]["frames"][0]["components"]
            .as_array()
            .unwrap()
            .iter()
            .find(|c| c["name"] == "Filter")
            .unwrap()
            .clone();
        let selected = chip["states"][1].clone();
        assert_eq!(selected["name"], "Selected=true");
        (report.missing_fonts, selected)
    };

    // Without the font, the variant keeps its size, and the label is reported.
    let (missing, kept) = bake(false);
    assert!(missing.contains("Inter Regular"), "{missing:?}");
    assert_eq!(kept["bounds"]["width"], 84.0);

    // With it: the label measured (the shown chip is 192 px wide, with 16 px on each side), the
    // chip wider than the one shown by its check and a gap (14 px), its hotspot as wide as it.
    let (missing, fitted) = bake(true);
    assert!(missing.is_empty(), "{missing:?}");
    let width = fitted["bounds"]["width"].as_f64().unwrap();
    assert!((width - 206.0).abs() < 1.0, "{width}");
    assert_eq!(
        fitted["layer"]["bounds"]["width"],
        fitted["bounds"]["width"]
    );
    assert_eq!(
        fitted["hotspots"][0]["bounds"]["width"],
        fitted["bounds"]["width"]
    );
}

/// A `.sketch` stores no glyphs: its text is drawn with the fonts given, matched by name.
#[test]
fn sketch_text_needs_its_fonts() {
    use folioscope::bake::folio::bake_file_into;
    use folioscope::bake::fonts::{FontHints, FontLibrary};

    let root = env!("CARGO_MANIFEST_DIR");
    let sketch = std::fs::read(format!("{root}/../../fixtures/sketch/text.sketch")).unwrap();
    let inter = std::fs::read(format!("{root}/../../fixtures/fonts/Inter-Latin.ttf")).unwrap();

    // Bakes with `hints` for the one font, and returns the missing fonts and the first layer.
    let bake = |hints: Option<FontHints>| {
        let mut fonts = FontLibrary::default();
        if let Some(hints) = hints {
            fonts.add_with("Inter-Latin.ttf", &inter, &hints).unwrap();
        }
        // Raster layers, to compare the pixels.
        let options = BakeOptions {
            fonts,
            svg: false,
            ..BakeOptions::default()
        };
        let mut layer = Vec::new();
        let report = bake_file_into(&sketch, &options, &mut |path, bytes| {
            if path.ends_with("@1x.webp") {
                layer = bytes.to_vec();
            }
            Ok(())
        })
        .unwrap();
        (report.missing_fonts.into_iter().collect::<Vec<_>>(), layer)
    };

    let (nothing, blank) = bake(None);
    assert_eq!(nothing, ["Brand-Bold", "Inter-Regular"]);

    // Inter alone gives the first text; the brand font stays missing.
    let (brand_missing, with_inter) = bake(Some(FontHints::default()));
    assert_eq!(brand_missing, ["Brand-Bold"]);
    assert_ne!(with_inter, blank, "the text is drawn");

    // Inter standing in for the brand font, by name, or by pattern: nothing is missing, and
    // there is more text to draw.
    for hints in [
        FontHints {
            family: Some("Brand".into()),
            ..FontHints::default()
        },
        FontHints {
            matches: vec!["Br?nd*".into()],
            ..FontHints::default()
        },
    ] {
        let (none, both) = bake(Some(hints));
        assert!(none.is_empty(), "{none:?}");
        assert_ne!(both, with_inter, "the second text is drawn too");
    }
}

/// An `.xd` stores no glyphs either: its text is laid out where XD put it, with the fonts given.
#[test]
fn xd_text_needs_its_fonts() {
    use folioscope::bake::folio::bake_file_into;
    use folioscope::bake::fonts::FontLibrary;

    let root = env!("CARGO_MANIFEST_DIR");
    let xd = std::fs::read(format!("{root}/../../fixtures/xd/text.xd")).unwrap();
    let inter = std::fs::read(format!("{root}/../../fixtures/fonts/Inter-Latin.ttf")).unwrap();

    let bake = |fonts: FontLibrary| {
        // Raster layers, to compare the pixels.
        let options = BakeOptions {
            fonts,
            svg: false,
            ..BakeOptions::default()
        };
        let mut layer = Vec::new();
        let report = bake_file_into(&xd, &options, &mut |path, bytes| {
            if path.ends_with("@1x.webp") {
                layer = bytes.to_vec();
            }
            Ok(())
        })
        .unwrap();
        (report.missing_fonts.into_iter().collect::<Vec<_>>(), layer)
    };

    let (missing, blank) = bake(FontLibrary::default());
    assert_eq!(missing, ["Inter Regular"]);

    let mut fonts = FontLibrary::default();
    fonts.add("Inter-Latin.ttf", &inter).unwrap();
    let (missing, drawn) = bake(fonts);
    assert!(missing.is_empty(), "{missing:?}");
    assert_ne!(drawn, blank, "the text is drawn");
}

/// Draws every frame as a flat white rectangle, to test the bake without a design file.
mod flat {
    use folioscope::bake::draw::Draw;
    use folioscope::bake::folio::BakeError;
    use folioscope::ir::{
        Component, ComponentState, Document, Flow, Frame, Page, Rect, SourceFormat,
    };
    use std::collections::BTreeSet;

    pub struct Flat;

    impl Draw for Flat {
        fn frame(&mut self, frame: &Frame) -> Option<String> {
            let (w, h) = (frame.bounds.width, frame.bounds.height);
            Some(format!(
                r##"<svg xmlns="http://www.w3.org/2000/svg" width="{w}" height="{h}"><rect width="{w}" height="{h}" fill="#fff"/></svg>"##
            ))
        }

        fn layers(
            &mut self,
            frame: &Frame,
            whole: &str,
        ) -> Result<Vec<(String, Rect, bool)>, BakeError> {
            Ok(vec![(whole.to_owned(), frame.bounds, false)])
        }

        fn state(&mut self, _: &Component, state: &ComponentState) -> Option<String> {
            let (w, h) = (state.bounds.width, state.bounds.height);
            Some(format!(
                r#"<svg xmlns="http://www.w3.org/2000/svg" width="{w}" height="{h}"><text>{}</text></svg>"#,
                state.name
            ))
        }

        fn missing_fonts(&mut self) -> BTreeSet<String> {
            BTreeSet::new()
        }
    }

    pub fn frame(name: &str, width: f32) -> Frame {
        Frame {
            id: name.to_owned(),
            name: name.to_owned(),
            bounds: Rect {
                x: 0.0,
                y: 0.0,
                width,
                height: 10.0,
            },
            hotspots: Vec::new(),
            overlay: None,
            scroll: None,
            components: Vec::new(),
            scrollers: Vec::new(),
        }
    }

    pub fn page(name: &str, start: Option<&str>, frames: Vec<Frame>) -> Page {
        Page {
            id: name.to_owned(),
            name: name.to_owned(),
            flows: start
                .map(|s| Flow {
                    name: "Flow".to_owned(),
                    description: String::new(),
                    start: s.to_owned(),
                })
                .into_iter()
                .collect(),
            frames,
        }
    }

    pub fn document(pages: Vec<Page>) -> Document {
        Document {
            source: SourceFormat::Fig,
            pages,
        }
    }
}

/// Bakes `document` with [`flat::Flat`]; returns the report and the `index.json` written.
fn bake_flat(
    document: &folioscope::ir::Document,
    options: &BakeOptions,
) -> (folioscope::bake::folio::BakeReport, serde_json::Value) {
    let mut index = Vec::new();
    let report = folioscope::bake::folio::bake_into(
        document,
        &mut flat::Flat,
        options,
        &mut |path, bytes| {
            if path == "index.json" {
                index = bytes.to_vec();
            }
            Ok(())
        },
    )
    .unwrap();
    (report, serde_json::from_slice(&index).unwrap())
}

/// A frame too wide to be an image (a strip of icons, 28,000 px wide) is left out and reported:
/// it must not fail the bake of everything else.
#[test]
fn a_frame_too_large_for_an_image_is_skipped() {
    use flat::{document, frame, page};
    let document = document(vec![page(
        "Page",
        None,
        vec![frame("Strip", 28_000.0), frame("Small", 100.0)],
    )]);
    let (report, _) = bake_flat(&document, &BakeOptions::default());
    assert_eq!(report.skipped_frames, ["Strip"]);
    assert_eq!(report.frames, 1);
}

/// A frame of an ordinary size may still hold a layer too large to be an image: here, a state of
/// a component 40,000 px wide. The frame is left out and reported, none of its files is written,
/// and the rest is baked.
#[test]
fn a_frame_with_a_layer_too_large_is_skipped() {
    use flat::{document, frame, page};
    use folioscope::ir::{Component, ComponentState, Rect};
    let bounds = Rect {
        x: 0.0,
        y: 0.0,
        width: 40_000.0,
        height: 10.0,
    };
    let mut wide = frame("Wide", 100.0);
    wide.components.push(Component {
        id: "1".to_owned(),
        name: "Banner".to_owned(),
        bounds,
        initial: "a".to_owned(),
        fixed: false,
        states: vec![ComponentState {
            variant: "a".to_owned(),
            name: "a".to_owned(),
            bounds,
            hotspots: Vec::new(),
            components: Vec::new(),
        }],
    });
    let document = document(vec![page("Page", None, vec![frame("Small", 50.0), wide])]);
    let mut files = Vec::new();
    let report = folioscope::bake::folio::bake_into(
        &document,
        &mut flat::Flat,
        &BakeOptions::default(),
        &mut |path, _| {
            files.push(path.to_owned());
            Ok(())
        },
    )
    .unwrap();
    assert_eq!(report.skipped_frames, ["Wide"]);
    assert_eq!(report.frames, 1);
    // The one layer of "Small", at each density or as its SVG, its poster and the index: the
    // layer "Wide" had already encoded when its component failed is not among them.
    assert_eq!(report.layers + 2, files.len(), "{files:?}");
}

/// A flow that starts on a frame the bake left out is left out with it: the player opens a flow
/// on its start, and would have none. The page's other flow stays.
#[test]
fn a_flow_that_starts_on_a_frame_left_out_goes_with_it() {
    use flat::{document, frame, page};
    use folioscope::ir::Flow;
    let mut page = page(
        "Page",
        Some("Small"),
        vec![frame("Small", 50.0), frame("Wide", 40_000.0)],
    );
    page.flows.push(Flow {
        name: "Wide flow".to_owned(),
        description: String::new(),
        start: "Wide".to_owned(),
    });
    let (report, index) = bake_flat(&document(vec![page]), &BakeOptions::default());
    assert_eq!(report.skipped_frames, ["Wide"]);
    let flows = index["pages"][0]["flows"].as_array().unwrap();
    assert_eq!(flows.len(), 1, "{flows:?}");
    assert_eq!(flows[0]["start"], "Small");
}

/// With a flow somewhere, the pages without one (a component library) are not part of the
/// prototype; `all_pages` keeps them, and a file with no flow at all keeps everything.
#[test]
fn pages_without_a_flow_are_left_out() {
    use flat::{document, frame, page};
    let pages = || {
        vec![
            page("Prototype", Some("Home"), vec![frame("Home", 100.0)]),
            page("Library", None, vec![frame("Button", 100.0)]),
            page("Empty", None, Vec::new()),
        ]
    };
    let (report, index) = bake_flat(&document(pages()), &BakeOptions::default());
    assert_eq!(report.skipped_pages, ["Library"]);
    assert_eq!(index["pages"].as_array().unwrap().len(), 1);

    let all = BakeOptions {
        all_pages: true,
        ..BakeOptions::default()
    };
    let (report, index) = bake_flat(&document(pages()), &all);
    assert_eq!(report.skipped_pages, Vec::<String>::new());
    assert_eq!(index["pages"].as_array().unwrap().len(), 3);

    let no_flow = document(vec![page("A", None, vec![frame("A", 100.0)])]);
    let (report, index) = bake_flat(&no_flow, &BakeOptions::default());
    assert_eq!(report.skipped_pages, Vec::<String>::new());
    assert_eq!(index["pages"].as_array().unwrap().len(), 1);
}

/// A layer with an image or a filter stays a raster image, whatever its weight (docs/spec/bake.md).
#[test]
fn only_layers_without_images_or_filters_may_be_svg() {
    use folioscope::bake::image::svg_eligible;
    assert!(svg_eligible(
        r##"<svg><rect fill="#fff"/><path d="M0 0L1 1Z"/></svg>"##
    ));
    assert!(!svg_eligible(
        r#"<svg><image href="data:image/png;base64,AAAA"/></svg>"#
    ));
    assert!(!svg_eligible(
        r#"<svg><filter id="f"><feGaussianBlur stdDeviation="4"/></filter></svg>"#
    ));
}

/// Past `max_states`, a component's states are left out and the report names it
/// (docs/spec/folio.md).
#[test]
fn states_past_the_cap_are_left_out_and_reported() {
    use flat::{document, frame, page};
    use folioscope::ir::{Component, ComponentState, Rect};
    let bounds = Rect {
        x: 0.0,
        y: 0.0,
        width: 10.0,
        height: 10.0,
    };
    let mut home = frame("Home", 100.0);
    home.components.push(Component {
        id: "1".to_owned(),
        name: "Toggle".to_owned(),
        bounds,
        initial: "a".to_owned(),
        fixed: false,
        states: ["a", "b", "c"]
            .map(|v| ComponentState {
                variant: v.to_owned(),
                name: v.to_owned(),
                bounds,
                hotspots: Vec::new(),
                components: Vec::new(),
            })
            .to_vec(),
    });
    let document = document(vec![page("Page", Some("Home"), vec![home])]);
    let states = |index: &serde_json::Value| {
        index["pages"][0]["frames"][0]["components"][0]["states"]
            .as_array()
            .unwrap()
            .iter()
            .map(|s| s["name"].as_str().unwrap().to_owned())
            .collect::<Vec<_>>()
    };

    let (report, index) = bake_flat(&document, &BakeOptions::default());
    assert_eq!(report.capped_components, []);
    assert_eq!(states(&index), ["a", "b", "c"]);

    let capped = BakeOptions {
        max_states: 2,
        ..BakeOptions::default()
    };
    let (report, index) = bake_flat(&document, &capped);
    assert_eq!(states(&index), ["a", "b"]);
    let c = &report.capped_components[0];
    assert_eq!(
        (c.name.as_str(), c.frame.as_str(), c.kept, c.states),
        ("Toggle", "Home", 2, 3)
    );
}
