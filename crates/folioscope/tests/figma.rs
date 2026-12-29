// SPDX-License-Identifier: AGPL-3.0-or-later

//! The `.fig` importer, on the generated fixtures: their summary and their IR, as snapshots.
//! Drawing is tested in `render.rs`.

use folioscope::figma::{decode, prototype::summarize};

fn fixture(name: &str) -> Vec<u8> {
    let path = format!("{}/../../fixtures/figma/{name}", env!("CARGO_MANIFEST_DIR"));
    std::fs::read(&path).unwrap_or_else(|e| panic!("{path}: {e}"))
}

/// Every fixture written by `tools/fixtures`, summarized: pages, frames, flows and links.
#[test]
fn generated_fixtures_list_frames_flows_and_links() {
    for name in [
        "navigation",
        "overlay",
        "scroll",
        "triggers",
        "flows-and-pages",
        "components",
        "smart-animate",
    ] {
        let file = decode(&fixture(&format!("{name}.fig"))).unwrap();
        insta::assert_snapshot!(name, summarize(&file).to_string());
    }
}

#[test]
fn rejects_a_file_that_is_not_a_zip() {
    assert!(decode(b"not a .fig file").is_err());
}

/// The IR of every generated fixture, as the JSON baked into a `.folio`.
#[test]
fn generated_fixtures_convert_to_ir() {
    for name in [
        "navigation",
        "overlay",
        "scroll",
        "triggers",
        "flows-and-pages",
        "components",
        "smart-animate",
    ] {
        let file = decode(&fixture(&format!("{name}.fig"))).unwrap();
        let ir = folioscope::figma::ir::to_ir(&file);
        insta::assert_snapshot!(
            format!("ir-{name}"),
            serde_json::to_string_pretty(&ir).unwrap()
        );
    }
}
