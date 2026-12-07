// What a tool row says: the kind of work (read, search, edit, run, web, Key action), in
// words, from the provider's tool title and, for Key's own actions, the catalogue's title,
// the call's arguments and what it found. Pure.
import type { ToolItem } from "./model";
import { toolKey } from "./model";

export type ToolClass = "read" | "search" | "edit" | "run" | "web" | "key" | "plan" | "tool";

const READ_COMMANDS = new Set(["cat", "head", "tail", "less", "more", "bat", "wc", "nl", "file", "stat", "ls", "tree", "pwd"]);
const SEARCH_COMMANDS = new Set(["rg", "grep", "egrep", "ag", "ack", "find", "fd", "locate", "git-grep"]);
const READ_TOOLS = new Set(["read", "notebookread", "ls", "view"]);
const SEARCH_TOOLS = new Set(["grep", "glob", "search", "find"]);
const WEB_TOOLS = new Set(["websearch", "webfetch", "fetch"]);

/** The program a command line runs, past `cd …&&`, env assignments and `sudo`. */
export function program(command: string): string {
  const last = command.split(/&&|;|\|\|/).map((part) => part.trim()).filter(Boolean).find((part) => !/^cd\s/.test(part)) ?? command;
  const words = last.split(/\s+/).filter((word) => !/^[A-Z_][A-Z0-9_]*=/.test(word) && word !== "sudo" && word !== "env");
  const first = (words[0] ?? "").split("/").pop() ?? "";
  return first === "git" && words[1] === "grep" ? "git-grep" : first === "sed" && words[1] === "-n" ? "cat" : first;
}

const isKeyTool = (title: string) => /^mcp__key__|^key[._]/.test(title);
/** Claude's `Read /a/b.md` → ["Read", "/a/b.md"]. */
const split = (title: string) => {
  const match = /^([A-Za-z][\w-]*)(?:\s+(.+))?$/.exec(title.trim());
  return match ? { name: match[1], rest: match[2] ?? "" } : { name: title, rest: "" };
};

export function classify(item: Pick<ToolItem, "tool" | "title" | "call">): ToolClass {
  if (item.call || isKeyTool(item.title)) return "key";
  if (item.tool === "fileChange") return "edit";
  if (item.tool === "command") {
    const p = program(item.title);
    return SEARCH_COMMANDS.has(p) ? "search" : READ_COMMANDS.has(p) ? "read" : "run";
  }
  const { name } = split(item.title);
  const key = name.toLowerCase();
  if (READ_TOOLS.has(key) || /^read(ing)?\b/i.test(item.title)) return "read";
  if (SEARCH_TOOLS.has(key) || /^search(ing)?\b/i.test(item.title)) return "search";
  if (WEB_TOOLS.has(key)) return "web";
  if (key === "todowrite" || key === "exitplanmode") return "plan";
  if (/^(edit|write|multiedit|notebookedit)$/.test(key)) return "edit";
  if (key === "bash") return "run";
  return "tool";
}

const base = (path: string) => path.replace(/\/+$/, "").split("/").pop() || path;
const quote = (text: string, max = 48) => `“${text.length > max ? `${text.slice(0, max - 1)}…` : text}”`;
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** A search command's pattern: the first argument that is not a flag. */
function pattern(command: string): string | null {
  const words = command.match(/"[^"]*"|'[^']*'|\S+/g) ?? [];
  const found = words.slice(1).find((word, i, all) => !word.startsWith("-") && !(i > 0 && /^-[A-Za-z]$/.test(all[i - 1]) && /^-[egfmAB C]$/.test(all[i - 1])));
  return found ? found.replace(/^["']|["']$/g, "") : null;
}

// Verbs for catalogue titles ("Search sources and notes" → "Searched sources and notes").
const PAST: Record<string, string> = {
  get: "Read", read: "Read", list: "Listed", search: "Searched", find: "Found", open: "Opened", describe: "Described", check: "Checked",
  preview: "Previewed", add: "Added", create: "Created", update: "Updated", set: "Set", delete: "Deleted", remove: "Removed", rename: "Renamed",
  move: "Moved", import: "Imported", export: "Exported", merge: "Merged", tag: "Tagged", link: "Linked", plan: "Planned", evaluate: "Evaluated",
  suggest: "Suggested", run: "Ran", save: "Saved", close: "Closed", attach: "Attached", insert: "Inserted", replace: "Replaced", write: "Wrote",
};
const PRESENT: Record<string, string> = {
  get: "Reading", read: "Reading", list: "Listing", search: "Searching", find: "Finding", open: "Opening", describe: "Describing", check: "Checking",
  preview: "Previewing", add: "Adding", create: "Creating", update: "Updating", set: "Setting", delete: "Deleting", remove: "Removing", rename: "Renaming",
  move: "Moving", import: "Importing", export: "Exporting", merge: "Merging", run: "Running", save: "Saving", write: "Writing", insert: "Inserting",
};
function tense(title: string, running: boolean): string {
  const [verb, ...rest] = title.split(" ");
  const table = running ? PRESENT : PAST;
  const word = table[verb.toLowerCase()];
  return word ? [word, ...rest].join(" ") : title;
}
/** "library.tag.add" → "Adding tag": the verb among the name's parts, then the rest. */
function fromName(name: string, running: boolean): string {
  const parts = name.replace(/^mcp__key__|^key[._]/, "").split(/[._]/).filter((p) => p && p !== "library" && p !== "ui");
  const verb = parts.findLast((p) => (running ? PRESENT : PAST)[p.toLowerCase()]);
  const rest = parts.filter((p) => p !== verb).join(" ").replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase();
  const text = verb ? `${(running ? PRESENT : PAST)[verb.toLowerCase()]} ${rest}`.trim() : `${running ? "Running" : "Ran"} ${rest || name}`;
  return text.charAt(0).toUpperCase() + text.slice(1);
}

const QUERY_KEYS = ["query", "text", "q", "search", "term", "pattern"];
const queryOf = (input: Record<string, unknown>) => QUERY_KEYS.map((key) => input[key]).find((v): v is string => typeof v === "string" && v.trim().length > 0) ?? null;

/** Plain words for a few of Key's actions; others use the catalogue's title. */
const ids = (input: Record<string, unknown>, key = "ids") => (Array.isArray(input[key]) ? (input[key] as unknown[]).length : 0);
const names = (value: unknown) => (Array.isArray(value) ? value.filter((v): v is string => typeof v === "string").map((v) => quote(v, 40)).join(", ") : "");
const KEY_LABELS: Record<string, (q: string | null, count: number | null, item: string | null, running: boolean, input: Record<string, unknown>) => string | null> = {
  librarysourcetext: (_q, _n, item, r, input) => {
    const pages = typeof input.fromPage === "number" ? (typeof input.toPage === "number" && input.toPage !== input.fromPage ? ` pp. ${input.fromPage}–${input.toPage}` : ` from p. ${input.fromPage}`) : "";
    return r ? "Reading a source" : `Read ${item ? quote(item, 60) : "a source"}${pages}`;
  },
  annotationhighlightlist: (_q, n, _i, r) => (r ? "Reading highlights" : n !== null ? `Read ${plural(n, "highlight")}` : "Read highlights"),
  librarysourcetag: (_q, _n, _i, r, input) => {
    const n = ids(input); const add = names(input.add); const remove = names(input.remove);
    const what = n ? plural(n, "source") : "sources";
    if (add && !remove) return r ? `Tagging ${what} ${add}` : `Tagged ${what} ${add}`;
    if (remove && !add) return r ? `Untagging ${what}` : `Removed ${remove} from ${what}`;
    return r ? `Changing tags on ${what}` : `Changed tags on ${what}`;
  },
  librarycollectionsetmembership: (_q, _n, _i, r, input) => {
    const n = ids(input, "sourceIds") || ids(input);
    const out = input.present === false;
    return r ? (out ? "Taking sources out of a collection" : "Filing sources in a collection") : `${out ? "Took" : "Filed"} ${n ? plural(n, "source") : "sources"} ${out ? "out of" : "in"} a collection`;
  },
  librarycollectioncreate: (_q, _n, _i, r, input) => (r ? "Creating a collection" : `Created the collection ${typeof input.name === "string" ? quote(input.name, 40) : ""}`.trim()),
  notesave: (_q, _n, _i, r, input) => {
    const title = typeof input.title === "string" && input.title.trim() ? ` ${quote(input.title, 50)}` : "";
    const update = typeof input.id === "string" && input.id;
    const onSource = typeof input.sourceId === "string" && input.sourceId ? " on a source" : "";
    return r ? (update ? "Updating a note" : "Saving a note") : `${update ? "Updated the note" : "Saved the note"}${title}${onSource}`;
  },
  librarysourcesearch: (q, n, _i, r) => (r ? `Searching your library${q ? ` for ${quote(q)}` : ""}` : `Searched your library${q ? ` for ${quote(q)}` : ""}${n !== null ? ` — ${plural(n, "source")}` : ""}`),
  libraryfind: (q, n, _i, r) => (r ? `Searching Key${q ? ` for ${quote(q)}` : ""}` : `Searched Key${q ? ` for ${quote(q)}` : ""}${n !== null ? ` — ${plural(n, "result")}` : ""}`),
  librarysourcelist: (_q, n, _i, r) => (r ? "Listing sources" : n !== null ? `Listed ${plural(n, "source")}` : "Listed sources"),
  librarysourceget: (_q, _n, item, r) => (r ? "Reading a source" : item ? `Read ${quote(item, 60)}` : "Read a source"),
  notelist: (_q, n, _i, r) => (r ? "Listing notes" : n !== null ? `Listed ${plural(n, "note")}` : "Listed notes"),
  noteget: (_q, _n, item, r) => (r ? "Reading a note" : item ? `Read the note ${quote(item, 60)}` : "Read a note"),
  librarycollectionlist: (_q, n, _i, r) => (r ? "Listing collections" : n !== null ? `Listed ${plural(n, "collection")}` : "Listed collections"),
  librarysourceselection: (_q, n, _i, r) => (r ? "Reading your selection" : n !== null ? `Read your selection — ${plural(n, "source")}` : "Read your selection"),
  workspaceinfo: (_q, _n, item, r) => (r ? "Reading the workspace" : item ? `Read the workspace ${quote(item)}` : "Read the workspace"),
  uitabopen: (_q, _n, item, r) => (r ? "Opening a tab" : item ? `Opened ${quote(item)}` : "Opened a tab"),
};

export type ToolLabel = {
  cls: ToolClass;
  /** The row's words, e.g. "Read methods.md", "Searched your library for “peer effects” — 12 sources". */
  text: string;
  /** Monospaced part shown after the words (a command, a pattern), if any. */
  code: string | null;
  /** The full target for the tooltip and expanded view. */
  full: string;
};

export function describe(item: Pick<ToolItem, "tool" | "title" | "detail" | "status" | "call">): ToolLabel {
  const cls = classify(item);
  const running = item.status === "running";
  const full = item.title;
  if (cls === "key") {
    const call = item.call;
    const name = call?.name ?? item.title;
    const q = call ? queryOf(call.input) : null;
    const special = KEY_LABELS[toolKey(name)]?.(q, call?.count ?? null, call?.itemTitle ?? null, running && !call, (call?.input ?? {}) as Record<string, unknown>);
    if (special) return { cls, text: special, code: null, full: name };
    const words = call?.title ? tense(call.title, running && !call) : fromName(name, running && !call);
    const extra = q ? ` ${quote(q)}` : call?.itemTitle ? ` ${quote(call.itemTitle)}` : "";
    const count = call?.count !== null && call?.count !== undefined ? ` — ${plural(call.count, "result")}` : "";
    return { cls, text: `${words}${extra}${count}`, code: null, full: name };
  }
  if (item.tool === "command") {
    const p = program(item.title);
    if (cls === "search") {
      const pat = pattern(item.title);
      return { cls, text: running ? "Searching" : "Searched", code: pat ?? item.title, full };
    }
    if (cls === "read" && p !== "ls" && p !== "tree" && p !== "pwd") {
      const target = (item.title.match(/"[^"]*"|'[^']*'|\S+/g) ?? []).slice(1).filter((w) => !w.startsWith("-") && !/^\d/.test(w)).pop();
      return { cls, text: target ? `${running ? "Reading" : "Read"} ${base(target.replace(/^["']|["']$/g, ""))}` : running ? "Reading" : "Read", code: null, full };
    }
    if (cls === "read") return { cls, text: running ? "Listing files" : "Listed files", code: null, full };
    return { cls, text: running ? "Running" : "Ran", code: item.title, full };
  }
  const { name, rest } = split(item.title);
  if (cls === "edit") {
    // Codex says "Edit files" and lists the paths in its detail; Claude names the path.
    const named = rest && /[/.]/.test(rest) ? rest : "";
    const paths = (named || item.detail || "").split(/,\s*/).filter(Boolean);
    const target = paths.length > 1 ? plural(paths.length, "file") : paths[0] ? base(paths[0]) : "files";
    const verb = /^write$/i.test(name) ? (running ? "Writing" : "Wrote") : running ? "Editing" : "Edited";
    return { cls, text: `${verb} ${target}`, code: null, full: paths.join("\n") || full };
  }
  if (cls === "read") return { cls, text: `${running ? "Reading" : "Read"} ${rest ? base(rest) : item.title.replace(/^read(ing)?\s*/i, "") || "a file"}`, code: null, full };
  if (cls === "search") return { cls, text: running ? "Searching files" : "Searched files", code: rest || null, full };
  if (cls === "web") return { cls, text: name.toLowerCase() === "websearch" ? (running ? "Searching the web" : "Searched the web") : running ? "Fetching a page" : "Fetched a page", code: rest || null, full };
  if (cls === "plan") return { cls, text: running ? "Updating the plan" : "Updated the plan", code: null, full };
  return { cls, text: item.title || "Tool", code: null, full };
}

/** "Read 4 files, searched 2 times" for a group of quiet calls. */
export function groupLabel(items: Pick<ToolItem, "tool" | "title" | "call" | "status" | "detail">[]): string {
  let reads = 0;
  let searches = 0;
  for (const item of items) (classify(item) === "search" ? searches++ : reads++);
  const parts = [reads ? `Read ${plural(reads, "file")}` : null, searches ? `${reads ? "searched" : "Searched"} ${searches === 1 ? "once" : `${searches} times`}` : null];
  return parts.filter(Boolean).join(", ");
}

/** Consecutive finished reads and searches fold into one row. */
export const groupable = (item: ToolItem) => {
  const cls = classify(item);
  return (cls === "read" || cls === "search") && item.status === "completed" && item.decision === null;
};

/** What a step was for, as the trace groups it: it looked, read, changed, or couldn't. */
export type Purpose = "looked" | "read" | "changed" | "failed";
export const PURPOSE_LABEL: Record<Purpose, string> = { looked: "Looked", read: "Read", changed: "Changed", failed: "Couldn’t" };

export function purpose(item: Pick<ToolItem, "tool" | "title" | "call" | "status" | "decision" | "detail">): Purpose {
  if (item.status === "failed" || item.status === "declined" || (item.call && !item.call.ok) || item.decision === "deny") return "failed";
  const cls = classify(item);
  if (cls === "edit" || cls === "run") return "changed";
  if (cls === "key") {
    // Key's own calls say whether they change anything; an approved read is still a read.
    if (item.call ? item.call.mutates === true : item.decision === "allow" || item.decision === "auto") return "changed";
    const name = (item.call?.name ?? item.title).toLowerCase();
    return /search|find|list|query|facets|suggest/.test(name) || (item.call && queryOf(item.call.input)) ? "looked" : "read";
  }
  if (cls === "read") return "read";
  return "looked";
}

/** "pp. 4–9" when a read names pages. */
export function pagesOf(input: Record<string, unknown> | null | undefined): string | null {
  if (!input) return null;
  const from = input.fromPage ?? input.pageStart ?? input.startPage ?? input.from;
  const to = input.toPage ?? input.pageEnd ?? input.endPage ?? input.to;
  if (typeof from === "number" && typeof to === "number") return from === to ? `p. ${from}` : `pp. ${from}–${to}`;
  const pages = input.pages ?? input.pageRange ?? input.page;
  if (typeof pages === "number") return `p. ${pages}`;
  if (typeof pages === "string" && pages.trim()) return /[-–,]/.test(pages) ? `pp. ${pages.replace("-", "–")}` : `p. ${pages}`;
  if (Array.isArray(pages) && pages.length && pages.every((p) => typeof p === "number")) {
    const sorted = [...(pages as number[])].sort((a, b) => a - b);
    return sorted.length === 1 ? `p. ${sorted[0]}` : `pp. ${sorted[0]}–${sorted.at(-1)}`;
  }
  return null;
}

/** The query a step ran, if it searched. */
export const queryOfItem = (item: Pick<ToolItem, "call">) => (item.call ? queryOf(item.call.input) : null);

/** How a change was allowed, in the trace's words. */
export function allowedBy(item: Pick<ToolItem, "decision" | "via">): string | null {
  if (item.decision === null) return null;
  if (item.decision === "deny") return item.via === "never" ? "Settings say never" : item.via === "expired" ? "Stopped before you answered" : "You declined";
  switch (item.via) {
    case "thread": return "Allowed for this thread";
    case "workspace": return "Allowed in this workspace";
    case "settings": return "Allowed in Settings";
    default: return item.decision === "auto" ? "Allowed for this thread" : "You allowed";
  }
}

/** A rule's or request's label in Key's words: `mcp__key__note_save` → "Save notes",
 *  another server's `mcp__zotero__search` → "Search (zotero)". Other labels are kept. */
/** Key tools whose names do not read well word by word. */
const NAMED_TOOLS: Record<string, string> = {
  ui_context: "See what is open in Key", ui_tab_open: "Open a tab", workspace_info: "Read the workspace",
  library_find: "Search Key", library_source_search: "Search your library", library_source_selection: "Read your selection",
};

export function ruleWords(label: string): string {
  const own = /^mcp__key__(\w+)$/.exec(label.trim()) ?? /^key[._]([\w.]+)$/.exec(label.trim());
  if (own) {
    const named = NAMED_TOOLS[own[1].replace(/\./g, "_")];
    if (named) return named;
    const parts = own[1].split(/[._]/).filter((p) => p && p !== "library" && p !== "ui");
    const verbs: Record<string, string> = { get: "Read", read: "Read", list: "List", search: "Search", find: "Find", save: "Save", set: "Set", add: "Add", create: "Create", update: "Update", delete: "Delete", remove: "Remove", rename: "Rename", move: "Move", open: "Open", link: "Link", tag: "Tag", import: "Import", export: "Export", merge: "Merge", attach: "Attach", write: "Write" };
    const verb = parts.findLast((p) => verbs[p.toLowerCase()]);
    const rest = parts.filter((p) => p !== verb).join(" ").replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase();
    const noun = rest && verb && !/s$/.test(rest) && verb !== "get" && verb !== "read" ? `${rest}s` : rest;
    if (verb) return `${verbs[verb.toLowerCase()]} ${verb === "get" || verb === "read" ? (rest ? `a ${rest}` : "") : noun}`.trim();
    return rest ? `Use ${rest}` : label;
  }
  const other = /^mcp__([\w-]+)__(\w+)$/.exec(label.trim());
  if (other) { const t = other[2].replace(/_/g, " "); return `${t.charAt(0).toUpperCase()}${t.slice(1)} (${other[1]})`; }
  return label;
}
