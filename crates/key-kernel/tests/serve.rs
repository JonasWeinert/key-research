//! The kernel's request thread never waits on the person: a Keychain prompt for
//! `secrets.unlock` runs off it, and the requests after it are answered meanwhile.
use key_kernel::host::{Host, read_frame, write_frame};
use key_kernel::secrets::{Backend, FileKey, KeyStore, SecretStore};
use key_kernel::{Audit, Kernel, Registry};
use serde_json::{Value, json};
use std::io::Cursor;
use std::path::PathBuf;

/// A key store whose read takes as long as a person answering a Keychain prompt.
struct Prompt(FileKey);
impl KeyStore for Prompt {
    fn load(&self) -> Result<Option<[u8; 32]>, String> {
        std::thread::sleep(std::time::Duration::from_millis(400));
        self.0.load()
    }
    fn save(&self, key: &[u8; 32]) -> Result<(), String> {
        self.0.save(key)
    }
}

#[test]
fn an_unlock_waiting_on_the_keychain_does_not_hold_other_requests() {
    let dir = tempfile::tempdir().unwrap();
    SecretStore::open(dir.path().into(), Backend::Local).set("openai", "sk-abcdef1234").unwrap();
    // Kept by another kind of build: locked until the person unlocks.
    let secrets = SecretStore::with_keys(dir.path().join("secrets.json"), Backend::Keychain, Box::new(Prompt(FileKey(dir.path().join("secrets.key")))));
    assert!(secrets.status().locked);
    let first_party = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../plugins/first-party");
    let mut host = Host::new(Kernel::new(Registry::load_dir(&first_party).unwrap(), Audit::memory(), None), Some(secrets));
    let mut input = Vec::new();
    for (id, command) in [(1, "secrets.unlock"), (2, "kernel.status"), (3, "secrets.unlock"), (4, "plugins.list")] {
        write_frame(&mut input, &json!({"id": id, "command": command, "args": {}})).unwrap();
    }
    let mut output = Vec::new();
    host.serve(&mut Cursor::new(input), &mut output).unwrap();
    let mut reader = Cursor::new(output);
    let replies: Vec<Value> = std::iter::from_fn(|| read_frame(&mut reader).unwrap()).filter(|f| f["id"] != 0).collect();
    let order: Vec<u64> = replies.iter().map(|r| r["id"].as_u64().unwrap()).collect();
    assert_eq!(order, [2, 4, 1, 3], "the others were answered while the prompt was open");
    for reply in &replies[2..] {
        assert_eq!(reply["ok"], true, "{reply}");
        assert_eq!(reply["result"]["locked"], false, "{reply}");
    }
}
