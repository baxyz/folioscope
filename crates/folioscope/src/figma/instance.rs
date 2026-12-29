// SPDX-License-Identifier: AGPL-3.0-or-later

//! Instance overrides: what a component's descendant looks like inside a given instance.
//!
//! An instance stores no children: it draws its component's. What differs per instance lives on
//! the instance, keyed by a `guidPath`, the override keys of the nested instances down to the
//! node, then the node's own:
//!
//! - `symbolData.symbolOverrides`: what the designer changed (text, visibility, fills…);
//! - `derivedSymbolData`: what Figma computed from it (sizes and positions after auto layout,
//!   geometry, and the glyph outlines of overridden text), so no layout or font is needed.
//!
//! [`Overrides`] follows a walk down nested instances and gives each node its fields as seen
//! through every instance above it, the outermost instance winning.

use std::borrow::Cow;
use std::collections::HashMap;
use std::sync::Arc;

use crate::figma::tree::{Node, NodeId, Tree, node_id};
use crate::kiwi::Value;

/// One instance's override entries, by `guidPath`.
type Entries = HashMap<Vec<NodeId>, Vec<Value>>;

/// The instances a walk is inside, outermost first.
#[derive(Default)]
pub struct Overrides {
    /// Per instance: its override entries by path, and where its paths start in `keys`.
    scopes: Vec<(Entries, usize)>,
    /// Override keys of the instances entered so far.
    keys: Vec<NodeId>,
    /// Per instance: the boolean component properties it sets, by definition (`defID`).
    flags: Vec<HashMap<NodeId, bool>>,
    /// Keys to read other nodes' overrides under: see [`Overrides::alias`].
    aliases: HashMap<NodeId, NodeId>,
    /// Per instance: the component it draws.
    symbols: Vec<Option<NodeId>>,
}

impl Overrides {
    /// Enters `instance` (already resolved with [`Overrides::resolve`]): its descendants are
    /// resolved through its overrides until [`Overrides::leave`].
    pub fn enter(&mut self, instance: &Node<'_>, resolved: &Value) {
        self.keys.push(key(instance));
        self.symbols.push(instance_symbol(resolved));
        let mut entries = Entries::new();
        // What the designer set, then what Figma derived from it, which wins.
        let lists = [
            resolved
                .get("symbolData")
                .and_then(|s| s.get("symbolOverrides")),
            resolved.get("derivedSymbolData"),
        ];
        for entry in lists.into_iter().flatten().flat_map(Value::as_array) {
            let path: Vec<NodeId> = entry
                .get("guidPath")
                .and_then(|p| p.get("guids"))
                .map_or(&[][..], Value::as_array)
                .iter()
                .filter_map(node_id)
                .collect();
            if !path.is_empty() {
                entries.entry(path).or_default().push(entry.clone());
            }
        }
        self.scopes.push((entries, self.keys.len()));
        // Component properties of type boolean, set on the instance: a node bound to one by
        // `componentPropRefs` (field `VISIBLE`) is shown or hidden by it.
        let flags = resolved
            .get("componentPropAssignments")
            .map_or(&[][..], Value::as_array)
            .iter()
            .filter_map(|a| {
                let def = a.get("defID").and_then(node_id)?;
                let value = a.get("value")?.get("boolValue")?;
                matches!(value, Value::Bool(_)).then(|| (def, matches!(value, Value::Bool(true))))
            })
            .collect();
        self.flags.push(flags);
    }

    /// Reads the overrides of `to`'s nodes under the keys of the `from` nodes that have the same
    /// names down from the root, as Figma keeps overrides when an instance changes variant.
    pub fn alias(&mut self, tree: &Tree<'_>, from: NodeId, to: NodeId) {
        let mut named = HashMap::new();
        name_paths(tree, from, &mut String::new(), &mut |path, node| {
            named.insert(path.to_owned(), key(node));
        });
        name_paths(tree, to, &mut String::new(), &mut |path, node| {
            if let Some(&key) = named.get(path) {
                self.aliases.insert(self::key(node), key);
            }
        });
    }

    /// Whether a walk is inside an instance.
    #[must_use]
    pub fn active(&self) -> bool {
        !self.scopes.is_empty()
    }

    /// Whether a walk is inside an instance of `symbol`. A component that holds an instance of
    /// itself, straight or through others, has no end: a walk does not enter it again.
    #[must_use]
    pub fn inside(&self, symbol: NodeId) -> bool {
        self.symbols.contains(&Some(symbol))
    }

    /// Leaves the instance entered last.
    pub fn leave(&mut self) {
        self.symbols.pop();
        self.flags.pop();
        self.scopes.pop();
        self.keys.pop();
    }

    /// `node`'s fields inside the instances entered: its own, overridden by the innermost
    /// instance's entries, then by each outer one's.
    #[must_use]
    pub fn resolve<'v>(&self, node: &Node<'v>) -> Cow<'v, Value> {
        let own = key(node);
        let own = self.aliases.get(&own).copied().unwrap_or(own);
        let mut resolved: Option<Value> = None;
        for (entries, start) in self.scopes.iter().rev() {
            let mut path = self.keys[*start..].to_vec();
            path.push(own);
            for entry in entries.get(&path).into_iter().flatten() {
                merge(resolved.get_or_insert_with(|| node.value.clone()), entry);
            }
        }
        // The outermost instance's setting wins, as for the other overrides.
        let shown = node
            .value
            .get("componentPropRefs")
            .map_or(&[][..], Value::as_array)
            .iter()
            .filter(|r| r.get("componentPropNodeField").and_then(Value::as_str) == Some("VISIBLE"))
            .filter_map(|r| r.get("defID").and_then(node_id))
            .find_map(|def| self.flags.iter().find_map(|flags| flags.get(&def).copied()));
        if let Some(shown) = shown {
            let change = Value::Object(vec![(Arc::from("visible"), Value::Bool(shown))]);
            merge(resolved.get_or_insert_with(|| node.value.clone()), &change);
        }
        resolved.map_or(Cow::Borrowed(node.value), Cow::Owned)
    }
}

/// The component an instance draws, given its fields as resolved through the instances around
/// it: the one an instance swap put in its place (`overriddenSymbolID`, an override of an outer
/// instance or of a component property), else its own (`symbolData.symbolID`).
#[must_use]
pub fn instance_symbol(fields: &Value) -> Option<NodeId> {
    fields
        .get("overriddenSymbolID")
        .and_then(node_id)
        .or_else(|| {
            fields
                .get("symbolData")
                .and_then(|s| s.get("symbolID"))
                .and_then(node_id)
        })
}

/// The key a node is known by in `guidPath`s: its `overrideKey`, else its id.
fn key(node: &Node<'_>) -> NodeId {
    node.value
        .get("overrideKey")
        .and_then(node_id)
        .unwrap_or(node.id)
}

/// Calls `visit` with each descendant of `root` and its path of names from it (`Label`,
/// `Row/Label`…).
fn name_paths(
    tree: &Tree<'_>,
    root: NodeId,
    path: &mut String,
    visit: &mut impl FnMut(&str, &Node<'_>),
) {
    for child in tree.children(root) {
        let length = path.len();
        if !path.is_empty() {
            path.push('/');
        }
        path.push_str(child.name);
        visit(path, child);
        name_paths(tree, child.id, path, visit);
        path.truncate(length);
    }
}

/// Copies every field of `entry` but its `guidPath` onto `target`.
fn merge(target: &mut Value, entry: &Value) {
    let (Value::Object(fields), Value::Object(changes)) = (target, entry) else {
        return;
    };
    for (name, value) in changes {
        if &**name == "guidPath" {
            continue;
        }
        match fields.iter_mut().find(|(n, _)| n == name) {
            Some((_, old)) => *old = value.clone(),
            None => fields.push((Arc::clone(name), value.clone())),
        }
    }
}
