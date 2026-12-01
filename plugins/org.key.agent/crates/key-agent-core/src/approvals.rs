//! A decision authorizes exactly one immutable call. B2 must still validate the
//! action schema and resource scope at dispatch; an approval is not a tool result.
use crate::{
    protocol::{ApprovalCall, ApprovalDecision, Decision},
    sessions::{Store, validate_id},
    tools::{ActionSpec, Discovery, select_tools},
};
use serde::{Deserialize, Serialize};
use serde_json::Value;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Status {
    Pending,
    Allowed,
    Denied,
    Consumed,
    Revoked,
}
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Approval {
    pub id: String,
    pub session_id: String,
    pub context_revision: u64,
    pub action: String,
    pub arguments: Value,
    pub spec: ActionSpec,
    pub status: Status,
}
impl Approval {
    pub(crate) fn revoke(&mut self) {
        if matches!(self.status, Status::Pending | Status::Allowed) {
            self.status = Status::Revoked;
        }
    }
}

impl Store {
    pub(crate) fn revoke_after_restart(&mut self) -> Result<(), String> {
        if !self
            .state
            .approvals
            .values()
            .any(|a| matches!(a.status, Status::Pending | Status::Allowed))
        {
            return Ok(());
        }
        let mut next = self.state.clone();
        for approval in next.approvals.values_mut() {
            approval.revoke();
        }
        self.commit(next)
    }
    pub fn approval(&self, session_id: &str, approval_id: &str) -> Result<&Approval, String> {
        self.session(session_id)?;
        validate_id(approval_id)?;
        self.state
            .approvals
            .get(approval_id)
            .filter(|a| a.session_id == session_id)
            .ok_or_else(|| "Unknown session approval".into())
    }
    fn visible_spec(
        &self,
        call: &ApprovalCall,
        discovery: &Discovery,
    ) -> Result<ActionSpec, String> {
        let session = self.session(&call.session_id)?;
        if session.context_revision != call.context_revision {
            return Err("Stale approval context revision".into());
        }
        if !call.arguments.is_object() {
            return Err("Action arguments must be an object".into());
        }
        let visible = select_tools(discovery, &session.context, &session.grant)?;
        if !visible.iter().any(|tool| tool.name == call.action) {
            return Err("Action is not available in this session context".into());
        }
        discovery
            .actions
            .iter()
            .find(|spec| spec.name == call.action)
            .cloned()
            .ok_or_else(|| "Unknown action".into())
    }
    pub fn request_approval(
        &mut self,
        call: ApprovalCall,
        discovery: &Discovery,
    ) -> Result<Approval, String> {
        validate_id(&call.approval_id)?;
        if self.state.approvals.contains_key(&call.approval_id) {
            return Err("Approval identifier already used".into());
        }
        let spec = self.visible_spec(&call, discovery)?;
        let approval = Approval {
            id: call.approval_id,
            session_id: call.session_id,
            context_revision: call.context_revision,
            action: call.action,
            arguments: call.arguments,
            spec,
            status: Status::Pending,
        };
        let mut next = self.state.clone();
        next.approvals.insert(approval.id.clone(), approval.clone());
        self.commit(next)?;
        Ok(approval)
    }
    pub fn resolve_approval(
        &mut self,
        decision: ApprovalDecision,
        discovery: &Discovery,
    ) -> Result<Approval, String> {
        let current = self.approval(&decision.session_id, &decision.approval_id)?;
        if current.status != Status::Pending {
            return Err("Approval is no longer pending".into());
        }
        if decision.context_revision != current.context_revision {
            return Err("Stale approval decision".into());
        }
        let call = ApprovalCall {
            session_id: current.session_id.clone(),
            approval_id: current.id.clone(),
            context_revision: current.context_revision,
            action: current.action.clone(),
            arguments: current.arguments.clone(),
        };
        let spec = self.visible_spec(&call, discovery)?;
        if spec != current.spec {
            return Err("Action catalogue changed since the approval request".into());
        }
        let mut next = self.state.clone();
        let approval = next.approvals.get_mut(&decision.approval_id).unwrap();
        approval.status = match decision.decision {
            Decision::AllowOnce => Status::Allowed,
            Decision::Deny => Status::Denied,
        };
        let result = approval.clone();
        self.commit(next)?;
        Ok(result)
    }
    /// Consume before dispatch, then recheck live B2 authority/schema/scope at execution.
    /// A dispatch failure must not make this decision reusable.
    pub fn consume_approval(
        &mut self,
        call: ApprovalCall,
        discovery: &Discovery,
    ) -> Result<Approval, String> {
        let current = self.approval(&call.session_id, &call.approval_id)?;
        if current.status != Status::Allowed {
            return Err("Action has no unconsumed approval".into());
        }
        if call.context_revision != current.context_revision
            || call.action != current.action
            || call.arguments != current.arguments
        {
            return Err("Action does not match the approved call".into());
        }
        if self.visible_spec(&call, discovery)? != current.spec {
            return Err("Approved action catalogue changed".into());
        }
        let mut next = self.state.clone();
        let approval = next.approvals.get_mut(&call.approval_id).unwrap();
        approval.status = Status::Consumed;
        let result = approval.clone();
        self.commit(next)?;
        Ok(result)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::tools::{Context, Grant, View};
    use serde_json::json;
    use tempfile::tempdir;
    fn context() -> Context {
        Context {
            workspace_id: Some("w".into()),
            view: View::Document,
            document_kind: Some("docx".into()),
            active_resource_id: Some("doc-1".into()),
            selection: None,
            window_id: None,
        }
    }
    fn discovery() -> Discovery {
        serde_json::from_str(include_str!("../tests/fixtures/discovery.json")).unwrap()
    }
    fn session(store: &mut Store, id: &str) {
        store
            .open_session(
                id.into(),
                "Research".into(),
                Grant {
                    workspace_id: "w".into(),
                    actions: ["text.insert".into()].into(),
                    allow_mutations: true,
                },
                context(),
            )
            .unwrap();
    }
    fn call(session: &str, id: &str) -> ApprovalCall {
        ApprovalCall {
            session_id: session.into(),
            approval_id: id.into(),
            context_revision: 1,
            action: "text.insert".into(),
            arguments: json!({"doc":1,"text":"Hello"}),
        }
    }
    fn decision(session: &str, id: &str, choice: Decision) -> ApprovalDecision {
        ApprovalDecision {
            session_id: session.into(),
            approval_id: id.into(),
            context_revision: 1,
            decision: choice,
        }
    }
    #[test]
    fn approvals_allow_exactly_once_and_deny_never_consumes() {
        let root = tempdir().unwrap();
        let mut store = Store::open(root.path()).unwrap();
        session(&mut store, "s");
        let d = discovery();
        store.request_approval(call("s", "a"), &d).unwrap();
        assert!(store.consume_approval(call("s", "a"), &d).is_err());
        store
            .resolve_approval(decision("s", "a", Decision::AllowOnce), &d)
            .unwrap();
        assert!(
            store
                .resolve_approval(decision("s", "a", Decision::AllowOnce), &d)
                .is_err()
        );
        assert_eq!(
            store.consume_approval(call("s", "a"), &d).unwrap().status,
            Status::Consumed
        );
        assert!(store.consume_approval(call("s", "a"), &d).is_err());
        assert!(store.request_approval(call("s", "a"), &d).is_err());
        store.request_approval(call("s", "b"), &d).unwrap();
        store
            .resolve_approval(decision("s", "b", Decision::Deny), &d)
            .unwrap();
        assert!(store.consume_approval(call("s", "b"), &d).is_err());
    }
    #[test]
    fn approvals_bind_session_arguments_context_and_catalogue() {
        let root = tempdir().unwrap();
        let mut store = Store::open(root.path()).unwrap();
        session(&mut store, "s");
        session(&mut store, "other");
        let mut d = discovery();
        store.request_approval(call("s", "a"), &d).unwrap();
        assert!(
            store
                .resolve_approval(decision("other", "a", Decision::AllowOnce), &d)
                .is_err()
        );
        let mut stale = decision("s", "a", Decision::AllowOnce);
        stale.context_revision = 0;
        assert!(store.resolve_approval(stale, &d).is_err());
        store
            .resolve_approval(decision("s", "a", Decision::AllowOnce), &d)
            .unwrap();
        let mut changed = call("s", "a");
        changed.arguments["text"] = json!("Changed");
        assert!(store.consume_approval(changed, &d).is_err());
        d.actions[1].params["required"] = json!(["doc", "text", "anchor"]);
        assert!(store.consume_approval(call("s", "a"), &d).is_err());
        let mut ctx = context();
        ctx.view = View::Library;
        store.set_context("s", 1, ctx).unwrap();
        assert_eq!(store.approval("s", "a").unwrap().status, Status::Revoked);
        assert!(
            store
                .consume_approval(call("s", "a"), &discovery())
                .is_err()
        );
        assert!(
            store
                .request_approval(call("s", "new"), &discovery())
                .is_err()
        );
    }
    #[test]
    fn approvals_hidden_ungranted_and_changed_catalogue_requests_are_refused() {
        let root = tempdir().unwrap();
        let mut store = Store::open(root.path()).unwrap();
        session(&mut store, "s");
        let mut d = discovery();
        let mut hidden = call("s", "a");
        hidden.action = "document.outline".into();
        assert!(store.request_approval(hidden, &d).is_err());
        store.request_approval(call("s", "a"), &d).unwrap();
        d.actions[1].mutates = false;
        assert!(
            store
                .resolve_approval(decision("s", "a", Decision::AllowOnce), &d)
                .is_err()
        );
    }
    #[test]
    fn approvals_restart_revokes_pending_and_allowed_but_preserves_final_decisions() {
        let root = tempdir().unwrap();
        let mut store = Store::open(root.path()).unwrap();
        session(&mut store, "s");
        let d = discovery();
        for id in ["pending", "allowed", "denied", "consumed"] {
            store.request_approval(call("s", id), &d).unwrap();
        }
        for id in ["allowed", "consumed"] {
            store
                .resolve_approval(decision("s", id, Decision::AllowOnce), &d)
                .unwrap();
        }
        store
            .resolve_approval(decision("s", "denied", Decision::Deny), &d)
            .unwrap();
        store.consume_approval(call("s", "consumed"), &d).unwrap();
        drop(store);
        let store = Store::open(root.path()).unwrap();
        for id in ["pending", "allowed"] {
            assert_eq!(store.approval("s", id).unwrap().status, Status::Revoked);
        }
        assert_eq!(
            store.approval("s", "denied").unwrap().status,
            Status::Denied
        );
        assert_eq!(
            store.approval("s", "consumed").unwrap().status,
            Status::Consumed
        );
        drop(store);
        let store = Store::open(root.path()).unwrap();
        assert_eq!(
            store.approval("s", "allowed").unwrap().status,
            Status::Revoked
        );
    }
}
