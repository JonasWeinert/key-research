//! The headless CLI (`key-office-host actions`, `key-office-host run`): the same actions, on a
//! router of its own with nobody listening for events, for scripts and agents.
//!
//! ```text
//! key-office-host actions [--kind docx|pptx]
//! key-office-host run <action> [<file>] [--json '<params>'] [--save | --out <path>] [--password <pw>]
//! key-office-host run --steps '<[{action, params}]>' [<file>] [--save | --out <path>]
//! ```
//!
//! With a file, it is opened first and its `doc` goes into the parameters (and every step's);
//! `--save` writes it back, `--out` writes it elsewhere; without either, changes are dropped
//! (the answer says `unsaved: true`). Without a file, a step that makes or opens a document is
//! the one `--out` saves. The answer is one JSON line on stdout, `{"result": …}` (and `saved`);
//! a failure is a message on stderr and exit code 1; wrong usage exit code 2.

use std::sync::Arc;

use key_office_kit::host::{Router, StartHost};
use key_office_kit::ipc::{Discard, Sink};
use serde_json::{Value, json};

const USAGE: &str = "usage: key-office-host actions [--kind docx|pptx]\n       key-office-host run <action> [<file>] [--json '<params>'] [--save | --out <path>] [--password <pw>]\n       key-office-host run --steps '<[{\"action\": …, \"params\": {…}}]>' [<file>] [--save | --out <path>]";

struct Options {
    action: Option<String>,
    file: Option<String>,
    params: Value,
    steps: Option<Value>,
    save: bool,
    out: Option<String>,
    password: Option<String>,
}

fn parse(args: &[String]) -> Result<Options, String> {
    let mut o = Options { action: None, file: None, params: json!({}), steps: None, save: false, out: None, password: None };
    let mut it = args.iter();
    while let Some(a) = it.next() {
        let mut value = |name: &str| it.next().cloned().ok_or_else(|| format!("{name} needs a value"));
        match a.as_str() {
            "--json" | "--params" => {
                let raw = value(a)?;
                o.params = serde_json::from_str(&raw).map_err(|e| format!("--json: {e}"))?;
                if !o.params.is_object() {
                    return Err("--json must be an object".into());
                }
            }
            "--params-file" => {
                let path = value(a)?;
                let raw = std::fs::read_to_string(&path).map_err(|e| format!("{path}: {e}"))?;
                o.params = serde_json::from_str(&raw).map_err(|e| format!("{path}: {e}"))?;
            }
            "--steps" => o.steps = Some(serde_json::from_str(&value(a)?).map_err(|e| format!("--steps: {e}"))?),
            "--save" => o.save = true,
            "--out" => o.out = Some(value(a)?),
            "--password" => o.password = Some(value(a)?),
            s if s.starts_with("--") => return Err(format!("unknown option {s}")),
            s if o.action.is_none() && o.steps.is_none() && !looks_like_file(s) => o.action = Some(s.to_string()),
            s if o.file.is_none() => o.file = Some(s.to_string()),
            s => return Err(format!("unexpected {s}")),
        }
    }
    if o.action.is_none() && o.steps.is_none() {
        return Err("name an action (key-office-host actions lists them) or pass --steps".into());
    }
    if o.save && o.out.is_some() {
        return Err("--save or --out, not both".into());
    }
    Ok(o)
}

/// An action's name has a dot and no path separator or file extension of a document.
fn looks_like_file(s: &str) -> bool {
    s.contains('/') || std::path::Path::new(s).is_file()
}

/// `key-office-host actions …`: prints the catalogue.
pub fn actions(args: &[String]) -> i32 {
    let kind = args.iter().position(|a| a == "--kind").and_then(|i| args.get(i + 1)).map(String::as_str);
    print(&crate::catalog(kind));
    0
}

/// `key-office-host run …`: runs an action (or steps) headless and prints its answer.
pub fn run(args: &[String], start: StartHost) -> i32 {
    let o = match parse(args) {
        Ok(o) => o,
        Err(e) => {
            eprintln!("key-office-host run: {e}\n{USAGE}");
            return 2;
        }
    };
    let sink: Arc<dyn Sink> = Arc::new(Discard);
    let router: Router = start(sink);
    let client = router.client();
    let result = run_on(&client, &o);
    router.close();
    match result {
        Ok(v) => {
            print(&v);
            0
        }
        Err(e) => {
            eprintln!("{e}");
            1
        }
    }
}

fn print(v: &Value) {
    use std::io::Write;
    let mut out = std::io::stdout().lock();
    let _ = serde_json::to_writer(&mut out, v).and_then(|()| out.write_all(b"\n").map_err(serde_json::Error::io)).map(|()| out.flush());
}

fn run_on(client: &key_office_kit::host::Client, o: &Options) -> Result<Value, String> {
    let mut doc = None;
    if let Some(file) = &o.file {
        let mut open = json!({"path": file});
        if let Some(pw) = &o.password {
            open["password"] = json!(pw);
        }
        doc = crate::run(client, "document.open", open)?["doc"].as_u64();
    }
    let (result, doc) = match (&o.steps, &o.action) {
        (Some(steps), _) => {
            let mut params = json!({"steps": steps});
            if let Some(d) = doc {
                params["doc"] = json!(d);
            }
            let v = crate::run(client, "actions.batch", params)?;
            let d = v["doc"].as_u64().or(doc);
            (v, d)
        }
        (None, Some(action)) => {
            let mut params = o.params.clone();
            if let Some(d) = doc.filter(|_| crate::takes_doc(action) && params.get("doc").is_none()) {
                params["doc"] = json!(d);
            }
            let v = crate::run(client, action, params)?;
            let d = v.get("doc").and_then(Value::as_u64).or(doc);
            (v, d)
        }
        (None, None) => return Err("nothing to run".into()),
    };
    let mut out = json!({"result": result});
    if let Some(d) = doc {
        let dirty = crate::run(client, "document.info", json!({"doc": d})).map(|i| i["dirty"] == json!(true)).unwrap_or(false);
        if o.save || o.out.is_some() {
            let mut save = json!({"doc": d});
            if let Some(path) = &o.out {
                save["path"] = json!(path);
            }
            out["saved"] = crate::run(client, "document.save", save)?["path"].clone();
        } else if dirty {
            out["unsaved"] = json!(true);
        }
        let _ = crate::run(client, "document.close", json!({"doc": d}));
    }
    Ok(out)
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod tests {
    use super::*;

    fn args(s: &[&str]) -> Vec<String> {
        s.iter().map(|x| x.to_string()).collect()
    }

    #[test]
    fn the_command_line_names_an_action_its_file_and_where_it_goes() {
        let o = parse(&args(&["text.find", "/tmp/x.docx", "--json", r#"{"text": "kiln"}"#, "--out", "/tmp/y.docx"])).unwrap();
        assert_eq!((o.action.as_deref(), o.file.as_deref(), o.out.as_deref()), (Some("text.find"), Some("/tmp/x.docx"), Some("/tmp/y.docx")));
        assert_eq!(o.params["text"], "kiln");
        assert!(parse(&args(&["--save", "--out", "a", "x.y"])).is_err());
        assert!(parse(&args(&["text.find", "--json", "[]"])).is_err());
        assert!(parse(&args(&[])).is_err());
        let o = parse(&args(&["--steps", r#"[{"action": "document.info"}]"#, "/tmp/d.pptx", "--save"])).unwrap();
        assert!(o.steps.is_some() && o.save && o.file.as_deref() == Some("/tmp/d.pptx"));
    }
}
