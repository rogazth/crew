//! A page as an agent reads it: Chromium's accessibility tree, cut down to what
//! a person would name, as indented text with a uid on each node an action can
//! reach. The same format and rules as the window's
//! `electron/browser/ax-snapshot.ts`, so an agent reads one page the same in
//! either browser:
//!
//! ```text
//! uid=3_7 button "Place order"
//! uid=3_8 textbox "Email" value="ada@example.com" required
//! ```
//!
//! Out-of-process iframes (another site's) have trees of their own; each is
//! placed under its `<iframe>` node, and its uids remember the frame's session.
//!
//! An element keeps its uid from one snapshot of the page to the next, so what
//! an agent read before an action still names it after, and two snapshots can
//! be compared line by line.

use std::collections::{HashMap, HashSet};

use serde_json::Value;

/// Past this the page is a feed or a table dump, and the rest is noise the model pays for.
const MAX_LINES: usize = 2000;
const MAX_NAME: usize = 150;

/// Wrappers that carry nothing when they have no name of their own; their children move up.
const TRANSPARENT: &[&str] = &["none", "generic", "presentation", "LabelText", "LineBreak", "MenuListPopup", "Section"];
/// A field shows its value on its own line; its inner editor would repeat it.
const LEAF: &[&str] = &["textbox", "searchbox", "InlineTextBox"];

/// What a uid stands for: a DOM node in one frame's session.
#[derive(Clone, Debug, PartialEq)]
pub struct UidTarget {
    pub session: String,
    /// A same-site frame of that session it is in; `None` for the session's main frame.
    pub frame: Option<String>,
    /// The document of the session it is in ([`FrameTree::document`]).
    pub document: String,
    pub backend_id: i64,
    /// `button "Place order"`, for messages.
    pub label: String,
}

#[derive(Debug, Default)]
pub struct Snapshot {
    pub text: String,
    pub uids: HashMap<String, UidTarget>,
}

/// One frame's `Accessibility.getFullAXTree` nodes.
pub struct FrameTree {
    pub session: String,
    /// A same-site frame of the session; `None` for its main frame.
    pub frame: Option<String>,
    /// The loader of the session's document: node ids mean something only within it.
    pub document: String,
    pub nodes: Vec<Value>,
    /// The tree (an index into the list) and the `<iframe>` node in it that
    /// shows this frame; `None` for the page's own tree.
    pub owner: Option<(usize, i64)>,
}

/// "3_7": the snapshot the node first showed up in, then its place among that one's new nodes.
pub fn parse_uid(uid: &str) -> Option<(u64, u64)> {
    let (snapshot, index) = uid.trim().split_once('_')?;
    let digits = |s: &str| !s.is_empty() && s.bytes().all(|b| b.is_ascii_digit());
    if !digits(snapshot) || !digits(index) {
        return None;
    }
    Some((snapshot.parse().ok()?, index.parse().ok()?))
}

/// An `AXValue`'s value as text, the way JavaScript's `String()` writes a string or a number.
fn value_text(value: &Value) -> String {
    match &value["value"] {
        Value::String(text) => text.clone(),
        Value::Number(number) => number.to_string(),
        _ => String::new(),
    }
}

fn clean(text: &str) -> String {
    let flat = text.split_whitespace().collect::<Vec<_>>().join(" ");
    let cut =
        if flat.chars().count() > MAX_NAME { format!("{}…", flat.chars().take(MAX_NAME).collect::<String>()) } else { flat };
    cut.replace('\\', "\\\\").replace('"', "\\\"")
}

fn props(node: &Value) -> HashMap<String, Value> {
    node["properties"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|prop| Some((prop["name"].as_str()?.to_string(), prop["value"]["value"].clone())))
        .collect()
}

/// The states worth a word, in a fixed order so two snapshots of one page diff cleanly.
fn attributes(node: &Value, role: &str) -> Vec<String> {
    let p = props(node);
    let is = |name: &str, wanted: &Value| p.get(name) == Some(wanted);
    let yes = Value::Bool(true);
    let mut out = Vec::new();
    let value = clean(&value_text(&node["value"]));
    if !value.is_empty() {
        out.push(format!("value=\"{value}\""));
    }
    if let Some(level) = p.get("level").and_then(Value::as_f64) {
        out.push(if level.fract() == 0.0 { format!("level={}", level as i64) } else { format!("level={level}") });
    }
    if let Some(url) = p.get("url").and_then(Value::as_str) {
        let web = url.get(..5).is_some_and(|head| head.eq_ignore_ascii_case("http:"))
            || url.get(..6).is_some_and(|head| head.eq_ignore_ascii_case("https:"));
        // A data: image or a blob is bytes, not a place anyone goes.
        if web && (role == "link" || role == "RootWebArea") {
            out.push(format!("url=\"{}\"", clean(url)));
        }
    }
    if is("focused", &yes) {
        out.push("focused".into());
    }
    if is("disabled", &yes) {
        out.push("disabled".into());
    }
    let checked = p.get("checked").filter(|value| !value.is_null()).or_else(|| p.get("pressed"));
    match checked {
        Some(Value::Bool(true)) => out.push("checked".into()),
        Some(Value::String(state)) if state == "true" => out.push("checked".into()),
        Some(Value::String(state)) if state == "mixed" => out.push("mixed".into()),
        _ => {}
    }
    if is("selected", &yes) {
        out.push("selected".into());
    }
    if is("expanded", &yes) {
        out.push("expanded".into());
    }
    if is("required", &yes) {
        out.push("required".into());
    }
    if is("readonly", &yes) && role != "RootWebArea" {
        out.push("readonly".into());
    }
    if is("multiline", &yes) {
        out.push("multiline".into());
    }
    if is("invalid", &Value::String("true".into())) {
        out.push("invalid".into());
    }
    out
}

struct Walker<'a> {
    trees: &'a [FrameTree],
    by_id: Vec<HashMap<&'a str, &'a Value>>,
    snapshot: u64,
    /// The uids of the last snapshot, by document and node.
    before: HashMap<(&'a str, i64), &'a str>,
    lines: Vec<String>,
    uids: HashMap<String, UidTarget>,
    skipped: usize,
}

impl<'a> Walker<'a> {
    fn node(&self, tree: usize, id: &str) -> Option<&'a Value> {
        self.by_id[tree].get(id).copied()
    }

    fn children(node: &'a Value) -> impl Iterator<Item = &'a str> {
        node["childIds"].as_array().into_iter().flatten().filter_map(Value::as_str)
    }

    /// Names of the non-text nodes directly under `node`, reached through the transparent ones.
    fn labels_under(&self, tree: usize, node: &'a Value) -> HashSet<String> {
        let mut names = HashSet::new();
        let mut stack: Vec<(&str, usize)> = Self::children(node).map(|child| (child, 0)).collect();
        stack.reverse();
        while let Some((id, depth)) = stack.pop() {
            let Some(found) = self.node(tree, id) else { continue };
            if depth > 3 {
                continue;
            }
            let role = value_text(&found["role"]);
            let name = value_text(&found["name"]).trim().to_string();
            let ignored = found["ignored"] == Value::Bool(true);
            if !ignored && role != "StaticText" && !name.is_empty() {
                names.insert(name);
            }
            if ignored || TRANSPARENT.contains(&role.as_str()) {
                let mut more: Vec<(&str, usize)> = Self::children(found).map(|child| (child, depth + 1)).collect();
                more.reverse();
                stack.extend(more);
            }
        }
        names
    }

    fn walk(&mut self, tree: usize, node: &'a Value, depth: usize, heading: &str, siblings: &HashSet<String>) {
        let role = value_text(&node["role"]);
        let name = value_text(&node["name"]);
        let text = name.trim();
        if role == "InlineTextBox" {
            return;
        }
        let ignored = node["ignored"] == Value::Bool(true);
        let quiet = ignored
            || (TRANSPARENT.contains(&role.as_str()) && text.is_empty())
            || (role == "image" && text.is_empty())
            // Text that only repeats its link's or its field's name.
            || (role == "StaticText" && (text.is_empty() || text == heading || siblings.contains(text)));
        let mut child_depth = depth;
        let mut child_heading = heading.to_string();
        if !quiet {
            if self.lines.len() >= MAX_LINES {
                self.skipped += 1;
            } else {
                let mut parts = Vec::new();
                if let Some(backend_id) = node["backendDOMNodeId"].as_i64() {
                    let document = self.trees[tree].document.as_str();
                    // Two nodes of the tree may stand for one element: the first keeps its uid.
                    let kept = self.before.get(&(document, backend_id)).filter(|uid| !self.uids.contains_key(**uid));
                    let uid = kept.map_or_else(|| format!("{}_{}", self.snapshot, self.uids.len()), |uid| uid.to_string());
                    let label = if text.is_empty() { role.clone() } else { format!("{role} \"{}\"", clean(text)) };
                    let (session, frame) = (self.trees[tree].session.clone(), self.trees[tree].frame.clone());
                    self.uids
                        .insert(uid.clone(), UidTarget { session, frame, document: document.to_string(), backend_id, label });
                    parts.push(format!("uid={uid}"));
                }
                parts.push(if role.is_empty() { "unknown".into() } else { role.clone() });
                if !text.is_empty() {
                    parts.push(format!("\"{}\"", clean(text)));
                }
                parts.extend(attributes(node, &role));
                self.lines.push(format!("{}{}", "  ".repeat(depth), parts.join(" ")));
            }
            child_depth = depth + 1;
            child_heading = text.to_string();
        }
        if LEAF.contains(&role.as_str()) {
            return;
        }
        // Ignored and transparent nodes pass their own siblings' names down, since their children now stand beside them.
        let mut child_siblings = self.labels_under(tree, node);
        if quiet {
            child_siblings.extend(siblings.iter().cloned());
        }
        for child in Self::children(node) {
            if let Some(child) = self.node(tree, child) {
                self.walk(tree, child, child_depth, &child_heading, &child_siblings);
            }
        }
        // The frames this `<iframe>` shows, in their own processes.
        if let Some(backend_id) = node["backendDOMNodeId"].as_i64() {
            let owned: Vec<usize> =
                (0..self.trees.len()).filter(|&index| self.trees[index].owner == Some((tree, backend_id))).collect();
            for index in owned {
                if let Some(root) = root_of(&self.by_id[index], &self.trees[index].nodes) {
                    self.walk(index, root, child_depth, &child_heading, &HashSet::new());
                }
            }
        }
    }
}

fn root_of<'a>(by_id: &HashMap<&str, &'a Value>, nodes: &'a [Value]) -> Option<&'a Value> {
    nodes.iter().find(|node| node["parentId"].as_str().is_none_or(|parent| !by_id.contains_key(parent)))
}

/// The page's tree (the first) with every frame's tree under its `<iframe>`.
/// `before` are the uids of the tab's last snapshot, which its elements keep.
pub fn format(trees: &[FrameTree], snapshot: u64, before: &HashMap<String, UidTarget>) -> Snapshot {
    let by_id: Vec<HashMap<&str, &Value>> =
        trees.iter().map(|tree| tree.nodes.iter().filter_map(|node| Some((node["nodeId"].as_str()?, node))).collect()).collect();
    let mut walker = Walker {
        trees,
        by_id,
        snapshot,
        before: before.iter().map(|(uid, node)| ((node.document.as_str(), node.backend_id), uid.as_str())).collect(),
        lines: Vec::new(),
        uids: HashMap::new(),
        skipped: 0,
    };
    if let Some(root) = trees.first().and_then(|tree| root_of(&walker.by_id[0], &tree.nodes)) {
        walker.walk(0, root, 0, "", &HashSet::new());
    }
    if walker.skipped > 0 {
        walker.lines.push(format!(
            "… {} more nodes not shown; the page is long. Use browser_evaluate to read a part of it.",
            walker.skipped
        ));
    }
    Snapshot { text: walker.lines.join("\n"), uids: walker.uids }
}

#[cfg(test)]
mod unit {
    use super::*;
    use serde_json::json;

    /// The window's own fixture: Electron's `Accessibility.getFullAXTree` of a checkout form.
    fn checkout() -> Vec<FrameTree> {
        let nodes: Vec<Value> =
            serde_json::from_str(include_str!("../../../../electron/browser/fixtures/checkout-ax.json")).unwrap();
        vec![FrameTree { session: "page".into(), frame: None, document: "page-1".into(), nodes, owner: None }]
    }

    /// Word for word what `ax-snapshot.test.ts` expects of the same fixture.
    #[test]
    fn reads_the_window_fixture_exactly_as_the_window_does() {
        let expected = r#"uid=1_0 RootWebArea "Checkout" url="http://localhost:5173/checkout"
  uid=1_1 navigation
    uid=1_2 link "Home" url="http://localhost:5173/home"
    uid=1_3 link "Cart (2)" url="http://localhost:5173/cart"
  uid=1_4 main
    uid=1_5 heading "Checkout" level=1
    uid=1_6 StaticText "Shipping details"
    uid=1_7 form
      uid=1_8 textbox "Email" value="ada@example.com" required
      uid=1_9 textbox "Notes" multiline
      uid=1_10 combobox "Country" value="Peru"
        uid=1_11 option "Chile"
        uid=1_12 option "Peru" selected
      uid=1_13 checkbox "Save address" checked
      uid=1_14 button "Place order"
      uid=1_15 button "Cancel" disabled
    uid=1_16 paragraph
      uid=1_17 StaticText "Total:"
      uid=1_18 strong
        uid=1_19 StaticText "$42.00"
    uid=1_20 image "Logo""#;
        assert_eq!(format(&checkout(), 1, &HashMap::new()).text, expected);
    }

    #[test]
    fn uids_are_stable_for_the_same_tree_and_carry_their_node() {
        let first = format(&checkout(), 7, &HashMap::new());
        let again = format(&checkout(), 7, &HashMap::new());
        assert_eq!(first.uids, again.uids);
        let (uid, target) = first.uids.iter().find(|(_, target)| target.label == "button \"Place order\"").unwrap();
        assert!(uid.starts_with("7_"), "{uid}");
        assert_eq!(target.backend_id, 39);
        assert_eq!(parse_uid(uid), Some((7, uid[2..].parse().unwrap())));
    }

    /// What an agent read before an action names the same things after it.
    #[test]
    fn an_element_keeps_its_uid_while_its_document_lives() {
        let first = format(&checkout(), 1, &HashMap::new());
        let mut changed = checkout();
        let button = changed[0].nodes.iter_mut().find(|node| node["name"]["value"] == "Place order").unwrap();
        button["name"]["value"] = json!("Placing order");
        // The checkbox went and something else came in its place.
        let gone = changed[0].nodes.iter_mut().find(|node| node["role"]["value"] == "checkbox").unwrap();
        gone["backendDOMNodeId"] = json!(9001);
        let after = format(&changed, 2, &first.uids);
        assert!(after.text.contains("uid=1_14 button \"Placing order\""), "{}", after.text);
        assert!(after.text.contains("uid=2_13 checkbox"), "{}", after.text);
        assert!(!after.uids.contains_key("1_13"));
        let same = after.text.lines().filter(|line| first.text.lines().any(|before| before == *line)).count();
        assert_eq!(same, 19, "{}", after.text);

        // Another document's nodes may repeat the numbers of this one's.
        let mut next = checkout();
        next[0].document = "page-2".into();
        let next = format(&next, 3, &after.uids);
        assert!(next.uids.keys().all(|uid| uid.starts_with("3_")), "{}", next.text);
    }

    #[test]
    fn stops_at_the_line_cap_and_says_how_much_it_left_out() {
        let mut nodes = vec![
            json!({ "nodeId": "r", "ignored": false, "role": { "value": "RootWebArea" }, "name": { "value": "Feed" }, "childIds": [] }),
        ];
        for i in 0..2500 {
            nodes[0]["childIds"].as_array_mut().unwrap().push(json!(format!("n{i}")));
            nodes.push(json!({ "nodeId": format!("n{i}"), "parentId": "r", "ignored": false, "role": { "value": "link" },
                               "name": { "value": format!("Post {i}") }, "backendDOMNodeId": i + 10 }));
        }
        let shot = format(
            &[FrameTree { session: "p".into(), frame: None, document: "p-1".into(), nodes, owner: None }],
            1,
            &HashMap::new(),
        );
        assert_eq!(shot.text.lines().count(), 2001);
        assert!(shot.text.contains("… 501 more nodes not shown"));
        assert_eq!(shot.uids.len(), 1999);
    }

    #[test]
    fn keeps_names_on_one_line_and_quotes_escaped() {
        let nodes = vec![
            json!({ "nodeId": "1", "ignored": false, "role": { "value": "button" }, "name": { "value": "Say\n\"hi\"" }, "backendDOMNodeId": 2 }),
        ];
        assert_eq!(
            format(
                &[FrameTree { session: "p".into(), frame: None, document: "p-1".into(), nodes, owner: None }],
                1,
                &HashMap::new()
            )
            .text,
            r#"uid=1_0 button "Say \"hi\"""#
        );
    }

    #[test]
    fn a_cross_site_frame_sits_under_its_iframe_with_its_own_session() {
        let page = vec![
            json!({ "nodeId": "1", "ignored": false, "role": { "value": "RootWebArea" }, "name": { "value": "Pay" }, "childIds": ["2", "3"], "backendDOMNodeId": 1 }),
            json!({ "nodeId": "2", "parentId": "1", "ignored": false, "role": { "value": "Iframe" }, "name": { "value": "" }, "backendDOMNodeId": 40 }),
            json!({ "nodeId": "3", "parentId": "1", "ignored": false, "role": { "value": "button" }, "name": { "value": "Pay now" }, "backendDOMNodeId": 41 }),
        ];
        let card = vec![
            json!({ "nodeId": "1", "ignored": false, "role": { "value": "RootWebArea" }, "name": { "value": "card" }, "childIds": ["2"], "backendDOMNodeId": 1 }),
            json!({ "nodeId": "2", "parentId": "1", "ignored": false, "role": { "value": "textbox" }, "name": { "value": "Card number" }, "backendDOMNodeId": 5 }),
        ];
        let trees = [
            FrameTree { session: "page".into(), frame: None, document: "page-1".into(), nodes: page, owner: None },
            FrameTree { session: "card".into(), frame: None, document: "card-1".into(), nodes: card, owner: Some((0, 40)) },
        ];
        let shot = format(&trees, 2, &HashMap::new());
        assert_eq!(
            shot.text,
            "uid=2_0 RootWebArea \"Pay\"\n  uid=2_1 Iframe\n    uid=2_2 RootWebArea \"card\"\n      uid=2_3 textbox \"Card number\"\n  uid=2_4 button \"Pay now\""
        );
        assert_eq!(
            shot.uids["2_3"],
            UidTarget {
                session: "card".into(),
                frame: None,
                document: "card-1".into(),
                backend_id: 5,
                label: "textbox \"Card number\"".into()
            }
        );
        assert_eq!(shot.uids["2_4"].session, "page");
    }

    #[test]
    fn parse_uid_splits_the_snapshot_from_the_node() {
        assert_eq!(parse_uid("12_3"), Some((12, 3)));
        assert_eq!(parse_uid(" 1_0 "), Some((1, 0)));
        assert_eq!(parse_uid("button"), None);
        assert_eq!(parse_uid("1_"), None);
    }
}
