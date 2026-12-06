//! Permissions a plugin requests and the user grants. A grant is per plugin, and for
//! workspace data also per workspace; page capabilities are also per site. The kernel checks
//! every call at the trust boundary (host function, worker port, webview bridge); first-party
//! Rust plugins declare the same permissions so the lint and the activity monitor can see them.
use schemars::JsonSchema;
use serde::{Deserialize, Serialize};

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PermissionRequest {
    pub permission: Permission,
    /// Shown in the grant sheet: why the plugin needs it, in one sentence.
    pub reason: String,
    /// Asked for when first used rather than at install; the plugin must cope with a refusal.
    #[serde(default)]
    pub optional: bool,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase",
    deny_unknown_fields
)]
pub enum Permission {
    /// Run catalogue actions matching these patterns (`library.source.get`, `ui.tab.*`).
    /// Mutating actions additionally need `itemsWrite` for the kinds they touch.
    Actions {
        patterns: Vec<String>,
    },
    ItemsRead {
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        kinds: Vec<String>,
    },
    ItemsWrite {
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        kinds: Vec<String>,
    },
    /// Read the bytes of files attached to items the plugin can read.
    FilesRead {
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        media_types: Vec<String>,
    },
    FilesWrite,
    AnnotationsRead,
    AnnotationsWrite,
    /// Read (or read and write) another plugin's data.
    PluginData {
        plugin: String,
        write: bool,
    },
    /// Outbound HTTPS through the kernel to these host patterns (`*.crossref.org`).
    Network {
        hosts: Vec<String>,
    },
    /// Opt-in: plain HTTP to a service on this computer (`http://127.0.0.1:<port>`,
    /// `localhost`, `[::1]`) on exactly these ports, 1024–65535: a local engine the person runs
    /// (a speech recogniser, a model server). Other private and LAN addresses stay refused.
    LocalService {
        ports: Vec<u16>,
    },
    ClipboardRead,
    ClipboardWrite,
    OpenExternalUrl,
    /// Use these native OS services through the kernel's `os.*` seams.
    Os {
        services: Vec<OsService>,
    },
    /// Store and use the plugin's own secrets (API keys) through `kernel.secrets`; never others'.
    Secrets,
    /// Send prompts to the user's configured AI provider (it may cost them money).
    Ai,
    /// Register these hooks.
    Intercept {
        hooks: Vec<String>,
    },
    /// Provide these open seams.
    Provide {
        seams: Vec<String>,
    },
    /// Stay loaded while idle (a resident slot).
    Resident,
    /// Run scheduled jobs.
    Background,
    /// Use these page capabilities on these sites through the browser add-on.
    BrowserPage {
        capabilities: Vec<PageCapability>,
        sites: Vec<String>,
    },
}

/// Native OS interfaces. Each is a kernel service in Rust behind an `os.*` seam; features
/// that use them are plugins. The Keychain is `kernel.secrets` (permission `secrets`).
#[derive(
    Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize, JsonSchema,
)]
#[serde(rename_all = "camelCase")]
pub enum OsService {
    /// The share sheet (`os.share`).
    Share,
    /// A new message in the user's mail app, with attachments (`os.mail`).
    Mail,
    /// User notifications (`os.notifications`).
    Notifications,
    /// Open and save panels for files and folders (`os.dialogs`).
    Dialogs,
    /// Open with an app, reveal in Finder (`os.files`).
    OpenWith,
    /// Drag items out of Key as files (`os.dragOut`).
    DragOut,
    /// The Services menu, in and out (`os.services`).
    SystemServices,
}

/// The fixed set of page capabilities the Key browser add-on implements. Plugins never ship
/// code to the add-on (Chrome Web Store MV3 remote-code policy); they ask for these, and their
/// site logic runs in Key as WASM over what the capability returns.
#[derive(
    Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize, JsonSchema,
)]
#[serde(rename_all = "camelCase")]
pub enum PageCapability {
    /// URL, title, `<meta>`, JSON-LD, COinS, `citation_*` tags, `<link rel>`.
    ReadMetadata,
    /// The selected text with a text-quote anchor.
    ReadSelection,
    /// A sanitized, size-bounded HTML snapshot of the page (no scripts, no form values).
    ReadDocument,
    /// DOIs, ISBNs, arXiv and PubMed ids found on the page.
    DetectIdentifiers,
    /// Capture: save the page, selection, PDF, image or link to Key.
    Clip,
    /// Insert text (a citation, a quote) at the caret in the page's focused editor.
    InsertAtCursor,
    /// Fetch a PDF through the browser's own session (existing browser-bridge job).
    FetchPdf,
    /// The caption and transcript tracks the page's video player offers (YouTube caption
    /// tracks or its transcript panel, Vimeo text tracks, TED transcripts, `<track>` files),
    /// read in the page's own context. Key parses them.
    ReadCaptions,
    /// Draw Key highlights and notes over the page.
    Annotate,
    /// Read and change citations in a web editor (panel-protocol.js: capture, insert, scan,
    /// reveal, refresh, bibliography).
    EditorCitations,
    /// Show a badge or notice on the toolbar button.
    Badge,
}
