//! org.key.pdf's engine as the host's indexer, reference worker and the reader's companion ask
//! it: `pdf_engine` through the host's packages (key_store::pdf's shapes). While the plugin is
//! off every request is refused ("PDF is turned off in Settings › Plugins") and they do without.
use key_plugin::{Payload, Plugins};
use key_store::pdf::{EngineReply, EngineRequest, decode_reply};
use std::sync::{Arc, OnceLock, Weak};

#[derive(Clone, Default)]
pub(crate) struct NativePdfService {
    packages: Arc<OnceLock<Weak<Plugins>>>,
}

impl NativePdfService {
    /// Binds the host's packages once they exist (Host::new).
    pub(crate) fn bind(&self, plugins: &Arc<Plugins>) {
        let _ = self.packages.set(Arc::downgrade(plugins));
    }

    pub(crate) fn request(&self, request: EngineRequest) -> Result<EngineReply, String> {
        self.send(request, Vec::new())
    }

    /// Analyses a paper (`Preprocess`) and closes it again: the engine keeps nothing of it.
    pub(crate) fn analyse(&self, id: String, bytes: Vec<u8>) -> Result<EngineReply, String> {
        let reply = self.send(EngineRequest::Preprocess { id: id.clone() }, bytes);
        let _ = self.request(EngineRequest::Close { id });
        reply
    }

    /// A request with a PDF's bytes (`Preprocess`, `OpenBytes`).
    pub(crate) fn send(&self, request: EngineRequest, bytes: Vec<u8>) -> Result<EngineReply, String> {
        let plugins = self.packages.get().and_then(Weak::upgrade).ok_or("The PDF engine is not ready yet")?;
        let args = serde_json::to_value(&request).map_err(|e| e.to_string())?;
        match plugins.call("pdf_engine", &args, &bytes).ok_or("Key has no PDF engine")?? {
            Payload::Binary(frame) => decode_reply(&frame)?,
            Payload::Json(_) => Err("The PDF engine answered without a reply frame".into()),
        }
    }
}
