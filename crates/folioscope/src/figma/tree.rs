// SPDX-License-Identifier: AGPL-3.0-or-later

//! The node tree of a decoded `.fig`: nodes by id, children in layer order, blobs and images.

use std::collections::{HashMap, HashSet};
use std::fmt;

use crate::MAX_DEPTH;
use crate::figma::FigFile;
use crate::kiwi::Value;

/// A node's GUID: the editing session that created it and a counter within that session,
/// written `session:local` (`12:34`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub struct NodeId {
    pub session: u32,
    pub local: u32,
}

impl fmt::Display for NodeId {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{}:{}", self.session, self.local)
    }
}

impl std::str::FromStr for NodeId {
    type Err = String;

    fn from_str(s: &str) -> Result<Self, Self::Err> {
        let (session, local) = s
            .split_once(':')
            .ok_or_else(|| format!("{s:?} is not a node id like 12:34"))?;
        Ok(NodeId {
            session: session.parse().map_err(|e| format!("{s:?}: {e}"))?,
            local: local.parse().map_err(|e| format!("{s:?}: {e}"))?,
        })
    }
}

/// One entry of `nodeChanges`; `value` holds every other field.
pub struct Node<'a> {
    pub id: NodeId,
    pub kind: &'a str,
    pub name: &'a str,
    pub value: &'a Value,
}

/// The nodes of a file that are not removed, and each node's children, found from the
/// `parentIndex` every node carries (a `.fig` stores a flat list, not a tree).
pub struct Tree<'a> {
    file: &'a FigFile,
    nodes: HashMap<NodeId, Node<'a>>,
    children: HashMap<NodeId, Vec<NodeId>>,
}

impl<'a> Tree<'a> {
    #[must_use]
    pub fn new(file: &'a FigFile) -> Self {
        let mut nodes = HashMap::new();
        let mut children: HashMap<NodeId, Vec<(&str, NodeId)>> = HashMap::new();
        for value in file
            .message
            .get("nodeChanges")
            .map_or(&[][..], Value::as_array)
        {
            if value.get("phase").and_then(Value::as_str) == Some("REMOVED") {
                continue;
            }
            let Some(id) = value.get("guid").and_then(node_id) else {
                continue;
            };
            if let Some(parent) = value.get("parentIndex") {
                let position = parent.get("position").and_then(Value::as_str).unwrap_or("");
                if let Some(parent_id) = parent.get("guid").and_then(node_id) {
                    children.entry(parent_id).or_default().push((position, id));
                }
            }
            let kind = value.get("type").and_then(Value::as_str).unwrap_or("NONE");
            let name = value.get("name").and_then(Value::as_str).unwrap_or("");
            nodes.insert(
                id,
                Node {
                    id,
                    kind,
                    name,
                    value,
                },
            );
        }
        let mut children = children
            .into_iter()
            .map(|(parent, mut list)| {
                // Figma orders siblings by comparing their position keys as strings.
                list.sort_by(|a, b| a.0.cmp(b.0));
                (parent, list.into_iter().map(|(_, id)| id).collect())
            })
            .collect();
        untangle(&mut children);
        Self {
            file,
            nodes,
            children,
        }
    }

    #[must_use]
    pub fn get(&self, id: NodeId) -> Option<&Node<'a>> {
        self.nodes.get(&id)
    }

    /// Every node, in no particular order.
    pub fn nodes(&self) -> impl Iterator<Item = &Node<'a>> {
        self.nodes.values()
    }

    /// The children of `id` in layer order, the bottom one first.
    pub fn children(&self, id: NodeId) -> impl Iterator<Item = &Node<'a>> {
        self.children
            .get(&id)
            .into_iter()
            .flatten()
            .filter_map(|child| self.nodes.get(child))
    }

    /// Bytes of `Message.blobs[index]`: path commands, vector networks…
    #[must_use]
    pub fn blob(&self, index: u32) -> Option<&'a [u8]> {
        match self
            .file
            .message
            .get("blobs")?
            .as_array()
            .get(index as usize)?
            .get("bytes")?
        {
            Value::Bytes(bytes) => Some(bytes),
            _ => None,
        }
    }

    /// An `images/<sha1>` entry of the archive, by the 20-byte hash stored in an image paint.
    #[must_use]
    pub fn image(&self, hash: &[u8]) -> Option<&'a [u8]> {
        self.file
            .images
            .get(&helpers4::hex::encode(hash))
            .map(Vec::as_slice)
    }
}

/// Makes the parent links a tree, whatever the file says. Every node names its parent, and
/// nothing stops a file from listing a node twice, under itself or under one of its own
/// descendants: a node met a second time, or deeper than [`MAX_DEPTH`](crate::MAX_DEPTH), is taken
/// out of its parent's children, so every walk over the tree ends.
fn untangle(children: &mut HashMap<NodeId, Vec<NodeId>>) {
    let listed: HashSet<NodeId> = children.values().flatten().copied().collect();
    // From the nodes nothing lists (the document), then from what only a loop reaches. Sorted, so
    // that the same file always loses the same links.
    let (mut roots, mut rest): (Vec<NodeId>, Vec<NodeId>) = children
        .keys()
        .copied()
        .partition(|id| !listed.contains(id));
    roots.sort_unstable_by_key(|id| (id.session, id.local));
    rest.sort_unstable_by_key(|id| (id.session, id.local));
    let mut seen = HashSet::new();
    for start in roots.into_iter().chain(rest) {
        if !seen.insert(start) {
            continue;
        }
        let mut stack = vec![(start, 0)];
        while let Some((id, depth)) = stack.pop() {
            let Some(list) = children.get_mut(&id) else {
                continue;
            };
            list.retain(|&child| {
                let kept = depth < MAX_DEPTH && seen.insert(child);
                if kept {
                    stack.push((child, depth + 1));
                }
                kept
            });
        }
    }
}

/// `None` for a missing GUID and for `0xFFFFFFFF:0xFFFFFFFF`, Figma's "no node" sentinel.
#[must_use]
pub fn node_id(guid: &Value) -> Option<NodeId> {
    let session = guid.get("sessionID")?.as_u32()?;
    let local = guid.get("localID")?.as_u32()?;
    if session == u32::MAX && local == u32::MAX {
        return None;
    }
    Some(NodeId { session, local })
}
