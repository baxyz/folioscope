// SPDX-License-Identifier: AGPL-3.0-or-later

//! A design file is not trusted: whatever it says, a bake ends, and nothing of the file becomes
//! markup or a script in what the bake writes (docs/spec/bake.md).

use std::collections::{BTreeSet, HashSet};
use std::io::{Cursor, Read, Write};

use folioscope::bake::draw::{Draw, FigmaDraw};
use folioscope::bake::folio::{BakeOptions, bake_file_into};
use folioscope::bake::fonts::{FontHints, FontLibrary};
use folioscope::bake::penpot::PenpotDraw;
use folioscope::bake::sketch::SketchDraw;
use folioscope::bake::svg_safe;
use folioscope::bake::text::Typesetter;
use folioscope::bake::xd::XdDraw;
use folioscope::figma::instance::instance_symbol;
use folioscope::figma::tree::{NodeId, Tree, node_id};
use folioscope::ir::Document;
use folioscope::kiwi::Value as Kiwi;
use folioscope::{Format, detect, figma, penpot, sketch, summarize, xd};
use serde_json::Value;

/// What a file would write to leave an attribute and start a script.
const PAYLOAD: &str = r#""/><script>alert(document.domain)</script><path d=""#;

fn fixture(name: &str) -> Vec<u8> {
    let path = format!("{}/../../fixtures/{name}", env!("CARGO_MANIFEST_DIR"));
    std::fs::read(&path).unwrap_or_else(|e| panic!("{path}: {e}"))
}

/// The archive with every JSON entry changed by `patch` (given the entry's name); `folders` adds
/// an entry for each folder, as some ZIP tools write them.
fn rewrite(archive: &[u8], folders: bool, patch: &mut dyn FnMut(&str, &mut Value)) -> Vec<u8> {
    let mut zip = zip::ZipArchive::new(Cursor::new(archive)).unwrap();
    let mut out = zip::ZipWriter::new(Cursor::new(Vec::new()));
    let options =
        zip::write::SimpleFileOptions::default().compression_method(zip::CompressionMethod::Stored);
    let mut made = BTreeSet::new();
    for index in 0..zip.len() {
        let mut entry = zip.by_index(index).unwrap();
        let name = entry.name().unwrap().into_owned();
        if !entry.is_file() {
            continue;
        }
        let mut bytes = Vec::new();
        entry.read_to_end(&mut bytes).unwrap();
        if let Ok(mut json) = serde_json::from_slice::<Value>(&bytes) {
            patch(&name, &mut json);
            bytes = serde_json::to_vec(&json).unwrap();
        }
        if folders
            && let Some((folder, _)) = name.rsplit_once('/')
            && made.insert(folder.to_owned())
        {
            out.add_directory(folder, options).unwrap();
        }
        out.start_file(name, options).unwrap();
        out.write_all(&bytes).unwrap();
    }
    out.finish().unwrap().into_inner()
}

/// Calls `visit` on every object of `value`, depth first.
fn objects(value: &mut Value, visit: &mut dyn FnMut(&mut serde_json::Map<String, Value>)) {
    match value {
        Value::Object(map) => {
            visit(map);
            map.values_mut().for_each(|v| objects(v, visit));
        }
        Value::Array(list) => list.iter_mut().for_each(|v| objects(v, visit)),
        _ => {}
    }
}

/// Everything `draw` makes of the document's frames, without rasterizing: each frame, its layers,
/// what scrolls in it and its parts.
fn drawn(document: &Document, draw: &mut dyn Draw) -> Vec<String> {
    let mut out = Vec::new();
    for frame in document.pages.iter().flat_map(|p| &p.frames) {
        let Some(whole) = draw.frame(frame) else {
            continue;
        };
        if let Ok(layers) = draw.layers(frame, &whole) {
            out.extend(layers.into_iter().map(|(markup, _, _)| markup));
        }
        if let Ok(layers) = draw.scroll_layers(frame) {
            out.extend(layers.into_iter().map(|layer| layer.markup));
        }
        out.extend(draw.parts(frame).into_iter().map(|part| part.markup));
        out.push(whole);
    }
    out
}

/// Everything the bake would draw of the file: see [`drawn`]. `None` when the file no longer
/// decodes, or is a `.fig` (the tests here rewrite JSON).
fn markups(archive: &[u8]) -> Option<Vec<String>> {
    // One font that answers to every family, so that the text is drawn too, whatever a tampered
    // file calls its fonts.
    let typesetter = || {
        let mut fonts = FontLibrary::default();
        let hints = FontHints {
            matches: vec!["*".to_owned()],
            ..FontHints::default()
        };
        fonts
            .add_with("Inter-Latin.ttf", &fixture("fonts/Inter-Latin.ttf"), &hints)
            .unwrap();
        Typesetter::new(fonts)
    };
    Some(match detect(archive)? {
        Format::Penpot => {
            let file = penpot::decode(archive).ok()?;
            drawn(
                &penpot::ir::to_ir(&file),
                &mut PenpotDraw::new(&file, typesetter()),
            )
        }
        Format::Sketch => {
            let file = sketch::decode(archive).ok()?;
            drawn(
                &sketch::ir::to_ir(&file),
                &mut SketchDraw::new(&file, typesetter()),
            )
        }
        Format::Xd => {
            let file = xd::decode(archive).ok()?;
            drawn(&xd::ir::to_ir(&file), &mut XdDraw::new(&file, typesetter()))
        }
        Format::Fig => return None,
    })
}

/// Every key some entry gives a string to.
fn string_keys(archive: &[u8]) -> BTreeSet<String> {
    let mut keys = BTreeSet::new();
    rewrite(archive, false, &mut |_, json| {
        objects(json, &mut |map| {
            keys.extend(
                map.iter()
                    .filter(|(_, v)| v.is_string())
                    .map(|(k, _)| k.clone()),
            );
        });
    });
    keys
}

#[test]
fn no_string_of_a_file_becomes_markup() {
    for name in [
        "penpot/features.penpot",
        "sketch/features.sketch",
        "xd/features.xd",
    ] {
        let archive = fixture(name);
        let keys = string_keys(&archive);
        let mut drawn = 0;
        for key in &keys {
            // Every string under `key` tries to close its attribute and start a script.
            let tainted = rewrite(&archive, false, &mut |_, json| {
                objects(json, &mut |map| {
                    if let Some(Value::String(text)) = map.get_mut(key) {
                        text.push_str(PAYLOAD);
                    }
                });
            });
            // A key the file is read by (an id, a type) may make it unreadable: nothing drawn.
            let Some(markups) = markups(&tainted) else {
                continue;
            };
            for markup in &markups {
                assert!(
                    !markup.contains("<script"),
                    "{name}: a string under {key:?} became markup"
                );
            }
            drawn += usize::from(!markups.is_empty());
        }
        assert!(
            drawn * 2 > keys.len(),
            "{name}: only {drawn} of {} keys still drew something",
            keys.len()
        );
    }
}

#[test]
fn a_script_in_a_colour_is_never_served() {
    let archive = rewrite(
        &fixture("penpot/navigation.penpot"),
        false,
        &mut |_, json| {
            objects(json, &mut |map| {
                for key in ["fillColor", "strokeColor"] {
                    if let Some(Value::String(color)) = map.get_mut(key) {
                        color.push_str(PAYLOAD);
                    }
                }
            });
        },
    );
    let mut files = Vec::new();
    bake_file_into(&archive, &BakeOptions::default(), &mut |path, bytes| {
        files.push((path.to_owned(), bytes.to_vec()));
        Ok(())
    })
    .unwrap();
    assert!(files.iter().any(|(path, _)| path == "index.json"));
    for (path, bytes) in &files {
        let text = String::from_utf8_lossy(bytes);
        assert!(!text.contains("<script"), "{path} carries a script");
        // A layer in one file for every density is an SVG.
        if path.starts_with("layers/") && !path.contains('@') {
            assert!(svg_safe(&text), "{path} is served and not safe");
        }
    }
}

#[test]
fn a_shape_that_lists_itself_ends() {
    // Every board and group lists itself and its parent among its children.
    let archive = rewrite(&fixture("penpot/features.penpot"), false, &mut |_, json| {
        let (Some(id), Some(parent)) = (
            json["id"].as_str().map(str::to_owned),
            json["parentId"].as_str().map(str::to_owned),
        ) else {
            return;
        };
        if let Some(children) = json.get_mut("shapes").and_then(Value::as_array_mut)
            && !children.is_empty()
        {
            children.push(Value::String(id));
            children.push(Value::String(parent));
        }
    });
    let summary = summarize(&archive).unwrap();
    assert!(summary.pages.iter().any(|page| !page.frames.is_empty()));
    assert!(markups(&archive).is_some_and(|markups| !markups.is_empty()));
}

#[test]
fn a_symbol_that_holds_itself_ends() {
    // A symbol whose master holds two instances of itself, and an instance of it in every
    // artboard: drawn without a guard, it never ends.
    let instance = serde_json::json!({
        "_class": "symbolInstance",
        "do_objectID": "LOOP-INSTANCE",
        "symbolID": "LOOP",
        "name": "Loop",
        "isVisible": true,
        "frame": { "x": 0, "y": 0, "width": 40, "height": 40 },
        "flow": { "destinationArtboardID": "back" },
        "overrideValues": [],
    });
    let master = serde_json::json!({
        "_class": "symbolMaster",
        "do_objectID": "LOOP-MASTER",
        "symbolID": "LOOP",
        "name": "Loop",
        "isVisible": true,
        "frame": { "x": 0, "y": 0, "width": 40, "height": 40 },
        "layers": [instance, instance],
    });
    let mut artboards = 0;
    let archive = rewrite(
        &fixture("sketch/navigation.sketch"),
        false,
        &mut |name, json| {
            if !name.starts_with("pages/") {
                return;
            }
            let Some(layers) = json.get_mut("layers").and_then(Value::as_array_mut) else {
                return;
            };
            for artboard in layers.iter_mut().filter(|l| l["_class"] == "artboard") {
                if let Some(inner) = artboard.get_mut("layers").and_then(Value::as_array_mut) {
                    inner.push(instance.clone());
                    artboards += 1;
                }
            }
            layers.push(master.clone());
        },
    );
    assert!(artboards > 0, "the fixture has no artboard");
    assert!(summarize(&archive).is_ok());
    assert!(markups(&archive).is_some_and(|markups| !markups.is_empty()));
}

#[test]
fn symbols_nested_without_end_are_cut_short() {
    // Two thousand symbols, each holding an instance of the next: none holds itself, so the
    // guard against loops does not stop the walk, which would run out of stack on the way down.
    let instance = |symbol: usize| {
        serde_json::json!({
            "_class": "symbolInstance",
            "do_objectID": format!("CHAIN-INSTANCE-{symbol}"),
            "symbolID": format!("CHAIN-{symbol}"),
            "name": "Chain",
            "isVisible": true,
            "frame": { "x": 0, "y": 0, "width": 40, "height": 40 },
            "flow": { "destinationArtboardID": "back" },
            "overrideValues": [],
        })
    };
    let masters: Vec<Value> = (0..2000)
        .map(|symbol| {
            serde_json::json!({
                "_class": "symbolMaster",
                "do_objectID": format!("CHAIN-MASTER-{symbol}"),
                "symbolID": format!("CHAIN-{symbol}"),
                "name": "Chain",
                "isVisible": true,
                "frame": { "x": 0, "y": 0, "width": 40, "height": 40 },
                "layers": [instance(symbol + 1)],
            })
        })
        .collect();
    let mut artboards = 0;
    let archive = rewrite(
        &fixture("sketch/navigation.sketch"),
        false,
        &mut |name, json| {
            if !name.starts_with("pages/") {
                return;
            }
            let Some(layers) = json.get_mut("layers").and_then(Value::as_array_mut) else {
                return;
            };
            for artboard in layers.iter_mut().filter(|l| l["_class"] == "artboard") {
                if let Some(inner) = artboard.get_mut("layers").and_then(Value::as_array_mut) {
                    inner.push(instance(0));
                    artboards += 1;
                }
            }
            layers.extend(masters.iter().cloned());
        },
    );
    assert!(artboards > 0, "the fixture has no artboard");
    assert!(summarize(&archive).is_ok());
    assert!(markups(&archive).is_some_and(|markups| !markups.is_empty()));
}

/// A field of a Kiwi object, to change it.
fn field<'v>(value: &'v mut Kiwi, name: &str) -> Option<&'v mut Kiwi> {
    match value {
        Kiwi::Object(fields) => fields
            .iter_mut()
            .find(|(key, _)| &**key == name)
            .map(|(_, value)| value),
        _ => None,
    }
}

/// The first frame of the fixture, as a node the tests can list again under another parent.
fn first_frame(nodes: &[Kiwi]) -> Kiwi {
    nodes
        .iter()
        .find(|node| node.get("type").and_then(Kiwi::as_str) == Some("FRAME"))
        .expect("the fixture has a frame")
        .clone()
}

/// Reads and draws a `.fig` whose nodes were tampered with: both must end.
fn reads_and_draws(file: &figma::FigFile) {
    let tree = Tree::new(file);
    let document = figma::ir::to_ir(file);
    assert!(document.pages.iter().any(|page| !page.frames.is_empty()));
    let summary = figma::prototype::summarize(file);
    assert!(summary.pages.iter().any(|page| !page.frames.is_empty()));
    let markups = drawn(
        &document,
        &mut FigmaDraw::new(&tree, Typesetter::new(FontLibrary::default())),
    );
    assert!(markups.iter().any(|markup| markup.starts_with("<svg")));
}

#[test]
fn a_node_that_is_its_own_parent_ends() {
    let mut file = figma::decode(&fixture("figma/navigation.fig")).unwrap();
    // A `.fig` lists its nodes flat, each naming its parent: a frame listed a second time, with
    // itself as parent, makes a loop that a walk over the children would follow for ever.
    let Some(Kiwi::Array(nodes)) = field(&mut file.message, "nodeChanges") else {
        panic!("the fixture has no nodes");
    };
    let mut copy = first_frame(nodes);
    let guid = copy.get("guid").unwrap().clone();
    *field(field(&mut copy, "parentIndex").unwrap(), "guid").unwrap() = guid;
    nodes.push(copy);
    reads_and_draws(&file);
}

#[test]
fn nodes_nested_without_end_are_cut_short() {
    let mut file = figma::decode(&fixture("figma/navigation.fig")).unwrap();
    // Ten thousand frames, each the only child of the one before: walked to the bottom, they
    // would take more stack than a thread has.
    let Some(Kiwi::Array(nodes)) = field(&mut file.message, "nodeChanges") else {
        panic!("the fixture has no nodes");
    };
    let frame = first_frame(nodes);
    let mut parent = frame.get("guid").unwrap().clone();
    let first = nodes
        .iter()
        .filter_map(|node| node.get("guid").and_then(node_id))
        .map(|id| id.local)
        .max()
        .unwrap_or(0)
        + 1;
    for local in first..first + 10_000 {
        let mut copy = frame.clone();
        *field(field(&mut copy, "guid").unwrap(), "localID").unwrap() = Kiwi::Uint(local);
        let guid = copy.get("guid").unwrap().clone();
        *field(field(&mut copy, "parentIndex").unwrap(), "guid").unwrap() = parent;
        parent = guid;
        nodes.push(copy);
    }
    reads_and_draws(&file);
}

#[test]
fn components_nested_without_end_are_cut_short() {
    let mut file = figma::decode(&fixture("figma/instances.fig")).unwrap();
    // Two thousand components, each holding an instance of the next: none holds itself, so the
    // guard against loops does not stop the walk, which would run out of stack on the way down.
    let Some(Kiwi::Array(nodes)) = field(&mut file.message, "nodeChanges") else {
        panic!("the fixture has no nodes");
    };
    let (instance, symbol) = nodes
        .iter()
        .find_map(|node| Some((node.clone(), instance_symbol(node)?)))
        .expect("the fixture has an instance");
    let component = nodes
        .iter()
        .find(|node| node.get("guid").and_then(node_id) == Some(symbol))
        .expect("the instance has its component")
        .clone();
    let mut next = nodes
        .iter()
        .filter_map(|node| node.get("guid").and_then(node_id))
        .map(|id| id.local)
        .max()
        .unwrap_or(0);
    let mut renamed = |node: &mut Kiwi| {
        next += 1;
        *field(field(node, "guid").unwrap(), "localID").unwrap() = Kiwi::Uint(next);
        node.get("guid").unwrap().clone()
    };
    let mut parent = component.get("guid").unwrap().clone();
    for _ in 0..2000 {
        let mut inner = component.clone();
        let inner_guid = renamed(&mut inner);
        let mut link = instance.clone();
        renamed(&mut link);
        *field(field(&mut link, "parentIndex").unwrap(), "guid").unwrap() = parent;
        *field(field(&mut link, "symbolData").unwrap(), "symbolID").unwrap() = inner_guid.clone();
        parent = inner_guid;
        nodes.push(inner);
        nodes.push(link);
    }
    reads_and_draws(&file);
}

/// A `canvas.fig` made of a Kiwi schema and a message, each deflated as old `.fig` files have
/// them.
fn canvas(schema: &[u8], message: &[u8]) -> Vec<u8> {
    let mut out = b"fig-kiwi".to_vec();
    out.extend(101u32.to_le_bytes());
    for chunk in [schema, message] {
        let mut encoder =
            flate2::write::DeflateEncoder::new(Vec::new(), flate2::Compression::fast());
        encoder.write_all(chunk).unwrap();
        let chunk = encoder.finish().unwrap();
        out.extend(u32::try_from(chunk.len()).unwrap().to_le_bytes());
        out.extend(chunk);
    }
    out
}

#[test]
fn a_schema_whose_values_take_no_byte_is_refused() {
    // The schema is the file's own. A struct with no field takes no byte of the message, so six
    // bytes can ask for an array of four billion of them: decoded, they would take every byte of
    // memory. `struct E {}  message Message { E[] a = 1; }`, then `a` with 2^32 - 1 items.
    let mut schema = vec![2u8];
    schema.extend(b"E\0\x01\x00");
    schema.extend(b"Message\0\x02\x01a\0\x00\x01\x01");
    let message = [0x01, 0xff, 0xff, 0xff, 0xff, 0x0f];
    assert!(matches!(
        figma::decode_canvas(&canvas(&schema, &message)),
        Err(figma::FigError::EmptyStruct(name)) if name == "E"
    ));

    // The same without an array: structs of two structs, forty deep, the last one empty, are
    // 2^40 values in a message of two bytes.
    let depth = 40u8;
    let mut schema = vec![depth + 2];
    for level in 0..depth {
        schema.extend(format!("S{level}\0").as_bytes());
        schema.extend([1, 2]);
        for name in ["a\0", "b\0"] {
            schema.extend(name.as_bytes());
            // The type is the next definition's index, zigzag-encoded; then "not an array", and
            // a field id structs do not use.
            schema.extend([(level + 1) * 2, 0, 0]);
        }
    }
    schema.extend(format!("S{depth}\0").as_bytes());
    schema.extend([1, 0]);
    schema.extend(b"Message\0\x02\x01a\0\x00\x00\x01");
    assert!(matches!(
        figma::decode_canvas(&canvas(&schema, &[0x01, 0x00])),
        Err(figma::FigError::EmptyStruct(_))
    ));
}

#[test]
fn a_component_that_holds_itself_ends() {
    let mut file = figma::decode(&fixture("figma/instances.fig")).unwrap();
    // Every component the file has an instance of gets two more instances of itself, as its own
    // children: followed without a guard, drawing one never ends.
    let Some(Kiwi::Array(nodes)) = field(&mut file.message, "nodeChanges") else {
        panic!("the fixture has no nodes");
    };
    let guid_of = |id: NodeId| {
        nodes
            .iter()
            .filter_map(|node| node.get("guid"))
            .find(|guid| node_id(guid) == Some(id))
            .cloned()
    };
    let mut next = nodes
        .iter()
        .filter_map(|node| node.get("guid").and_then(node_id))
        .map(|id| id.local)
        .max()
        .unwrap_or(0);
    let mut looped = HashSet::new();
    let mut copies = Vec::new();
    for node in nodes.iter() {
        let Some(symbol) = instance_symbol(node) else {
            continue;
        };
        let Some(parent) = guid_of(symbol) else {
            continue;
        };
        if !looped.insert(symbol) {
            continue;
        }
        for _ in 0..2 {
            next += 1;
            let mut copy = node.clone();
            *field(field(&mut copy, "guid").unwrap(), "localID").unwrap() = Kiwi::Uint(next);
            *field(field(&mut copy, "parentIndex").unwrap(), "guid").unwrap() = parent.clone();
            copies.push(copy);
        }
    }
    assert!(!copies.is_empty(), "the fixture has no instance to loop");
    nodes.extend(copies);
    reads_and_draws(&file);
}

#[test]
fn an_archive_that_lists_its_folders_reads_the_same() {
    for name in [
        "penpot/navigation.penpot",
        "sketch/navigation.sketch",
        "xd/navigation.xd",
    ] {
        let archive = fixture(name);
        let with_folders = rewrite(&archive, true, &mut |_, _| {});
        assert_eq!(
            summarize(&with_folders).unwrap().to_string(),
            summarize(&archive).unwrap().to_string(),
            "{name}"
        );
    }
}
