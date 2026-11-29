//! Request routing every engine shares. One [`Router`] per process (or per dev WebSocket
//! connection): it answers `render.*` itself on the shared [`Renderer`] and hands everything else
//! to the engine that owns the document (by `doc`), or that opens the file (by `path`, `name` or
//! `format`). Each engine runs its commands in order on its own command thread.

use std::sync::Arc;

use serde_json::{Value, json};

use crate::DocId;
use crate::ipc::{Envelope, Reply, Sink, encode_response};
use crate::render::{Job, Prio, Renderer, TilePlace};

/// One engine behind the router (DOCX, PPTX, …).
pub trait Backend: Send + Sync {
    /// "docx", "pptx": the kind its document ids are allocated under ([`crate::render::Ids`]).
    fn kind(&self) -> &'static str;
    /// File extensions it opens (lower case, no dot).
    fn extensions(&self) -> &'static [&'static str];
    /// Queues a request on the engine's command thread; it answers through the sink. False when
    /// the engine is shutting down.
    fn submit(&self, env: Envelope, bin: Vec<u8>) -> bool;
    /// Stops taking requests and lets the command thread finish its writes.
    fn close(&self);
    /// Commands the bridge should class differently from `interactive` (merged into
    /// `host_priority_table`).
    fn priorities(&self) -> Value {
        json!({})
    }
}

/// Starts an engine on the process's renderer.
pub type StartBackend = fn(Arc<Renderer>, Arc<dyn Sink>) -> Arc<dyn Backend>;
/// Starts a router (one per stdio process or dev WebSocket connection).
pub type StartHost = fn(Arc<dyn Sink>) -> Router;

pub struct Router {
    backends: Vec<Arc<dyn Backend>>,
    renderer: Arc<Renderer>,
    sink: Arc<dyn Sink>,
}

/// The lower-case extension of a path or file name.
fn ext(s: &str) -> Option<String> {
    let name = s.rsplit(['/', '\\']).next()?;
    name.rsplit_once('.').map(|(_, e)| e.to_ascii_lowercase())
}

impl Router {
    /// The renderer, then each engine on it, in order: the first one answers requests that name
    /// no document and no format.
    pub fn new(sink: Arc<dyn Sink>, engines: &[StartBackend]) -> Router {
        let renderer = Renderer::start(sink.clone());
        let backends = engines.iter().map(|start| start(renderer.clone(), sink.clone())).collect();
        Router { backends, renderer, sink }
    }

    pub fn renderer(&self) -> &Arc<Renderer> {
        &self.renderer
    }

    /// The engine a request goes to: the document's owner, else the one that opens its file or
    /// format, else the first.
    fn backend_for(&self, a: &Value) -> Option<&Arc<dyn Backend>> {
        if let Some(kind) = a.get("doc").and_then(Value::as_u64).and_then(|d| self.renderer.ids().owner(d as DocId)) {
            return self.backends.iter().find(|b| b.kind() == kind);
        }
        let wanted = ["path", "name", "fileName"].iter().find_map(|k| a.get(*k).and_then(Value::as_str).and_then(ext)).or_else(|| {
            ["format", "kind"].iter().find_map(|k| a.get(*k).and_then(Value::as_str).map(|s| s.trim_start_matches('.').to_ascii_lowercase()))
        });
        wanted.and_then(|e| self.backends.iter().find(|b| b.extensions().contains(&e.as_str()) || b.kind() == e)).or_else(|| self.backends.first())
    }

    pub fn handle(&self, env: Envelope, bin: Vec<u8>) {
        match env.command.as_str() {
            "render.tile" | "render.thumb" => match Job::parse(&env.command, &env.args) {
                Ok(job) => {
                    let prio = Prio::parse(&job, &env.args);
                    self.renderer.submit(env.id, job, prio);
                }
                Err(e) => self.sink.send(encode_response(env.id, Err(e))),
            },
            // Answered at once on this thread: they only change what the render workers do next.
            "render.cancel" | "render.release" | "render.stats" => {
                let result = self.render_control(&env.command, &env.args);
                self.sink.send(encode_response(env.id, result));
            }
            "host_priority_table" => self.sink.send(encode_response(env.id, Ok(Reply::json(self.priority_table())))),
            "host.engines" => {
                let list: Vec<Value> = self.backends.iter().map(|b| json!({"kind": b.kind(), "extensions": b.extensions()})).collect();
                self.sink.send(encode_response(env.id, Ok(Reply::json(json!(list)))));
            }
            _ => {
                let id = env.id;
                let sent = match self.backend_for(&env.args).cloned() {
                    Some(b) => b.submit(env, bin),
                    None => false,
                };
                if !sent {
                    self.sink.send(encode_response(id, Err("the host is shutting down".into())));
                }
            }
        }
    }

    /// Stops taking requests, lets each engine's command thread finish (autosaves under way,
    /// recovery copies settled), then stops the renderer.
    pub fn close(&self) {
        for b in &self.backends {
            b.close();
        }
        self.renderer.close();
    }

    fn priority_table(&self) -> Value {
        let mut classes = json!({"render.tile": "visible", "render.thumb": "background", "render.cancel": "interactive", "render.release": "interactive", "render.stats": "background"});
        for b in &self.backends {
            if let (Some(c), Some(more)) = (classes.as_object_mut(), b.priorities().as_object()) {
                c.extend(more.clone());
            }
        }
        json!({"default": "interactive", "classes": classes, "slowPrefixes": ["doc.", "cite.list"], "quick": []})
    }

    fn render_control(&self, command: &str, a: &Value) -> Result<Reply, String> {
        if command == "render.stats" {
            return Ok(Reply::json(self.renderer.stats()));
        }
        let doc = a.get("doc").and_then(Value::as_u64).ok_or("`doc` is required")? as DocId;
        if command == "render.release" {
            return Ok(Reply::json(json!({"cancelled": self.renderer.release(doc)})));
        }
        // `tiles`: [{page, scale, tx, ty}] (none: every waiting job of the document).
        let places: Option<Vec<TilePlace>> = a.get("tiles").and_then(Value::as_array).map(|list| {
            list.iter()
                .filter_map(|t| {
                    let n = |k: &str| t.get(k).and_then(Value::as_f64);
                    Some((doc, n("page")? as usize, (n("scale")? as f32).to_bits(), n("tx")? as u32, n("ty")? as u32))
                })
                .collect()
        });
        Ok(Reply::json(json!({"cancelled": self.renderer.cancel(doc, places.as_deref())})))
    }
}

/// The stdio loop: frames in, the router answers on stdout. Closing stdin is the clean shutdown.
/// Returns the process's exit code.
pub fn run_stdio(start: StartHost, name: &str) -> i32 {
    let sink: Arc<dyn Sink> = Arc::new(crate::ipc::Stdout::new());
    let router = start(sink);
    let mut input = std::io::stdin().lock();
    loop {
        match crate::ipc::read_request(&mut input) {
            Ok(Some((env, bin))) => router.handle(env, bin),
            Ok(None) => break,
            Err(e) => {
                eprintln!("{name}: {e}");
                return 1;
            }
        }
    }
    router.close();
    0
}
