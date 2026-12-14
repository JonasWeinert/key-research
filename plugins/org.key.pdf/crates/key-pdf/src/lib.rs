//! org.key.pdf's Rust: the PDF engine (PDFium in its own helper process, rendering, text,
//! search, the paper analysis) and the reader's page commands (docs/architecture/
//! plugin-packages.md §26).
//!
//! The reader's per-frame commands (`native_open_buffer`, `native_render`, `native_text`,
//! `native_search`, `native_hibernate`, `native_close`, `native_cancel_render`) stay host
//! commands rather than typed actions: a render answers with pixels many times a second (the
//! lead's decision). Like every package command they are refused by name while the plugin is
//! off. The host's indexer, reference worker and the reader's companion reach the engine through
//! `pdf_engine` (key_store::pdf's shapes).
//!
//! `pdf.export.annotated` (R15, export.rs): a copy of a source's PDF with its annotations written in
//! as standard PDF annotations, by a helper process.
mod engine;
mod export;
mod layout;
mod process;
mod read_aloud;

use engine::{Lane, NativePdfService, Reply, Request};
use key_plugin::{Host, Instance, Payload, arg, serde_json, serde_json::Value as Json};
use key_store::pdf::{EngineReply, EngineRequest, encode_reply};
use std::{path::PathBuf, sync::Arc};

key_plugin::register! {
    id: "org.key.pdf",
    manifest: "../../../manifest.json",
    commands: [
        "native_open_buffer", "native_render", "native_cancel_render", "native_text", "native_search",
        "native_hibernate", "native_close", "pdf_engine", "pdf_export_annotated",
        "read_aloud_start", "read_aloud_control", "read_aloud_status", "read_aloud_voices",
        "read_aloud_set_command",
    ],
    start: Pdf::start,
    // Read Aloud (read_aloud.rs): the reader's sentences spoken by the system (key-speech).
    actions: {
        "pdf.readAloud.start" => "read_aloud_start",
        "pdf.readAloud.control" => "read_aloud_control",
        "pdf.readAloud.status" => "read_aloud_status",
        "pdf.readAloud.voices" => "read_aloud_voices",
        "pdf.export.annotated" => "pdf_export_annotated",
    },
    workspace: [],
    helper: Some(helper),
}

/// The helper processes the engine runs from the host's executable: the interactive PDFium
/// process, the whole-document extraction (`--key-preprocess-helper INPUT OUTPUT`) and the
/// layout helper (`--key-layout-helper`, `--key-layout-regions`: layout.rs).
fn helper() -> Option<i32> {
    process::maybe_run_interactive_helper().or_else(run_extraction_helper).or_else(export::run_helper).or_else(layout::maybe_run)
}

fn run_extraction_helper() -> Option<i32> {
    let mut arguments = std::env::args_os().skip(1);
    if arguments.next().as_deref() != Some(std::ffi::OsStr::new("--key-preprocess-helper")) {
        return None;
    }
    let (Some(input), Some(output)) = (arguments.next().map(PathBuf::from), arguments.next().map(PathBuf::from)) else {
        eprintln!("missing preprocessing input or output path");
        return Some(2);
    };
    match engine::preprocess_file_to_sidecar(&input, &output) {
        Ok(()) => Some(0),
        Err(error) => {
            eprintln!("{error}");
            Some(1)
        }
    }
}

struct Pdf {
    service: NativePdfService,
    read_aloud: read_aloud::ReadAloud,
    store: key_plugin::Store,
}

impl Pdf {
    fn start(host: &Host) -> Result<Arc<dyn Instance>, String> {
        Ok(Arc::new(Pdf { service: NativePdfService::start(), read_aloud: read_aloud::ReadAloud::default(), store: host.store.clone() }))
    }

    /// `pdf_engine`: the indexer, the reference worker, the reader's companion. Each request
    /// takes the lane of the thread that asks (`Lane::of_current_thread`): the reader's pages
    /// and finds go before background work in the engine's one queue.
    fn engine(&self, request: EngineRequest, input: &[u8]) -> Result<EngineReply, String> {
        let bytes = || input.to_vec();
        let lane = Lane::of_current_thread();
        let service = &self.service;
        let reply = match request {
            EngineRequest::Preprocess { id } => service.request_in(lane, |reply| Request::Preprocess { id, bytes: bytes(), path: None, reply })?,
            EngineRequest::OpenFile { id, path } => service.request_in(lane, |reply| Request::OpenFile { id, path, reply })?,
            EngineRequest::OpenBytes { id } => service.request_in(lane, |reply| Request::OpenBytes { id, bytes: bytes(), reply })?,
            EngineRequest::Text { id, page } => service.request_in(lane, |reply| Request::Text { id, page, reply })?,
            EngineRequest::Render { id, page, width, height } => {
                // Its own ids (bit 61): the reader's renders count up from 1, finds carry bit 62.
                static NEXT: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(1 << 61);
                let request_id = NEXT.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
                let cancellation = service.render_cancellation(request_id);
                let reply = service.request_in(lane, |reply| Request::Render {
                    request_id,
                    id,
                    page,
                    width,
                    height,
                    x: 0,
                    y: 0,
                    rect_width: width,
                    rect_height: height,
                    cancellation,
                    reply,
                });
                service.finish_render(request_id);
                reply?
            }
            EngineRequest::Search { id, query } => service.search(lane, id, query)?,
            EngineRequest::SearchPages { pages, query } => return engine::search_pages(&pages, &query).map(EngineReply::Search),
            EngineRequest::Hibernate { id } => service.request_in(lane, |reply| Request::Hibernate { id, reply })?,
            EngineRequest::Close { id } => service.request_in(lane, |reply| Request::Close { id, reply })?,
        };
        Ok(match reply {
            Reply::Preprocessing(analysis) => EngineReply::Preprocessing(analysis),
            Reply::Document(document) => EngineReply::Document(document),
            Reply::Pixels(pixels) => EngineReply::Pixels(pixels),
            Reply::Text(text) => EngineReply::Text(text),
            Reply::Search(matches) => EngineReply::Search(matches),
            Reply::Hibernated => EngineReply::Hibernated,
            Reply::Closed => EngineReply::Closed,
        })
    }

    fn render(&self, args: &Json) -> Result<Vec<u8>, String> {
        let request_id: u64 = arg(args, "requestId")?;
        let (id, page): (String, usize) = (arg(args, "id")?, arg(args, "page")?);
        let (width, height, x, y): (u32, u32, u32, u32) = (arg(args, "width")?, arg(args, "height")?, arg(args, "x")?, arg(args, "y")?);
        let (rect_width, rect_height): (u32, u32) = (arg(args, "rectWidth")?, arg(args, "rectHeight")?);
        let cancellation = self.service.render_cancellation(request_id);
        #[cfg(debug_assertions)]
        eprintln!("native_render begin request={request_id} page={page} raster={width}x{height} rect={x},{y} {rect_width}x{rect_height}");
        let result = self.service.request(|reply| Request::Render { request_id, id, page, width, height, x, y, rect_width, rect_height, cancellation, reply });
        self.service.finish_render(request_id);
        #[cfg(debug_assertions)]
        match &result {
            Ok(Reply::Pixels(pixels)) => eprintln!("native_render end request={request_id} bytes={}", pixels.len()),
            Ok(_) => eprintln!("native_render end request={request_id} unexpected reply"),
            Err(error) => eprintln!("native_render end request={request_id} error={error}"),
        }
        match result? {
            Reply::Pixels(pixels) => Ok(pixels),
            _ => Err("native PDFium returned an unexpected render reply".to_owned()),
        }
    }

    fn json(&self, command: &str, args: &Json, input: &[u8]) -> Result<Json, String> {
        let unexpected = |what: &str| format!("native PDFium returned an unexpected {what} reply");
        let value = |v: Result<Json, serde_json::Error>| v.map_err(|e| e.to_string());
        match command {
            "native_open_buffer" => {
                let id: String = arg(args, "id")?;
                let bytes: Vec<u8> = if input.is_empty() { arg(args, "bytes")? } else { input.to_vec() };
                match self.service.request(|reply| Request::OpenBytes { id, bytes, reply })? {
                    Reply::Document(document) => value(serde_json::to_value(document)),
                    _ => Err(unexpected("open")),
                }
            }
            "native_cancel_render" => {
                self.service.cancel_render(arg(args, "requestId")?);
                Ok(Json::Null)
            }
            "native_text" => {
                let (id, page): (String, usize) = (arg(args, "id")?, arg(args, "page")?);
                match self.service.request(|reply| Request::Text { id, page, reply })? {
                    Reply::Text(text) => value(serde_json::to_value(text)),
                    _ => Err(unexpected("text")),
                }
            }
            "native_search" => {
                let (id, query): (String, String) = (arg(args, "id")?, arg(args, "query")?);
                // The reader's find: a newer one (or `$supersede`) cancels it between pages.
                match self.service.search(Lane::Reader, id, query)? {
                    Reply::Search(results) => value(serde_json::to_value(results)),
                    _ => Err(unexpected("search")),
                }
            }
            "native_hibernate" => {
                let id: String = arg(args, "id")?;
                match self.service.request(|reply| Request::Hibernate { id, reply })? {
                    Reply::Hibernated => Ok(Json::Null),
                    _ => Err(unexpected("hibernate")),
                }
            }
            "native_close" => {
                let id: String = arg(args, "id")?;
                match self.service.request(|reply| Request::Close { id, reply })? {
                    Reply::Closed => Ok(Json::Null),
                    _ => Err(unexpected("close")),
                }
            }
            _ => Err(format!("No such command {command}")),
        }
    }
}

impl Instance for Pdf {
    fn dispatch(&self, command: &str, args: &Json) -> Option<Result<Json, String>> {
        self.call(command, args, &[]).map(|r| {
            r.and_then(|payload| match payload {
                Payload::Json(json) => Ok(json),
                Payload::Binary(_) => Err(format!("{command} answers with bytes")),
            })
        })
    }

    fn call(&self, command: &str, args: &Json, input: &[u8]) -> Option<Result<Payload, String>> {
        Some(match command {
            "native_render" => self.render(args).map(Payload::Binary),
            "pdf_export_annotated" => export::export(&self.store, args).map(Payload::Json),
            "pdf_engine" => key_plugin::serde_json::from_value::<EngineRequest>(args.clone())
                .map_err(|e| e.to_string())
                .map(|request| Payload::Binary(encode_reply(&self.engine(request, input)))),
            "native_open_buffer" | "native_cancel_render" | "native_text" | "native_search" | "native_hibernate" | "native_close" => {
                self.json(command, args, input).map(Payload::Json)
            }
            "read_aloud_start" => self.read_aloud.start(args).map(Payload::Json),
            "read_aloud_control" => self.read_aloud.control(args).map(Payload::Json),
            "read_aloud_status" => Ok(Payload::Json(self.read_aloud.status())),
            "read_aloud_voices" => Ok(Payload::Json(read_aloud::ReadAloud::voices())),
            "read_aloud_set_command" => self.read_aloud.set_command(args).map(Payload::Json),
            _ => return None,
        })
    }
}
