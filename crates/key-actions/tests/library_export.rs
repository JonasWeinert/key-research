mod common;
use common::{exact, rejected};
use serde_json::json;

#[test]
fn naming_mirror_and_markdown_actions_prepare_exact_existing_commands() {
    exact(&[
        ("library.fileNames.rules", "store_file_naming", json!({})),
        (
            "library.fileNames.saveRules",
            "store_file_naming",
            json!({"rules":{"template":"{year}"}}),
        ),
        (
            "library.fileNames.preview",
            "store_file_naming_preview",
            json!({"rules":{"template":"x"},"ids":null}),
        ),
        (
            "library.fileNames.renamePlan",
            "store_file_rename_plan",
            json!({"ids":["s"]}),
        ),
        (
            "library.fileNames.renamePlan",
            "store_file_rename_plan",
            json!({"rules":{},"folders":["d"]}),
        ),
        (
            "library.fileNames.renameApply",
            "store_file_rename_apply",
            json!({"renames":[{"from":"a","to":"b"}]}),
        ),
        (
            "library.fileNames.readablePaths",
            "store_file_readable_paths",
            json!({"ids":["s"]}),
        ),
        (
            "library.fileNames.readableNames",
            "store_file_readable_names",
            json!({"ids":[]}),
        ),
        (
            "library.fileMirror.get",
            "store_file_mirror_config",
            json!({}),
        ),
        (
            "library.fileMirror.configure",
            "store_file_mirror",
            json!({"config":{"enabled":false}}),
        ),
        ("library.fileMirror.run", "store_file_mirror_run", json!({})),
        (
            "library.export.markdown.config",
            "store_md_export_config",
            json!({}),
        ),
        (
            "library.export.markdown.configure",
            "store_md_export_config",
            json!({"config":{"folder":null}}),
        ),
        (
            "library.export.markdown.preview",
            "store_md_export_preview",
            json!({"sourceId":"s"}),
        ),
        (
            "library.export.markdown.run",
            "store_md_export_run",
            json!({"notes":true,"force":false}),
        ),
        (
            "library.export.markdown.run",
            "store_md_export_run",
            json!({"ids":["s"],"force":true,"changedOnly":null,"collectionId":null}),
        ),
        (
            "library.export.markdown.render",
            "store_md_export_render",
            json!({"collectionId":"c","path":"/tmp/x.md"}),
        ),
        (
            "library.export.markdown.status",
            "store_md_export_status",
            json!({}),
        ),
        (
            "library.export.markdown.restore",
            "store_md_export_restore",
            json!({}),
        ),
        (
            "library.export.markdown.restore",
            "store_md_export_restore",
            json!({"ids":["s"]}),
        ),
    ]);
}

#[test]
fn naming_mirror_and_markdown_actions_keep_reads_and_saves_apart() {
    rejected(&[
        ("library.fileNames.rules", json!({"rules":{}})),
        ("library.fileNames.saveRules", json!({})),
        ("library.fileMirror.get", json!({"config":{}})),
        ("library.fileMirror.configure", json!({})),
        ("library.export.markdown.config", json!({"config":{}})),
        ("library.export.markdown.configure", json!({})),
        ("library.fileNames.renameApply", json!({"renames":{}})),
        ("library.fileNames.readableNames", json!({})),
        ("library.export.markdown.run", json!({"all":true})),
        ("library.export.markdown.render", json!({"ids":"s"})),
    ]);
}
