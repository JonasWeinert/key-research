// The library's own mutations (library.source.update/trash/delete/tag, the collection actions)
// are the org.key.library package's, tested there (plugins/org.key.library/crates/key-library-app
// /tests/library_mutations.rs). The merged single-source edit's old name is key-actions' alias.
use key_actions::{desktop_catalogue, resolve_alias};

#[test]
fn the_merged_edit_keeps_its_old_name_and_the_catalogue_is_valid() {
    assert_eq!(resolve_alias("library.source.edit"), "library.source.update");
    desktop_catalogue().validate().unwrap();
}
