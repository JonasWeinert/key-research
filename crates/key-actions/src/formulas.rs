//! Formula language, validation and evaluation remain in key-store, shared by all callers.
use crate::desktop::{Definition, input, spec};
use serde_json::{Map, Value, json};

input!(Catalog, catalog, "store_formula_catalog", {});
input!(Status, status, "store_formula_status", {});
input!(Evaluate, evaluate, "store_formula_evaluate", { formula: String, id: Option<String>, properties: Option<Map<String, Value>>, });
input!(Analyze, analyze, "store_formula_analyze", { formula: String, name: Option<String>, });
input!(Preview, preview, "store_formula_preview", { formula: String, ids: Option<Vec<String>>, limit: Option<usize>, });
input!(Prompt, prompt, "store_formula_prompt", { description: String, });
input!(FromAnswer, from_answer, "store_formula_from_answer", { content: String, });
input!(Print, print_input, "store_formula_print", { blocks: Value, });
pub fn print(params: Value) -> Result<crate::PreparedCall, String> {
    if params.get("blocks").is_none() {
        return Err("blocks is required (null is an explicit empty block)".into());
    }
    print_input(params)
}

pub(crate) fn definitions() -> Vec<Definition> {
    let string = json!({"type":"string"});
    let object = json!({"type":"object"});
    macro_rules! action {
        ($name:literal, $title:literal, $description:literal, $props:expr, $required:expr, $result:expr, $command:literal, $run:ident) => {
            Definition {
                spec: spec(
                    $name,
                    $title,
                    $description,
                    false,
                    $props,
                    $required,
                    $result,
                ),
                command: $command,
                prepare: $run,
            }
        };
    }
    vec![
        action!(
            "database.formula.catalog",
            "Formula reference",
            "Read the formula language reference and this workspace's typed fields and properties.",
            json!({}),
            &[],
            object.clone(),
            "store_formula_catalog",
            catalog
        ),
        action!(
            "database.formula.status",
            "Formula update status",
            "Read whether stored formula values are being updated in this workspace.",
            json!({}),
            &[],
            json!({"type":"object","properties":{"updating":{"type":"boolean"}},"required":["updating"]}),
            "store_formula_status",
            status
        ),
        action!(
            "database.formula.evaluate",
            "Evaluate formula",
            "Evaluate a formula on an explicit source id or explicit property map. The existing evaluator returns value/type/text or a structured formula error without editing the source.",
            json!({"formula":string,"id":{"type":["string","null"]},"properties":{"type":["object","null"]}}),
            &["formula"],
            object.clone(),
            "store_formula_evaluate",
            evaluate
        ),
        action!(
            "database.formula.analyze",
            "Check formula",
            "Check syntax, references, types, warnings and blocks; an explicit property name additionally checks for reference cycles.",
            json!({"formula":string,"name":{"type":["string","null"]}}),
            &["formula"],
            object.clone(),
            "store_formula_analyze",
            analyze
        ),
        action!(
            "database.formula.preview",
            "Preview formula on sources",
            "Evaluate on ordered explicit source ids or the most recently added sources. The existing store clamps the default sample size and retains per-source errors.",
            json!({"formula":string,"ids":{"type":["array","null"],"items":string},"limit":{"type":["integer","null"],"minimum":0}}),
            &["formula"],
            json!({"type":"object","properties":{"rows":{"type":"array","items":object}},"required":["rows"]}),
            "store_formula_preview",
            preview
        ),
        action!(
            "database.formula.format",
            "Print formula blocks",
            "Print explicit block JSON with the existing formula printer, retaining its empty-block defaults and validation. Does not edit a formula or source.",
            json!({"blocks":{}}),
            &["blocks"],
            json!({"type":"object","properties":{"formula":string},"required":["formula"]}),
            "store_formula_print",
            print
        ),
        action!(
            "database.formula.prompt",
            "Prepare formula drafting request",
            "Build the existing formula drafting prompt with this workspace's language and fields. This only prepares data; it does not contact a model.",
            json!({"description":string}),
            &["description"],
            object.clone(),
            "store_formula_prompt",
            prompt
        ),
        action!(
            "database.formula.parseAnswer",
            "Check drafted formula",
            "Read and validate an explicit model answer with the existing formula parser and workspace checks. Does not contact a model or edit sources.",
            json!({"content":string}),
            &["content"],
            object,
            "store_formula_from_answer",
            from_answer
        ),
    ]
}
