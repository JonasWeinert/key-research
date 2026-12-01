//! The generic layer over the live catalogue: actions, describe and run.

use crate::api::Spec;
use crate::cli::{Access, Actions, Run};
use crate::error::{CliError, Result};
use crate::output::{self, Mode, Output, Style};
use crate::schema;
use crate::{Ctx, read_stdin};
use serde_json::{Map, Value, json};

pub fn matches_filter(spec: &Spec, filter: &str) -> bool {
    if let Some(prefix) = filter.strip_suffix('*') {
        return spec.name.starts_with(prefix);
    }
    let filter = filter.to_lowercase();
    spec.name.to_lowercase().contains(&filter) || spec.title.to_lowercase().contains(&filter)
}

pub fn actions(ctx: &mut Ctx, args: Actions) -> Result<()> {
    let catalogue = ctx.catalogue()?.to_vec();
    let mut listed: Vec<&Spec> = catalogue
        .iter()
        .filter(|s| args.filter.as_deref().is_none_or(|f| matches_filter(s, f)))
        .filter(|s| match args.access {
            None => true,
            Some(Access::Read) => !s.mutates,
            Some(Access::Write) => s.mutates && !s.destructive,
            Some(Access::Destructive) => s.destructive,
        })
        .collect();
    listed.sort_by(|a, b| a.name.cmp(&b.name));
    ctx.out.json(&actions_json(&listed));
    let rows: Vec<Vec<String>> = listed
        .iter()
        .map(|s| {
            let access = match s.access() {
                "read" => s.access().to_string(),
                "write" => ctx.out.paint(Style::Yellow, "write"),
                other => ctx.out.paint(Style::Red, other),
            };
            vec![s.name.clone(), access, s.title.clone()]
        })
        .collect();
    if rows.is_empty() {
        ctx.out.line("No actions match.");
    } else {
        ctx.out.table(&["ACTION", "ACCESS", "TITLE"], &rows);
        if ctx.out.tty {
            ctx.out.note(ctx.out.paint(
                Style::Dim,
                &format!("{} actions. `key describe <action>` shows one.", rows.len()),
            ));
        }
    }
    Ok(())
}

pub fn actions_json(listed: &[&Spec]) -> Value {
    json!({
        "count": listed.len(),
        "actions": listed.iter().map(|s| json!({
            "name": s.name, "title": s.title, "description": s.description, "access": s.access(), "target": s.target,
        })).collect::<Vec<_>>(),
    })
}

pub fn describe(ctx: &mut Ctx, name: &str) -> Result<()> {
    let spec = ctx.spec(name)?;
    ctx.out.json(&describe_json(&spec));
    if ctx.out.human() {
        print!("{}", describe_text(&ctx.out, &spec));
    }
    Ok(())
}

pub fn describe_json(spec: &Spec) -> Value {
    json!({
        "action": {
            "name": spec.name, "title": spec.title, "description": spec.description, "access": spec.access(),
            "target": spec.target, "mutates": spec.mutates, "destructive": spec.destructive,
        },
        "params": spec.params,
        "result": spec.result,
        "example": example_params(spec),
    })
}

fn example_params(spec: &Spec) -> Value {
    let mut example = schema::example(&spec.params, &spec.params, "", 0);
    if let Some(map) = example.as_object_mut() {
        map.remove("workspaceId");
    }
    example
}

/// A shell word, quoted only when it needs it.
fn shell_quote(text: &str) -> String {
    if !text.is_empty()
        && text
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || "-_./:@,".contains(c))
    {
        text.to_string()
    } else {
        format!("'{}'", text.replace('\'', "'\\''"))
    }
}

/// `key run <action> --a 1 --b.c x` when every value is a scalar or a list of scalars.
pub fn example_command(spec: &Spec) -> String {
    let example = example_params(spec);
    let mut flags = Vec::new();
    fn walk(prefix: &str, value: &Value, flags: &mut Vec<String>) -> bool {
        match value {
            Value::Object(map) => map.iter().all(|(k, v)| {
                walk(
                    &if prefix.is_empty() {
                        k.clone()
                    } else {
                        format!("{prefix}.{k}")
                    },
                    v,
                    flags,
                )
            }),
            Value::Array(items) if items.iter().all(|i| i.is_string() || i.is_number()) => {
                let joined: Vec<String> = items
                    .iter()
                    .map(|i| {
                        i.as_str()
                            .map(str::to_string)
                            .unwrap_or_else(|| i.to_string())
                    })
                    .collect();
                flags.push(format!("--{prefix} {}", shell_quote(&joined.join(","))));
                true
            }
            Value::String(s) => {
                flags.push(format!("--{prefix} {}", shell_quote(s)));
                true
            }
            Value::Number(_) | Value::Bool(_) => {
                flags.push(format!("--{prefix} {value}"));
                true
            }
            _ => false,
        }
    }
    if walk("", &example, &mut flags) {
        format!("key run {} {}", spec.name, flags.join(" "))
            .trim_end()
            .to_string()
    } else {
        format!(
            "key run {} --json {}",
            spec.name,
            shell_quote(&example.to_string())
        )
    }
}

pub fn describe_text(out: &Output, spec: &Spec) -> String {
    let mut text = String::new();
    let access = match spec.access() {
        "read" => "read".to_string(),
        "write" => out.paint(Style::Yellow, "write"),
        other => out.paint(Style::Red, other),
    };
    text.push_str(&format!(
        "{}  {}  {}\n",
        out.paint(Style::Bold, &spec.name),
        access,
        out.paint(Style::Dim, &spec.target)
    ));
    if !spec.title.is_empty() {
        text.push_str(&format!("{}\n", spec.title));
    }
    if !spec.description.is_empty() {
        text.push_str(&format!("\n{}\n", spec.description));
    }
    if spec.destructive {
        text.push_str("\nDestructive: Key asks before it runs, unless this client may run destructive actions without asking.\n");
    }
    let root = &spec.params;
    let required: Vec<&str> = root
        .get("required")
        .and_then(Value::as_array)
        .map(|r| r.iter().filter_map(Value::as_str).collect())
        .unwrap_or_default();
    let props = root.get("properties").and_then(Value::as_object);
    text.push_str(&format!("\n{}\n", out.paint(Style::Bold, "Parameters")));
    match props {
        Some(props) if !props.is_empty() => {
            let rows: Vec<Vec<String>> = props
                .iter()
                .map(|(name, prop)| {
                    let note = if name == "workspaceId" {
                        "filled in".to_string()
                    } else if required.contains(&name.as_str()) {
                        "required".to_string()
                    } else {
                        String::new()
                    };
                    let description = prop
                        .get("description")
                        .and_then(Value::as_str)
                        .filter(|_| name != "workspaceId")
                        .unwrap_or_default();
                    vec![
                        name.clone(),
                        schema::type_label(prop, root),
                        note,
                        description.to_string(),
                    ]
                })
                .collect();
            let table = Output {
                tty: true,
                color: false,
                ..out.clone()
            }
            .render_table(&["NAME", "TYPE", "", "DESCRIPTION"], &rows);
            for line in table.lines().skip(1) {
                text.push_str(&format!("  {line}\n"));
            }
        }
        _ => text.push_str("  none\n"),
    }
    let result = schema::type_label(&spec.result, &spec.result);
    text.push_str(&format!(
        "\n{}\n  {}\n",
        out.paint(Style::Bold, "Result"),
        if spec.result.is_null() {
            "any".into()
        } else {
            result
        }
    ));
    text.push_str(&format!(
        "\n{}\n  {}\n",
        out.paint(Style::Bold, "Example"),
        example_command(spec)
    ));
    text
}

/// Splits `key run` arguments into parameters and the output flags that can follow them.
#[derive(Debug, Default, PartialEq)]
pub struct RunArgs {
    pub json_params: Option<String>,
    pub stdin: bool,
    pub flags: Vec<String>,
    pub output_json: bool,
    pub quiet: bool,
    pub yes: bool,
}

pub fn split_run_args(args: &[String]) -> RunArgs {
    let mut parsed = RunArgs::default();
    let mut index = 0;
    while index < args.len() {
        let arg = args[index].as_str();
        match arg {
            "-" => parsed.stdin = true,
            "--json" | "--params"
                if args
                    .get(index + 1)
                    .is_some_and(|next| next.trim_start().starts_with('{')) =>
            {
                index += 1;
                parsed.json_params = Some(args[index].clone());
            }
            "--json" => parsed.output_json = true,
            "-q" | "--quiet" => parsed.quiet = true,
            "-y" | "--yes" => parsed.yes = true,
            _ if arg.starts_with("--params=") => {
                parsed.json_params = Some(arg["--params=".len()..].to_string())
            }
            _ if arg.starts_with("--json=") => {
                parsed.json_params = Some(arg["--json=".len()..].to_string())
            }
            _ => parsed.flags.push(arg.to_string()),
        }
        index += 1;
    }
    parsed
}

pub fn build_params(
    spec: &Spec,
    run: &RunArgs,
    stdin: impl FnOnce() -> Result<String>,
) -> Result<Map<String, Value>> {
    let mut params = Map::new();
    let base = match (&run.json_params, run.stdin) {
        (Some(text), _) => Some(text.clone()),
        (None, true) => Some(stdin()?),
        _ => None,
    };
    if let Some(text) = base {
        match serde_json::from_str::<Value>(&text) {
            Ok(Value::Object(map)) => params = map,
            Ok(_) => return Err(CliError::validation("Parameters must be a JSON object")),
            Err(error) => {
                return Err(CliError::validation(format!(
                    "Parameters aren't valid JSON: {error}"
                )));
            }
        }
    }
    for (key, value) in schema::params_from_args(&spec.params, &run.flags)? {
        params.insert(key, value);
    }
    Ok(params)
}

/// The confirmation for an action that answered nothing: "Delete collection: done".
pub fn done_line(title: &str) -> String {
    format!("{}: done", title.trim_end_matches('.'))
}

pub fn run(ctx: &mut Ctx, args: Run) -> Result<()> {
    let mut run = split_run_args(&args.args);
    // `key run x --json '{…}'`: clap takes `--json` as the output flag when it comes first, and
    // the object lands in the arguments. An object right there means parameters.
    if ctx.global.json
        && run.json_params.is_none()
        && args
            .args
            .first()
            .is_some_and(|a| a.trim_start().starts_with('{'))
    {
        run.json_params = Some(run.flags.remove(0));
        ctx.global.json = false;
        let tty = ctx.out.tty;
        ctx.out = Output::new(false, ctx.global.quiet, ctx.global.no_color);
        ctx.out.tty = tty;
    }
    if run.output_json || run.quiet || run.yes {
        ctx.global.json |= run.output_json;
        ctx.global.quiet |= run.quiet;
        ctx.global.yes |= run.yes;
        let tty = ctx.out.tty;
        ctx.out = Output::new(
            ctx.global.json,
            ctx.global.quiet && !ctx.global.json,
            ctx.global.no_color,
        );
        ctx.out.tty = tty;
    }
    let spec = ctx.spec(&args.action)?;
    let mut params = build_params(&spec, &run, read_stdin)?;
    if spec.takes_workspace() && !params.contains_key("workspaceId") {
        params.insert("workspaceId".into(), Value::String(ctx.workspace()?));
    }
    let result = ctx.invoke(&spec, Value::Object(params))?;
    match ctx.out.mode {
        Mode::Json => println!("{}", output::json_text(&result, ctx.out.tty)),
        // An action that answers nothing (null, "" or {}) is confirmed on a terminal and
        // prints nothing into a pipe.
        Mode::Human if output::no_content(&result) => {
            if ctx.out.tty {
                ctx.out.success(done_line(&spec.title));
            }
        }
        Mode::Human => println!("{}", output::human_value(&result)),
        Mode::Quiet => {}
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn spec() -> Spec {
        Spec::from_json(&json!({
            "name": "library.collection.create", "title": "Create collection", "description": "Create an undoable collection.",
            "target": "desktop", "mutates": true,
            "params": {"type": "object", "additionalProperties": false, "required": ["workspaceId", "name"],
                "properties": {"workspaceId": {"type": "string"}, "name": {"type": "string"}, "parentId": {"type": ["string", "null"]}}},
            "result": {"type": "object", "properties": {"id": {"type": "string"}}}
        }))
        .unwrap()
    }

    fn strings(list: &[&str]) -> Vec<String> {
        list.iter().map(|s| s.to_string()).collect()
    }

    #[test]
    fn confirms_actions_that_answer_nothing() {
        assert_eq!(done_line("Delete collection"), "Delete collection: done");
        for empty in [Value::Null, json!(""), json!({})] {
            assert!(output::no_content(&empty), "{empty}");
        }
        for some in [
            json!(0),
            json!(false),
            json!([]),
            json!({"deleted": 1}),
            json!("ok"),
        ] {
            assert!(!output::no_content(&some), "{some}");
        }
    }

    #[test]
    fn splits_run_arguments() {
        let run = split_run_args(&strings(&["--name", "Thesis", "--json", "-y"]));
        assert_eq!(
            run,
            RunArgs {
                flags: strings(&["--name", "Thesis"]),
                output_json: true,
                yes: true,
                ..RunArgs::default()
            }
        );
        let run = split_run_args(&strings(&[
            "--json",
            "{\"name\":\"A\"}",
            "--parentId",
            "null",
        ]));
        assert_eq!(run.json_params.as_deref(), Some("{\"name\":\"A\"}"));
        assert!(!run.output_json);
        assert!(split_run_args(&strings(&["-"])).stdin);
    }

    #[test]
    fn builds_params_from_json_and_flags() {
        let run = split_run_args(&strings(&[
            "--json",
            "{\"name\":\"A\"}",
            "--parentId",
            "null",
        ]));
        let params = build_params(&spec(), &run, || unreachable!()).unwrap();
        assert_eq!(
            Value::Object(params),
            json!({"name": "A", "parentId": null})
        );
        let run = split_run_args(&strings(&["-"]));
        let params =
            build_params(&spec(), &run, || Ok("{\"name\":\"From stdin\"}".into())).unwrap();
        assert_eq!(Value::Object(params), json!({"name": "From stdin"}));
        let run = split_run_args(&strings(&["-"]));
        assert!(build_params(&spec(), &run, || Ok("[1]".into())).is_err());
    }

    #[test]
    fn describes_with_an_example() {
        let text = describe_text(&Output::plain(Mode::Human), &spec());
        assert!(
            text.contains("library.collection.create  write  desktop"),
            "{text}"
        );
        assert!(
            text.contains("key run library.collection.create --name 'Reading list'"),
            "{text}"
        );
        assert_eq!(
            describe_json(&spec())["example"],
            json!({"name": "Reading list"})
        );
    }

    #[test]
    fn filters_actions() {
        let spec = spec();
        assert!(matches_filter(&spec, "library.collection.*"));
        assert!(matches_filter(&spec, "create COLL"));
        assert!(matches_filter(&spec, "collection"));
        assert!(!matches_filter(&spec, "note.*"));
    }
}
