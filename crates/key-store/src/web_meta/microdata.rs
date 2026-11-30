//! Bounded microdata reader; nested scopes belong to their itemprop, not the parent.
use crate::html_dom::{Dom, NodeId, ROOT};
use serde_json::{Map, Value, json};
use std::collections::BTreeSet;

fn insert(map: &mut Map<String, Value>, key: &str, value: Value) {
    if let Some(old) = map.get_mut(key) {
        if let Value::Array(a) = old {
            a.push(value);
        } else {
            *old = Value::Array(vec![old.clone(), value]);
        }
    } else {
        map.insert(key.into(), value);
    }
}
fn item(dom: &Dom, root: NodeId, depth: u8) -> Value {
    if depth > 12 {
        return Value::Null;
    }
    let mut map = Map::new();
    let types: Vec<_> = dom
        .attr(root, "itemtype")
        .unwrap_or("")
        .split_whitespace()
        .collect();
    map.insert("@type".into(), json!(types));
    if let Some(id) = dom.attr(root, "itemid") {
        map.insert("@id".into(), json!(id));
    }
    let mut stack: Vec<_> = dom.nodes[root].children.iter().rev().copied().collect();
    for id in dom
        .attr(root, "itemref")
        .unwrap_or("")
        .split_whitespace()
        .take(32)
    {
        if let Some(node) = dom
            .descendants(ROOT)
            .into_iter()
            .find(|&n| dom.attr(n, "id") == Some(id))
        {
            stack.push(node);
        }
    }
    let mut visited = BTreeSet::new();
    while let Some(id) = stack.pop() {
        if id == root || !visited.insert(id) {
            continue;
        }
        let scope = dom.attr(id, "itemscope").is_some();
        if let Some(props) = dom.attr(id, "itemprop") {
            let value = if scope {
                item(dom, id, depth + 1)
            } else {
                let value = match dom.tag(id) {
                    "meta" => dom.attr(id, "content"),
                    "time" => dom.attr(id, "datetime"),
                    "a" | "link" | "area" => dom.attr(id, "href"),
                    "img" | "video" | "audio" | "source" => dom.attr(id, "src"),
                    "data" | "meter" => dom.attr(id, "value"),
                    _ => None,
                }
                .map(str::to_string)
                .unwrap_or_else(|| dom.text(id));
                json!(value)
            };
            for prop in props.split_whitespace().take(16) {
                insert(&mut map, prop, value.clone());
            }
        }
        if !scope {
            stack.extend(dom.nodes[id].children.iter().rev());
        }
    }
    Value::Object(map)
}
pub(super) fn documents(dom: &Dom) -> Vec<Value> {
    dom.descendants(ROOT)
        .into_iter()
        .filter(|&id| dom.attr(id, "itemscope").is_some() && dom.attr(id, "itemtype").is_some())
        .take(1000)
        .map(|id| item(dom, id, 0))
        .collect()
}
