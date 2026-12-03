//! Request routing every engine shares. One [`Router`] per process (or per dev WebSocket
//! connection): it answers `render.*` itself on the shared [`Renderer`] and hands everything else
//! to the engine that owns the document (by `doc`), or that opens the file (by `path`, `name` or
//! `format`). Each engine runs its commands in order on its own command thread.

use std::collections::HashMap;
use std::sync::atomic::{AtomicU64, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex, mpsc};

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
    shared: Arc<Shared>,
}

/// The lower-case extension of a path or file name.
fn ext(s: &str) -> Option<String> {
    let name = s.rsplit(['/', '\\']).next()?;
    name.rsplit_once('.').map(|(_, e)| e.to_ascii_lowercase())
}

/// What a router and the [`Client`]s it hands out share.
struct Shared {
    backends: Vec<Arc<dyn Backend>>,
    renderer: Arc<Renderer>,
    /// Every frame the engines and the renderer send: answers to the router's own calls
    /// ([`Client::call`]) are taken out, everything else goes to the app.
    sink: Arc<Tap>,
    extension: Option<Arc<dyn Extension>>,
    next: AtomicU64,
}

/// Commands a layer above the engines answers (Key's office actions, `actions.*`): it runs
/// them by calling the engines through a [`Client`], as the app would, and answers through it.
pub trait Extension: Send + Sync {
    /// Whether it answers `command` (checked before the engines are asked).
    fn handles(&self, command: &str) -> bool;
    /// Answers the request (from any thread, through `client.respond`). It must not wait for an
    /// engine on the reader's thread: calls go to another thread first.
    fn handle(&self, client: Client, env: Envelope, bin: Vec<u8>);
}

/// Calls the router's engines from inside the process, as the app does over the protocol. Its
/// calls block until answered, so they never run on an engine's command thread.
#[derive(Clone)]
pub struct Client(Arc<Shared>);

/// Ids of the router's own calls, apart from any the app uses.
const INTERNAL_IDS: u64 = 1 << 62;
/// How long one inner call may take (a large document's save).
const CALL_TIMEOUT: std::time::Duration = std::time::Duration::from_secs(600);

/// The sink every engine sends through: frames answering a [`Client::call`] go to its waiter.
struct Tap {
    out: Arc<dyn Sink>,
    waiting: AtomicUsize,
    pending: Mutex<HashMap<u64, mpsc::Sender<Result<Reply, String>>>>,
}

impl Sink for Tap {
    fn send(&self, frame: Vec<u8>) {
        // Only while a call waits: every tile goes through here.
        if self.waiting.load(Ordering::Acquire) > 0
            && let Some(id) = crate::ipc::frame_id(&frame).filter(|id| *id >= INTERNAL_IDS)
        {
            let tx = self.pending.lock().unwrap_or_else(std::sync::PoisonError::into_inner).remove(&id);
            if let Some(tx) = tx {
                if let Some((_, result)) = crate::ipc::decode_response(&frame) {
                    let _ = tx.send(result);
                }
                return;
            }
        }
        self.out.send(frame);
    }
}

impl Client {
    /// One request to the engines (or the router), answered here: the result and any bytes.
    /// A patch in the answer goes on to the app as a `doc.patch` event, so an editor showing
    /// the document follows what the call changed.
    pub fn call(&self, command: &str, args: Value, bin: Vec<u8>) -> Result<Reply, String> {
        let shared = &self.0;
        let id = INTERNAL_IDS + shared.next.fetch_add(1, Ordering::Relaxed);
        let (tx, rx) = mpsc::channel();
        shared.sink.pending.lock().unwrap_or_else(std::sync::PoisonError::into_inner).insert(id, tx);
        shared.sink.waiting.fetch_add(1, Ordering::AcqRel);
        let env = Envelope { id, command: command.to_string(), args, binary_length: bin.len(), headers: Default::default() };
        shared.route(env, bin);
        let answer = rx.recv_timeout(CALL_TIMEOUT);
        shared.sink.waiting.fetch_sub(1, Ordering::AcqRel);
        let reply = match answer {
            Ok(r) => r,
            Err(_) => {
                shared.sink.pending.lock().unwrap_or_else(std::sync::PoisonError::into_inner).remove(&id);
                Err(format!("{command}: no answer from the engine"))
            }
        }?;
        if let Some(patch) = reply.result.get("patch").filter(|p| p.get("doc").is_some_and(Value::is_u64)) {
            self.event(&json!({"event": "doc.patch", "patch": patch}));
        }
        Ok(reply)
    }

    /// Answers a request the app sent.
    pub fn respond(&self, id: u64, result: Result<Reply, String>) {
        self.0.sink.out.send(encode_response(id, result));
    }

    /// Sends the app an event.
    pub fn event(&self, event: &Value) {
        self.0.sink.out.send(crate::ipc::encode_event(event));
    }

    /// The engine kind ("docx", "pptx") that owns an open document.
    pub fn kind_of(&self, doc: DocId) -> Option<&'static str> {
        self.0.renderer.ids().owner(doc)
    }

    /// The engines, in order: their kinds and the extensions they open.
    pub fn engines(&self) -> Vec<(&'static str, &'static [&'static str])> {
        self.0.backends.iter().map(|b| (b.kind(), b.extensions())).collect()
    }
}

impl Router {
    /// The renderer, then each engine on it, in order: the first one answers requests that name
    /// no document and no format.
    pub fn new(sink: Arc<dyn Sink>, engines: &[StartBackend]) -> Router {
        Router::with_extension(sink, engines, None)
    }

    /// As [`Router::new`], with a layer that answers some commands above the engines.
    pub fn with_extension(sink: Arc<dyn Sink>, engines: &[StartBackend], extension: Option<Arc<dyn Extension>>) -> Router {
        let tap = Arc::new(Tap { out: sink, waiting: AtomicUsize::new(0), pending: Mutex::new(HashMap::new()) });
        let through: Arc<dyn Sink> = tap.clone();
        let renderer = Renderer::start(through.clone());
        // Proofing's events (words the browser's checker is wanted for, dictionary changes).
        let events = tap.clone();
        crate::proof::set_events(Box::new(move |e| events.out.send(crate::ipc::encode_event(e))));
        let backends = engines.iter().map(|start| start(renderer.clone(), through.clone())).collect();
        Router { shared: Arc::new(Shared { backends, renderer, sink: tap, extension, next: AtomicU64::new(1) }) }
    }

    pub fn renderer(&self) -> &Arc<Renderer> {
        &self.shared.renderer
    }

    /// A client that calls this router's engines from inside the process.
    pub fn client(&self) -> Client {
        Client(self.shared.clone())
    }

    pub fn handle(&self, env: Envelope, bin: Vec<u8>) {
        if let Some(ext) = self.shared.extension.as_ref().filter(|x| x.handles(&env.command)) {
            ext.handle(self.client(), env, bin);
            return;
        }
        self.shared.route(env, bin);
    }

    /// Stops taking requests, lets each engine's command thread finish (autosaves under way,
    /// recovery copies settled), then stops the renderer.
    pub fn close(&self) {
        for b in &self.shared.backends {
            b.close();
        }
        self.shared.renderer.close();
    }
}

impl Shared {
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

    fn send(&self, id: u64, result: Result<Reply, String>) {
        // Through the tap: the answer to an inner call goes to its waiter.
        self.sink.send(encode_response(id, result));
    }

    fn route(&self, env: Envelope, bin: Vec<u8>) {
        match env.command.as_str() {
            "render.tile" | "render.thumb" => match Job::parse(&env.command, &env.args) {
                Ok(job) => {
                    let prio = Prio::parse(&job, &env.args);
                    self.renderer.submit(env.id, job, prio);
                }
                Err(e) => self.send(env.id, Err(e)),
            },
            // Answered at once on this thread: they only change what the render workers do next.
            "render.cancel" | "render.release" | "render.stats" => {
                let result = self.render_control(&env.command, &env.args);
                self.send(env.id, result);
            }
            // Answered at once on this thread: a command thread may wait for the verdicts.
            "proof.configure" | "proof.wanted" | "proof.verdicts" => {
                let result = crate::proof::router_command(&env.command, &env.args).unwrap_or_else(|| Err("not a proofing command".into()));
                self.send(env.id, result.map(Reply::json));
            }
            "host_priority_table" => self.send(env.id, Ok(Reply::json(self.priority_table()))),
            "host.engines" => {
                let list: Vec<Value> = self.backends.iter().map(|b| json!({"kind": b.kind(), "extensions": b.extensions()})).collect();
                self.send(env.id, Ok(Reply::json(json!(list))));
            }
            _ => {
                let id = env.id;
                let sent = match self.backend_for(&env.args).cloned() {
                    Some(b) => b.submit(env, bin),
                    None => false,
                };
                if !sent {
                    self.send(id, Err("the host is shutting down".into()));
                }
            }
        }
    }

    fn priority_table(&self) -> Value {
        let mut classes = json!({"render.tile": "visible", "render.thumb": "background", "render.cancel": "interactive", "render.release": "interactive", "render.stats": "background"});
        for b in &self.backends {
            if let (Some(c), Some(more)) = (classes.as_object_mut(), b.priorities().as_object()) {
                c.extend(more.clone());
            }
        }
        json!({"default": "interactive", "classes": classes, "slowPrefixes": ["doc.", "cite.list", "actions.run"], "quick": []})
    }

    fn render_control(&self, command: &str, a: &Value) -> Result<Reply, String> {
        if command == "render.stats" {
            return Ok(Reply::json(self.renderer.stats()));
        }
        let doc = a.get("doc").and_then(Value::as_u64).ok_or("`doc` is required")? as DocId;
        if command == "render.release" {
            return Ok(Reply::json(json!({"cancelled": self.renderer.release(doc)})));
        }
        // `tiles`: [{page, scale, tx, ty}]; `thumbs`: [page, …] or `true` (every waiting
        // thumbnail). Neither: every waiting job of the document.
        let places: Option<Vec<TilePlace>> = a.get("tiles").and_then(Value::as_array).map(|list| {
            list.iter()
                .filter_map(|t| {
                    let n = |k: &str| t.get(k).and_then(Value::as_f64);
                    Some((doc, n("page")? as usize, (n("scale")? as f32).to_bits(), n("tx")? as u32, n("ty")? as u32))
                })
                .collect()
        });
        let thumbs: Option<Option<Vec<usize>>> = match a.get("thumbs") {
            Some(Value::Array(pages)) => {
                Some(Some(pages.iter().filter_map(Value::as_f64).filter(|p| (0.0..1e6).contains(p)).map(|p| p as usize).collect()))
            }
            Some(Value::Bool(true)) => Some(None),
            _ => None,
        };
        let cancelled = match (&places, &thumbs) {
            (None, None) => self.renderer.cancel(doc, None),
            _ => {
                places.as_deref().map_or(0, |p| self.renderer.cancel(doc, Some(p)))
                    + thumbs.as_ref().map_or(0, |pages| self.renderer.cancel_thumbs(doc, pages.as_deref()))
            }
        };
        Ok(Reply::json(json!({"cancelled": cancelled})))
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
