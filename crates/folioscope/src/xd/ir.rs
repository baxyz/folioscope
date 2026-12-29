// SPDX-License-Identifier: AGPL-3.0-or-later

//! `.xd` → IR v1 (docs/spec/folio.md): artboards as frames, the home artboard as the flow's
//! start, and every node with an interaction as a hotspot. See `docs/format-xd.md`.

use std::collections::{HashMap, HashSet};

use helpers4::geometry::{Matrix, Rect as Box64};
use serde_json::Value;

use crate::ir::{
    Action, Document, Easing, Flow, Frame, Hotspot, Interaction, OverlayPosition, OverlaySettings,
    Page, Point, Rect, Scroll, ScrollDirection, Side, SourceFormat, Transition, TransitionKind,
    Trigger,
};
use crate::xd::XdFile;
use crate::xd::geometry::{children, local_box, matrix};

/// Converts a decoded `.xd` into the IR. XD has a single canvas: one page.
#[must_use]
pub fn to_ir(file: &XdFile) -> Document {
    let entries = artboard_entries(file);
    let home = home(file, &entries);
    let interactions = file.interactions["interactions"].as_object();
    let mut overlays = overlay_settings(file);
    let frames: Vec<Frame> = entries
        .iter()
        .map(|entry| {
            let mut hotspots = Vec::new();
            let origin = (entry.bounds.x, entry.bounds.y);
            if let Some(list) = interactions.and_then(|all| all.get(&entry.id)) {
                hotspots.push(Hotspot {
                    node: entry.id.clone(),
                    name: entry.name.clone(),
                    bounds: Rect {
                        x: 0.0,
                        y: 0.0,
                        width: entry.bounds.width,
                        height: entry.bounds.height,
                    },
                    interactions: interactions_of(
                        list,
                        Rect {
                            x: 0.0,
                            y: 0.0,
                            width: entry.bounds.width,
                            height: entry.bounds.height,
                        },
                    ),
                    fixed: false,
                    scroller: None,
                });
            }
            if let (Some(tree), Some(all)) = (file.artboards.get(&entry.id), interactions) {
                let mut seen = HashSet::new();
                for artboard in tree["children"].as_array().into_iter().flatten() {
                    for child in children(artboard) {
                        collect(
                            child,
                            Matrix::IDENTITY,
                            origin,
                            all,
                            &mut seen,
                            &mut hotspots,
                        );
                    }
                }
            }
            // An artboard taller than its viewport scrolls: the frame is what shows, the whole
            // artboard is what scrolls.
            let scrolls = entry
                .viewport_height
                .is_some_and(|height| height > 0.0 && height < entry.bounds.height);
            Frame {
                id: entry.id.clone(),
                name: entry.name.clone(),
                bounds: Rect {
                    height: entry
                        .viewport_height
                        .filter(|_| scrolls)
                        .unwrap_or(entry.bounds.height),
                    ..entry.bounds
                },
                hotspots,
                overlay: overlays.remove(&entry.id),
                scroll: scrolls.then_some(Scroll {
                    direction: ScrollDirection::Vertical,
                    content: Rect {
                        x: 0.0,
                        y: 0.0,
                        width: entry.bounds.width,
                        height: entry.bounds.height,
                    },
                    fixed: Vec::new(),
                    sticky: Vec::new(),
                }),
                components: Vec::new(),
                scrollers: Vec::new(),
            }
        })
        .collect();
    let flows = frames
        .iter()
        .filter(|f| Some(f.id.as_str()) == home.as_deref())
        .map(|f| Flow {
            name: f.name.clone(),
            description: String::new(),
            start: f.id.clone(),
        })
        .collect();
    Document {
        source: SourceFormat::Xd,
        pages: vec![Page {
            id: file.manifest["id"].as_str().unwrap_or("").to_owned(),
            name: file.manifest["uxdesign#specName"]
                .as_str()
                .or_else(|| file.manifest["name"].as_str())
                .unwrap_or("")
                .to_owned(),
            flows,
            frames,
        }],
    }
}

/// An artboard as the manifest lists it.
pub(crate) struct Entry {
    pub id: String,
    pub name: String,
    /// In the canvas' coordinates.
    pub bounds: Rect,
    /// The height that shows at a time (`uxdesign#viewport`); less than the artboard's when it
    /// scrolls.
    pub viewport_height: Option<f32>,
}

/// The artboards of the file, in the manifest's order: the children of its `artwork` entry
/// whose path starts with `artboard-`.
pub(crate) fn artboard_entries(file: &XdFile) -> Vec<Entry> {
    file.manifest["children"]
        .as_array()
        .into_iter()
        .flatten()
        .filter(|c| c["path"] == "artwork")
        .flat_map(|artwork| artwork["children"].as_array().into_iter().flatten())
        .filter_map(|entry| {
            let id = entry["path"].as_str()?.strip_prefix("artboard-")?;
            #[allow(clippy::cast_possible_truncation)]
            let bound = |k: &str| entry["uxdesign#bounds"][k].as_f64().unwrap_or(0.0) as f32;
            Some(Entry {
                id: id.to_owned(),
                name: entry["name"].as_str().unwrap_or("").to_owned(),
                bounds: Rect {
                    x: bound("x"),
                    y: bound("y"),
                    width: bound("width"),
                    height: bound("height"),
                },
                #[allow(clippy::cast_possible_truncation)]
                viewport_height: entry["uxdesign#viewport"]["height"]
                    .as_f64()
                    .map(|h| h as f32),
            })
        })
        .collect()
}

/// The artboard the prototype starts on: the one XD marks, else the top-left one, as XD does.
fn home(file: &XdFile, entries: &[Entry]) -> Option<String> {
    if let Some(id) = file.interactions["homeArtboard"].as_str()
        && entries.iter().any(|e| e.id == id)
    {
        return Some(id.to_owned());
    }
    entries
        .iter()
        .min_by(|a, b| {
            (a.bounds.y, a.bounds.x)
                .partial_cmp(&(b.bounds.y, b.bounds.x))
                .unwrap_or(std::cmp::Ordering::Equal)
        })
        .map(|e| e.id.clone())
}

/// Walks a node; `parent` takes its coordinates to the canvas', `origin` is the artboard's
/// corner on the canvas, and `all` holds the file's interactions by node id. `seen` lists the
/// nodes that already have a hotspot, so an id the tree repeats gives one.
fn collect(
    node: &Value,
    parent: Matrix,
    origin: (f32, f32),
    all: &serde_json::Map<String, Value>,
    seen: &mut HashSet<String>,
    out: &mut Vec<Hotspot>,
) {
    if node["visible"] == false {
        return;
    }
    let to_canvas = parent.multiply(matrix(node));
    let id = node["id"].as_str().unwrap_or("");
    if let Some(list) = all.get(id)
        && seen.insert(id.to_owned())
        && let Some(local) = local_box(node)
    {
        let b: Box64 = to_canvas.bounding_box(local);
        #[allow(clippy::cast_possible_truncation)]
        let bounds = Rect {
            x: b.x as f32 - origin.0,
            y: b.y as f32 - origin.1,
            width: b.width as f32,
            height: b.height as f32,
        };
        out.push(Hotspot {
            node: id.to_owned(),
            name: node["name"].as_str().unwrap_or("").to_owned(),
            bounds,
            interactions: interactions_of(list, bounds),
            fixed: false,
            scroller: None,
        });
    }
    for child in children(node) {
        collect(child, to_canvas, origin, all, seen, out);
    }
}

/// The interactions of a node; `hotspot` is where it sits in its artboard.
fn interactions_of(list: &Value, hotspot: Rect) -> Vec<Interaction> {
    list.as_array()
        .into_iter()
        .flatten()
        .map(|interaction| Interaction {
            trigger: trigger(interaction),
            action: action(interaction, hotspot),
        })
        .collect()
}

fn trigger(interaction: &Value) -> Trigger {
    match interaction["triggerEvent"].as_str().unwrap_or("") {
        "tap" => Trigger::Click,
        // XD's hover (desktop prototypes): the link is followed while the pointer is over it.
        "hover" => Trigger::Hover,
        "time" => Trigger::AfterDelay {
            delay_ms: millis(&interaction["properties"]["delay"]),
        },
        "drag" => Trigger::Drag,
        // The keys themselves are not read: no file at hand shows where XD stores them. An
        // `.xd` with a keyboard trigger would settle it.
        "keys-gamepad" => Trigger::Other {
            name: "keys-gamepad".to_owned(),
        },
        other => Trigger::Other {
            name: other.to_owned(),
        },
    }
}

fn action(interaction: &Value, hotspot: Rect) -> Action {
    let properties = &interaction["properties"];
    let to = || properties["destination"].as_str().unwrap_or("").to_owned();
    let kind = interaction["action"].as_str().unwrap_or("");
    match kind {
        "artboard-transition" | "auto-animate" => Action::Navigate {
            to: to(),
            transition: transition(kind == "auto-animate", properties),
        },
        // The overlay's top-left corner is given from the artboard's: the action wants it from the
        // hotspot's.
        "overlay-transition" => Action::Overlay {
            to: to(),
            transition: transition(false, properties),
            offset: overlay_position(properties).map(|(x, y)| Point {
                x: x - hotspot.x,
                y: y - hotspot.y,
            }),
            toggle: false,
        },
        "previous-artboard" | "goToPreviousArtboard" => Action::Back,
        other => Action::Unsupported {
            name: other.to_owned(),
        },
    }
}

/// Where an overlay's top-left corner goes, from its artboard's, when XD stored it.
#[allow(clippy::cast_possible_truncation)]
fn overlay_position(properties: &Value) -> Option<(f32, f32)> {
    let position = &properties["overlayPosition"];
    Some((
        position["x"].as_f64()? as f32,
        position["y"].as_f64()? as f32,
    ))
}

/// How the artboards that open as overlays show: where the first action that opens each puts it.
/// XD draws no backdrop and has no "click outside" of its own.
fn overlay_settings(file: &XdFile) -> HashMap<String, OverlaySettings> {
    let mut settings = HashMap::new();
    let sources = file.interactions["interactions"].as_object();
    for interaction in sources
        .into_iter()
        .flat_map(|all| all.values())
        .flat_map(|l| l.as_array().into_iter().flatten())
    {
        if interaction["action"] != "overlay-transition" {
            continue;
        }
        let properties = &interaction["properties"];
        let Some(to) = properties["destination"].as_str() else {
            continue;
        };
        settings.entry(to.to_owned()).or_insert(OverlaySettings {
            position: if overlay_position(properties).is_some() {
                OverlayPosition::Manual
            } else {
                OverlayPosition::Center
            },
            close_on_click_outside: false,
            backdrop: None,
        });
    }
    settings
}

fn transition(smart: bool, properties: &Value) -> Transition {
    let name = properties["transition"].as_str().unwrap_or("none");
    // XD names the direction the content moves in: the new artboard enters from the opposite side.
    let entering = |direction: &str| match direction {
        "left" => Some(Side::Right),
        "right" => Some(Side::Left),
        "up" => Some(Side::Bottom),
        "down" => Some(Side::Top),
        _ => None,
    };
    let kind = if smart {
        TransitionKind::SmartAnimate
    } else if name == "dissolve" {
        TransitionKind::Dissolve
    } else if let Some(from) = name.strip_prefix("slide-").and_then(entering) {
        TransitionKind::SlideIn { from }
    } else if let Some(from) = name.strip_prefix("push-").and_then(entering) {
        TransitionKind::Push { from }
    } else if name == "none" {
        TransitionKind::Instant
    } else {
        TransitionKind::Other {
            name: name.to_owned(),
        }
    };
    if kind == TransitionKind::Instant {
        return Transition::INSTANT;
    }
    Transition {
        kind,
        duration_ms: millis(&properties["duration"]),
        easing: easing(properties["easing"].as_str().unwrap_or("linear")),
    }
}

fn easing(name: &str) -> Easing {
    match name {
        "linear" => Easing::Linear,
        "ease-in" => Easing::EaseIn,
        "ease-out" => Easing::EaseOut,
        "ease-in-out" => Easing::EaseInOut,
        // XD's wind-up pulls back before it goes: CSS's ease-in-back.
        "wind-up" => Easing::CubicBezier {
            points: [0.6, -0.28, 0.735, 0.045],
        },
        other => Easing::Other {
            name: other.to_owned(),
        },
    }
}

/// Seconds, as XD writes durations and delays, in whole milliseconds.
#[allow(clippy::cast_possible_truncation, clippy::cast_sign_loss)]
fn millis(seconds: &Value) -> u32 {
    (seconds.as_f64().unwrap_or(0.0).max(0.0) * 1000.0).round() as u32
}
