//! The command line's shape. Help text here is what `key --help` prints (golden-tested).

use clap::{Args, Parser, Subcommand, ValueEnum};

#[derive(Parser, Debug)]
#[command(
    name = "key",
    version,
    about = "Key from the command line: search, add, cite and open your library, and run any action in Key.",
    long_about = None,
    after_help = "Start with `key login`. Every action in Key is reachable through `key actions`, `key describe` and `key run`.\nDocs: docs/cli.md. Exit codes: 0 ok, 1 failure, 2 usage, 3 Key not running, 4 not paired, 5 not allowed, 6 invalid parameters, 7 not found, 8 conflict.",
    disable_help_subcommand = true,
    max_term_width = 100
)]
pub struct Cli {
    #[command(flatten)]
    pub global: Global,
    #[command(subcommand)]
    pub command: Command,
}

#[derive(Args, Debug, Clone, Default)]
#[command(next_help_heading = "Global options")]
pub struct Global {
    /// Print stable JSON instead of tables
    #[arg(long, global = true)]
    pub json: bool,
    /// Print nothing but errors
    #[arg(short, long, global = true, conflicts_with = "json")]
    pub quiet: bool,
    /// Workspace by name or id (default: the one chosen at login; also KEY_WORKSPACE)
    #[arg(short, long, global = true, value_name = "NAME|ID")]
    pub workspace: Option<String>,
    /// Local API address (default: from Key's connection file; also KEY_API_URL)
    #[arg(long, global = true, value_name = "URL")]
    pub url: Option<String>,
    /// Open Key in the background if it isn't running
    #[arg(long, global = true)]
    pub launch: bool,
    /// Don't ask before destructive actions (only when this client may run them without Key asking)
    #[arg(short, long, global = true)]
    pub yes: bool,
    /// No colour, even on a terminal (also NO_COLOR)
    #[arg(long, global = true)]
    pub no_color: bool,
}

#[derive(Subcommand, Debug)]
pub enum Command {
    /// Pair this command line with Key (Key asks you to allow it)
    Login(Login),
    /// Forget this command line's token, and remove it from Key
    Logout(Logout),
    /// Show whether Key is running, the connection, grants and version
    Status,
    /// List the workspaces this client may use, or choose the default
    Workspaces {
        #[command(subcommand)]
        command: Option<WorkspacesCommand>,
    },
    /// Search the library
    Search(Search),
    /// Add works by DOI, arXiv id, ISBN, URL or file
    Add(Add),
    /// Open a source in Key by id or search
    Open(Open),
    /// Print a source's text, page by page (pages counted from 1)
    Read(Read),
    /// Show what is open in Key's windows
    Context,
    /// Format citations and bibliographies
    Cite(Cite),
    /// Export bibliographies
    Bib {
        #[command(subcommand)]
        command: BibCommand,
    },
    /// List, create and fill collections
    Collections {
        #[command(subcommand)]
        command: Option<CollectionsCommand>,
    },
    /// List, create, add and remove tags
    Tags {
        #[command(subcommand)]
        command: Option<TagsCommand>,
    },
    /// List, read and write notes
    Notes {
        #[command(subcommand)]
        command: Option<NotesCommand>,
    },
    /// Query your databases and add rows
    Db {
        #[command(subcommand)]
        command: Option<DbCommand>,
    },
    /// Stream changes in the workspace as they happen
    Watch(Watch),
    /// List the actions this client may run
    Actions(Actions),
    /// Show an action's parameters, result and an example
    Describe {
        /// Action name, such as library.source.get
        action: String,
    },
    /// Run any action: key run <action> --param value … | --json '{…}' | - (stdin)
    #[command(
        after_help = "Parameters: --name value, --name=value, --flag, --no-flag, dotted names for nested objects (--target.section source), commas or repeats for lists. workspaceId is filled in.\nExamples:\n  key run library.source.get --id 9f1c…\n  key run library.collection.create --json '{\"name\":\"Thesis\"}'\n  echo '{\"text\":\"sleep\"}' | key run library.source.search -"
    )]
    Run(Run),
    /// Print a shell completion script (zsh, bash or fish)
    Completion {
        #[arg(value_enum)]
        shell: Shell,
    },
    /// Run Key's MCP server over stdio, for agents
    Mcp(Mcp),
}

#[derive(Args, Debug)]
pub struct Login {
    /// The name Key shows for this client (default: "key on <this Mac>")
    #[arg(long)]
    pub name: Option<String>,
    /// Ask for read-only access (you choose in Key either way)
    #[arg(long)]
    pub read_only: bool,
    /// Read a token made in Key Settings → Local API from stdin instead of pairing
    #[arg(long)]
    pub token_stdin: bool,
}

#[derive(Args, Debug)]
pub struct Read {
    /// The source: its id, or words that find it
    #[arg(required = true, num_args = 1..)]
    pub target: Vec<String>,
    /// Pages, such as 3 or 2-5 (default: from the first, as many as fit)
    #[arg(long, short)]
    pub pages: Option<String>,
}

#[derive(Args, Debug)]
pub struct Logout {
    /// Keep the client in Key; only forget the token here
    #[arg(long)]
    pub keep_client: bool,
}

#[derive(Subcommand, Debug)]
pub enum WorkspacesCommand {
    /// List workspaces (the default)
    List,
    /// Make a workspace the default for later commands
    Use {
        /// Workspace name or id
        workspace: String,
    },
}

#[derive(Args, Debug)]
pub struct Search {
    /// What to look for
    #[arg(required = true, num_args = 1..)]
    pub query: Vec<String>,
    /// Item type, such as article, book or chapter
    #[arg(long = "type", value_name = "TYPE")]
    pub item_type: Option<String>,
    /// Kind of source: reference, pdf, web, video, audio, image or file
    #[arg(long)]
    pub kind: Option<String>,
    /// Only this collection (name or id) and its subcollections
    #[arg(short, long)]
    pub collection: Option<String>,
    /// Only sources with this tag (or a tag under it)
    #[arg(short, long)]
    pub tag: Option<String>,
    /// Year or range: 2019, 2015-2020, 2015- or -2010
    #[arg(long)]
    pub year: Option<String>,
    /// Author name, or part of it
    #[arg(short, long)]
    pub author: Option<String>,
    /// How many results
    #[arg(short = 'n', long, default_value_t = 20)]
    pub limit: u32,
    /// Keyword, semantic or hybrid (default)
    #[arg(long, value_enum)]
    pub mode: Option<SearchMode>,
    /// Show the best matching passage under each result
    #[arg(short, long)]
    pub passages: bool,
}

#[derive(ValueEnum, Clone, Copy, Debug)]
pub enum SearchMode {
    Keyword,
    Semantic,
    Hybrid,
}

#[derive(Args, Debug)]
pub struct Add {
    /// DOIs, arXiv ids, ISBNs, web addresses or files
    #[arg(required = true, num_args = 1..)]
    pub items: Vec<String>,
    /// Put them in this collection (name or id)
    #[arg(short, long)]
    pub collection: Option<String>,
    /// Comma-separated tags to add
    #[arg(short, long, value_delimiter = ',')]
    pub tags: Vec<String>,
    /// Keep them in the Inbox instead of the library
    #[arg(long, conflicts_with = "collection")]
    pub inbox: bool,
    /// Don't look up metadata; add the identifier as it is
    #[arg(long)]
    pub no_lookup: bool,
}

#[derive(Args, Debug)]
pub struct Open {
    /// Id of a source, note, canvas or record, or words to search for (opens the best match)
    #[arg(required = true, num_args = 1..)]
    pub target: Vec<String>,
    /// Open it in the reader
    #[arg(short, long)]
    pub read: bool,
    /// Key window id (from `key run ui.context`); default: the workspace's front window
    #[arg(long)]
    pub window: Option<u64>,
}

#[derive(Args, Debug)]
pub struct Cite {
    /// Source ids
    #[arg(required = true, num_args = 1..)]
    pub ids: Vec<String>,
    /// Citation style id, such as apa, chicago-author-date or vancouver (default: the workspace's)
    #[arg(short, long)]
    pub style: Option<String>,
    /// Locale, such as en-GB or de-DE
    #[arg(long)]
    pub locale: Option<String>,
    /// Output format
    #[arg(short, long, value_enum, default_value_t = CiteFormat::Text)]
    pub format: CiteFormat,
    /// One in-text citation for all ids instead of a bibliography
    #[arg(short, long)]
    pub inline: bool,
    /// Also copy the result to the clipboard
    #[arg(short, long)]
    pub copy: bool,
}

#[derive(ValueEnum, Clone, Copy, Debug, PartialEq, Eq)]
pub enum CiteFormat {
    Text,
    Html,
    Bibtex,
    Biblatex,
    Ris,
    CslJson,
    KeyLink,
}

#[derive(Subcommand, Debug)]
pub enum BibCommand {
    /// Export a collection, some sources or the whole library
    Export(BibExport),
}

#[derive(Args, Debug)]
pub struct BibExport {
    /// Collection name or id (default: the whole library)
    #[arg(short, long)]
    pub collection: Option<String>,
    /// Comma-separated source ids instead of a collection
    #[arg(long, value_delimiter = ',', conflicts_with = "collection")]
    pub ids: Vec<String>,
    /// bibtex, biblatex, ris, csl-json, csv, tsv, endnote-xml or endnote-tagged
    #[arg(short, long, default_value = "bibtex")]
    pub format: String,
    /// Write to this file instead of stdout
    #[arg(short, long, value_name = "FILE")]
    pub output: Option<std::path::PathBuf>,
}

#[derive(Subcommand, Debug)]
pub enum CollectionsCommand {
    /// List collections as a tree (the default)
    List,
    /// Create a collection
    Create {
        name: String,
        /// Parent collection (name or id)
        #[arg(long)]
        parent: Option<String>,
    },
    /// Add sources to a collection
    Add {
        /// Collection name or id
        collection: String,
        #[arg(required = true, num_args = 1..)]
        ids: Vec<String>,
    },
    /// Remove sources from a collection
    Remove {
        /// Collection name or id
        collection: String,
        #[arg(required = true, num_args = 1..)]
        ids: Vec<String>,
    },
}

#[derive(Subcommand, Debug)]
pub enum TagsCommand {
    /// List tags with their counts (the default)
    List,
    /// Create a tag, optionally under a parent tag
    Create {
        name: String,
        #[arg(long)]
        parent: Option<String>,
        /// Colour name or hex, such as blue or #3478f6
        #[arg(long)]
        color: Option<String>,
    },
    /// Tag sources
    Add {
        tag: String,
        #[arg(required = true, num_args = 1..)]
        ids: Vec<String>,
    },
    /// Remove a tag from sources
    Remove {
        tag: String,
        #[arg(required = true, num_args = 1..)]
        ids: Vec<String>,
    },
}

#[derive(Subcommand, Debug)]
pub enum NotesCommand {
    /// List standalone notes, or a source's notes (the default)
    List {
        /// A source's notes instead of standalone ones
        #[arg(short, long)]
        source: Option<String>,
    },
    /// Print a note's Markdown
    Show { id: String },
    /// Append text to a note (use - to read stdin)
    Append {
        id: String,
        #[arg(required = true, num_args = 1..)]
        text: Vec<String>,
    },
    /// Write a new note (use - to read stdin)
    New {
        #[arg(long)]
        title: Option<String>,
        /// Attach it to a source
        #[arg(short, long)]
        source: Option<String>,
        #[arg(required = true, num_args = 1..)]
        text: Vec<String>,
    },
}

#[derive(Subcommand, Debug)]
pub enum DbCommand {
    /// List your databases (the default)
    List,
    /// Show a database's rows, filtered and sorted
    Query {
        /// Database name or id
        database: String,
        /// Filter: column=value, column!=value, column~text, column>n, column<n (repeatable)
        #[arg(long = "where", value_name = "FILTER")]
        filters: Vec<String>,
        /// Only rows whose text matches
        #[arg(short, long)]
        search: Option<String>,
        /// Sort by this column
        #[arg(long)]
        sort: Option<String>,
        /// Sort descending
        #[arg(long)]
        desc: bool,
        #[arg(short = 'n', long, default_value_t = 50)]
        limit: u32,
    },
    /// Add a row
    Add {
        /// Database name or id
        database: String,
        /// Cell: column=value (repeatable); the first bare value fills the title
        #[arg(long = "set", value_name = "COLUMN=VALUE")]
        cells: Vec<String>,
        /// Title of the new row
        title: Option<String>,
    },
}

#[derive(Args, Debug)]
pub struct Watch {
    /// Resume after this event id
    #[arg(long, value_name = "ID")]
    pub since: Option<String>,
    /// Only changes whose name contains this text
    #[arg(long)]
    pub filter: Option<String>,
}

#[derive(Args, Debug)]
pub struct Actions {
    /// Only names containing this text, or a namespace such as library.collection.*
    pub filter: Option<String>,
    /// Only read, write or destructive actions
    #[arg(long, value_enum)]
    pub access: Option<Access>,
}

#[derive(ValueEnum, Clone, Copy, Debug, PartialEq, Eq)]
pub enum Access {
    Read,
    Write,
    Destructive,
}

#[derive(Args, Debug)]
pub struct Run {
    /// Action name
    pub action: String,
    /// Parameters: --name value …, --json '{…}', or - to read JSON from stdin
    #[arg(
        trailing_var_arg = true,
        allow_hyphen_values = true,
        value_name = "PARAMS"
    )]
    pub args: Vec<String>,
}

#[derive(ValueEnum, Clone, Copy, Debug, PartialEq, Eq)]
pub enum Shell {
    Zsh,
    Bash,
    Fish,
}

#[derive(Args, Debug)]
pub struct Mcp {
    /// Print an MCP client configuration for this command instead of serving
    #[arg(long)]
    pub print_config: bool,
    /// List every action as a tool (default: the core set, with find and run for the rest)
    #[arg(long)]
    pub all_tools: bool,
}
