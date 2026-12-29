// SPDX-License-Identifier: AGPL-3.0-or-later

//! A format-neutral, read-only summary of a prototype, as `folioscope inspect` prints it: pages,
//! top-level frames, flows and interactions. Every importer produces one; it is not the IR.
//!
//! Triggers, navigation types and transitions are named as a `.fig` names them (`ON_CLICK`,
//! `NAVIGATE`, `SLIDE_FROM_LEFT`…): the other importers translate what has an equivalent and keep
//! their own name for the rest.

use std::fmt;

/// What `folioscope inspect` prints, through [`fmt::Display`].
#[derive(Debug, Clone, PartialEq)]
pub struct Summary {
    /// Format and version, e.g. `fig-kiwi v101` or `sketch v134`.
    pub format: String,
    pub pages: Vec<Page>,
}

#[derive(Debug, Clone, PartialEq)]
pub struct Page {
    pub id: String,
    pub name: String,
    pub frames: Vec<Frame>,
}

/// A top-level frame of a page.
#[derive(Debug, Clone, PartialEq)]
pub struct Frame {
    pub id: String,
    pub name: String,
    /// What the source calls it, in capitals: `FRAME`, `ARTBOARD`, `BOARD`…
    pub kind: String,
    pub x: f32,
    pub y: f32,
    pub width: f32,
    pub height: f32,
    /// Set when a flow starts on the frame.
    pub flow: Option<Flow>,
    /// Interactions on the frame and on every node inside it, in layer order.
    pub interactions: Vec<Interaction>,
}

/// A starting point of the prototype.
#[derive(Debug, Clone, PartialEq)]
pub struct Flow {
    /// Empty when the format does not name its starting points (`.sketch`, `.xd`).
    pub name: String,
    pub description: String,
}

#[derive(Debug, Clone, PartialEq)]
pub struct Interaction {
    /// Id of the node that carries the interaction.
    pub source: String,
    pub source_name: String,
    pub trigger: String,
    /// Seconds, for `AFTER_TIMEOUT`.
    pub timeout: Option<f32>,
    pub actions: Vec<Action>,
}

#[derive(Debug, Clone, PartialEq)]
pub enum Action {
    /// `NAVIGATE`, `OVERLAY`, `SWAP`, `SCROLL_TO`… towards another node.
    Node {
        navigation: String,
        target: String,
        target_name: Option<String>,
        transition: Option<Transition>,
    },
    Back,
    Close,
    Url(String),
    /// Anything else (variables, media, conditionals…), by connection type.
    Unsupported(String),
}

#[derive(Debug, Clone, PartialEq)]
pub struct Transition {
    pub kind: String,
    /// Seconds.
    pub duration: f32,
    pub easing: Option<String>,
}

/// A string of a design file, for a line of a report: its control characters are written as
/// escapes (`\u{1b}`). Printed as it is, a file could move the cursor, recolour the terminal or
/// forge a line of the report it is named in. Names are printed quoted (`{:?}`), which escapes
/// them too; this is for what is printed bare: ids, kinds, triggers.
#[must_use]
pub fn printable(text: &str) -> impl fmt::Display + '_ {
    struct Printable<'a>(&'a str);
    impl fmt::Display for Printable<'_> {
        fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
            use fmt::Write;
            for c in self.0.chars() {
                if c.is_control() {
                    write!(f, "{}", c.escape_default())?;
                } else {
                    f.write_char(c)?;
                }
            }
            Ok(())
        }
    }
    Printable(text)
}

impl fmt::Display for Summary {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        writeln!(f, "{}", printable(&self.format))?;
        for page in &self.pages {
            writeln!(f, "page {:?} ({})", page.name, printable(&page.id))?;
            for frame in &page.frames {
                write!(
                    f,
                    "  {} {:?} ({}) {}x{} at {},{}",
                    printable(&frame.kind.to_lowercase()),
                    frame.name,
                    printable(&frame.id),
                    frame.width,
                    frame.height,
                    frame.x,
                    frame.y
                )?;
                if let Some(flow) = &frame.flow {
                    write!(f, ", starts flow {:?}", flow.name)?;
                    if !flow.description.is_empty() {
                        write!(f, " ({})", printable(&flow.description))?;
                    }
                }
                writeln!(f)?;
                for interaction in &frame.interactions {
                    write!(
                        f,
                        "    {:?} ({}) {}",
                        interaction.source_name,
                        printable(&interaction.source),
                        printable(&interaction.trigger)
                    )?;
                    if let Some(timeout) = interaction.timeout {
                        write!(f, " {}ms", (timeout * 1000.0).round())?;
                    }
                    let actions: Vec<String> = interaction
                        .actions
                        .iter()
                        .map(ToString::to_string)
                        .collect();
                    writeln!(f, " -> {}", actions.join(", "))?;
                }
            }
        }
        Ok(())
    }
}

impl fmt::Display for Action {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Action::Node {
                navigation,
                target,
                target_name,
                transition,
            } => {
                write!(
                    f,
                    "{} {:?} ({})",
                    printable(&navigation.to_lowercase()),
                    target_name.as_deref().unwrap_or("?"),
                    printable(target)
                )?;
                if let Some(t) = transition {
                    write!(f, " with {}", printable(&t.kind))?;
                    if t.duration > 0.0 {
                        write!(f, " {}ms", (t.duration * 1000.0).round())?;
                    }
                    if let Some(easing) = &t.easing {
                        write!(f, " {}", printable(easing))?;
                    }
                }
                Ok(())
            }
            Action::Back => f.write_str("back"),
            Action::Close => f.write_str("close overlay"),
            Action::Url(url) => write!(f, "open {url:?}"),
            Action::Unsupported(kind) => write!(f, "unsupported {}", printable(kind)),
        }
    }
}
