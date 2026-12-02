//! A database's residency is the scheduler's action (the database actions themselves are
//! org.key.databases' manifest actions, tested in its package).
use key_actions::{ErrorCode, prepare};
use serde_json::json;

#[test]
fn residency_prepares_the_databases_command_and_refuses_unknown_states() {
    for state in ["shown", "warm", "putAway"] {
        let call = prepare("scheduler.residency.set", json!({"workspaceId":"one","databaseId":"db","state":state})).unwrap();
        assert_eq!((call.workspace_id.as_str(), call.command), ("one", "store_database_residency"));
        assert_eq!(call.args, json!({"databaseId":"db","state":state}));
    }
    let error = prepare("scheduler.residency.set", json!({"workspaceId":"one","databaseId":"db","state":"hidden"})).unwrap_err();
    assert_eq!(error.code, ErrorCode::InvalidParams);
}
