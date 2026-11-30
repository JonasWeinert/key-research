//! Typed file command boundary, reusable by desktop, CLI and future action catalogue.
use crate::{
    content::Encoding,
    save,
    windows::{self, Revision},
};
use serde::Deserialize;
use serde_json::Value;
use std::path::{Component, Path, PathBuf};

/// Refuse traversal and symlinked components even when their target happens to be inside.
pub fn confined(root: &Path, relative: &Path) -> Result<PathBuf, String> {
    if relative.as_os_str().is_empty()
        || relative
            .components()
            .any(|c| !matches!(c, Component::Normal(_)))
    {
        return Err("Invalid connected-folder path".into());
    }
    let root = root.canonicalize().map_err(|e| e.to_string())?;
    let mut path = root.clone();
    for part in relative.components() {
        path.push(part);
        if std::fs::symlink_metadata(&path)
            .map_err(|e| e.to_string())?
            .file_type()
            .is_symlink()
        {
            return Err("Symlinked connected-folder paths are not allowed".into());
        }
    }
    if !path
        .canonicalize()
        .map_err(|e| e.to_string())?
        .starts_with(&root)
    {
        return Err("File is outside its connected folder".into());
    }
    Ok(path)
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct ReadArgs {
    id: String,
    #[serde(default)]
    offset: u64,
    #[serde(default = "default_limit")]
    limit: usize,
    expected: Option<Revision>,
}
fn default_limit() -> usize {
    65536
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct TableArgs {
    id: String,
    delimiter: String,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct SaveArgs {
    id: String,
    text: String,
    encoding: Encoding,
    expected: Revision,
}

/// The resolver is supplied by the workspace, never by untrusted request arguments.
pub fn dispatch(
    command: &str,
    args: &Value,
    resolve: impl Fn(&str) -> Result<(PathBuf, PathBuf), String>,
) -> Option<Result<Value, String>> {
    let run = || -> Result<Value, String> {
        match command {
            "file_text_read" => {
                let a: ReadArgs =
                    serde_json::from_value(args.clone()).map_err(|e| e.to_string())?;
                let (root, relative) = resolve(&a.id)?;
                serde_json::to_value(windows::read(
                    &confined(&root, &relative)?,
                    a.offset,
                    a.limit,
                    a.expected.as_ref(),
                )?)
                .map_err(|e| e.to_string())
            }
            "file_table_read" => {
                let a: TableArgs =
                    serde_json::from_value(args.clone()).map_err(|e| e.to_string())?;
                let delimiter = match a.delimiter.as_str() {
                    "csv" => b',',
                    "tsv" => b'\t',
                    _ => return Err("Unknown table delimiter".into()),
                };
                let (root, relative) = resolve(&a.id)?;
                serde_json::to_value(crate::delimited::read(
                    &confined(&root, &relative)?,
                    delimiter,
                )?)
                .map_err(|e| e.to_string())
            }
            "file_text_save" => {
                let a: SaveArgs =
                    serde_json::from_value(args.clone()).map_err(|e| e.to_string())?;
                let (root, relative) = resolve(&a.id)?;
                serde_json::to_value(save::write(
                    &confined(&root, &relative)?,
                    &a.text,
                    a.encoding,
                    &a.expected,
                )?)
                .map_err(|e| e.to_string())
            }
            _ => unreachable!(),
        }
    };
    matches!(
        command,
        "file_text_read" | "file_text_save" | "file_table_read"
    )
    .then(run)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    #[test]
    fn commands_dispatch_scoped_read_save_and_invalid_requests() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(dir.path().join("data"), "old").unwrap();
        let resolve = |id: &str| {
            if id == "known" {
                Ok((dir.path().to_path_buf(), PathBuf::from("data")))
            } else {
                Err("Linked file not found in this workspace".into())
            }
        };
        let read = dispatch("file_text_read", &json!({"id":"known"}), resolve)
            .unwrap()
            .unwrap();
        let saved = dispatch("file_text_save", &json!({"id":"known","text":"new","encoding":read["encoding"],"expected":read["revision"]}), resolve).unwrap().unwrap();
        assert!(saved["hash"].is_string());
        assert_eq!(
            std::fs::read_to_string(dir.path().join("data")).unwrap(),
            "new"
        );
        for args in [
            json!({"id":"other-workspace"}),
            json!({"id":"known","path":"/etc/passwd"}),
        ] {
            assert!(dispatch("file_text_read", &args, resolve).unwrap().is_err());
        }
        assert!(
            dispatch(
                "file_text_save",
                &json!({"id":"known","text":"bad"}),
                resolve
            )
            .unwrap()
            .is_err()
        );
        assert!(dispatch("unrelated", &json!({}), resolve).is_none());
    }
    #[test]
    fn commands_refuse_traversal_and_symlinked_parents() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::create_dir(dir.path().join("sub")).unwrap();
        std::fs::write(dir.path().join("sub/file"), "text").unwrap();
        assert!(confined(dir.path(), Path::new("sub/file")).is_ok());
        for path in ["../escape", "/etc/passwd", "sub/../sub/file", ""] {
            assert!(confined(dir.path(), Path::new(path)).is_err());
        }
        #[cfg(unix)]
        {
            std::os::unix::fs::symlink(dir.path().join("sub"), dir.path().join("alias")).unwrap();
            assert!(confined(dir.path(), Path::new("alias/file")).is_err());
        }
    }
}
