// Key's office actions in the main process: one registry the UI (key:office-action), the main
// process's own menus (export, print) and, later, an MCP server or Key's local API call. The
// document actions are the office host's (plugins/org.key.office/crates/key-office/actions: `actions.list`,
// `actions.run`; their catalogue in docs/office/actions.md); the ones here compose them with
// Key's library, where formatting is Key's job (key-cite in key-desktop-host): cite works in a
// document and refresh its citations and bibliography. Each one has the same shape as the host's
// (name, title, description, kinds, mutates, JSON Schema params and result), so whatever exposes
// the catalogue later lists both without telling them apart.

import { matchQuery } from "../ui/work-query";

/** One action as the catalogue describes it (the host's `Spec::describe`). */
export interface ActionSpec {
  name: string;
  title: string;
  description: string;
  /** The documents it works on: "docx", "pptx". */
  kinds: string[];
  mutates: boolean;
  params: Record<string, unknown>;
  result: Record<string, unknown>;
}

/** What the registry needs: the office host's calls and Key's library calls. */
export interface ActionHosts {
  office(command: string, args: Record<string, unknown>): Promise<{ result: unknown; binary?: Uint8Array }>;
  library<T>(command: string, args: Record<string, unknown>, workspaceId: string): Promise<T>;
  /** Key Cite for Word and LibreOffice (main/addins.ts). */
  addins?: Pick<import("./addins").OfficeAddins, "status" | "install" | "uninstall" | "setup">;
  /** Key's citation finder in a window over another app (Key Cite in Word). */
  pick?(request: { workspaceId: string; options: Record<string, unknown> }): Promise<unknown[] | null>;
  /** Shows a `key://` link in Key (Key Cite: open a cited work). */
  openLink?(url: string): void;
}

type Params = Record<string, unknown>;
type CiteItem = { id: string; locator?: string; label?: string; prefix?: string; suffix?: string; suppressAuthor?: boolean; authorOnly?: boolean; narrative?: boolean };
type Piece = { text: string; href?: string; works?: number[] };
type Formatted = { text: string; html: string };
type Rendered = { citations: (Formatted & { pieces?: Piece[]; group?: string })[]; hrefs?: string[]; bibliography?: { entries: (Formatted & { id: string })[]; hangingIndent: boolean }; noteStyle: boolean; missing: string[] };
type Listed = { citations: { id: string; kind: string; text: string; href?: string; items?: CiteItem[]; noteIndex?: number; group?: string; legacy?: boolean; repair?: boolean }[]; hasBibliography: boolean };

const str = (description: string) => ({ type: "string", description });
const doc = { type: "integer", minimum: 1, description: "The open document" };
const workspace = str("The library (workspace) whose works it cites and whose citation style it uses");
const styleProps = { style: str("A citation style id (default: the library's, Settings › Citations)"), locale: str("A locale (default: the style's or the library's)") };
const citeItem = { type: "object", properties: { id: str("The work's library id"), locator: str(""), label: str(""), prefix: str(""), suffix: str(""), suppressAuthor: { type: "boolean" }, authorOnly: { type: "boolean" }, narrative: { type: "boolean" } }, required: ["id"] };
const addinApp = { type: "string", enum: ["word", "libreoffice"], description: "The app: word or libreoffice" };
const addinResult = { type: "object", properties: { app: str(""), state: { type: "string", enum: ["no-app", "not-installed", "outdated", "pending", "installed", "disabled", "incompatible"] }, running: { type: "boolean" }, installedVersion: { type: ["string", "null"] }, bundledVersion: { type: ["string", "null"] }, localApi: { type: "object", properties: { enabled: { type: "boolean" }, port: { type: "integer" } } } }, required: ["app", "state"] };
const bibliographyMode = { type: "string", enum: ["keep", "update", "ensure"], description: "keep: leave the bibliography; update (default): rewrite it when there is one; ensure: insert one when there is none" };

/** The actions Key composes from the host's and its library's. */
const KEY_ACTIONS: (ActionSpec & { run(r: OfficeActions, p: Params): Promise<unknown> })[] = [
  {
    name: "citations.refresh",
    title: "Refresh citations",
    description: "Formats every Key citation in the document again with Key's library (key-cite: the document's order, its note numbers, the library's or the given style) and rewrites those that changed and the bibliography, in one undo step.",
    kinds: ["docx", "pptx"],
    mutates: true,
    params: { type: "object", properties: { doc, workspaceId: workspace, ...styleProps, bibliography: bibliographyMode }, required: ["doc", "workspaceId"], additionalProperties: false },
    result: { type: "object", properties: { updated: { type: "integer" }, bibliography: { type: "string", enum: ["kept", "updated", "inserted", "none"] }, missing: { type: "array", items: { type: "string" } } } },
    run: (r, p) => r.refresh(p),
  },
  {
    name: "citations.cite",
    title: "Cite works",
    description: "Cites library works in the document (a Key citation formatted by Key's library, at an anchor or a slide's shape or notes; in a footnote for a note style), then refreshes every citation and the bibliography (citations.refresh).",
    kinds: ["docx", "pptx"],
    mutates: true,
    params: {
      type: "object",
      properties: {
        doc,
        workspaceId: workspace,
        items: { type: "array", items: citeItem, description: "The works, in order" },
        anchor: str("DOCX: heading:<slug>, bookmark:<name>, start, end (default: the caret); PPTX: the slide"),
        position: { type: "string", enum: ["start", "end"] },
        slide: { type: ["integer", "string"], description: "PPTX: index or slide:<key>" },
        shape: { type: ["integer", "string"], description: "PPTX: id, name, title, body, subtitle" },
        notes: { type: "boolean", description: "PPTX: in the speaker notes" },
        replace: { type: "object", properties: { text: str("Plain text the citation takes the place of, exactly as in the document (citations.scan)"), occurrence: { type: "integer", description: "Which match of it in the body, 0-based (default 0)" } }, required: ["text"], description: "DOCX: in place of plain text" },
        ...styleProps,
        bibliography: bibliographyMode,
      },
      required: ["doc", "workspaceId", "items"],
      additionalProperties: false,
    },
    result: { type: "object", properties: { id: str("The new citation"), href: str(""), text: str("Its text after the refresh"), updated: { type: "integer" }, bibliography: { type: "string" } } },
    run: (r, p) => r.cite(p),
  },
  {
    name: "citations.scan",
    title: "Scan for plain-text citations",
    description: "Finds citations typed as plain text in a Word document (author-year \"(Doe & Roe, 2020)\", \"Doe (2020)\", numeric \"[3]\" against its reference list) and matches them against the library: each with its status (matched, ambiguous, unmatched) and the works it can mean. citations.cite with `replace` turns one into a live Key citation.",
    kinds: ["docx"],
    mutates: false,
    params: { type: "object", properties: { doc, workspaceId: workspace }, required: ["doc", "workspaceId"], additionalProperties: false },
    result: { type: "object", properties: { found: { type: "array", items: { type: "object" } }, references: { type: "array", items: { type: "object" } }, works: { type: "object", description: "The matched works by id: title, authors, year" } } },
    run: (r, p) => r.scan(p),
  },
  {
    name: "citations.pick",
    title: "Pick works to cite",
    description: "Opens Key's citation finder in a window of its own, in front of the app that asks (Key Cite in Word): search the library or online, gather works, set each one's locator, prefix and suffix, and order them. Answers the works in order, `[]` when the person removed the citation (edit), or null when they cancelled. Nothing is written to a document.",
    kinds: ["docx"],
    mutates: false,
    params: {
      type: "object",
      properties: {
        workspaceId: workspace,
        mode: { type: "string", enum: ["insert", "edit"], description: "insert a new citation (default) or edit one (offers Remove citation)" },
        initial: { type: "array", items: citeItem, description: "The citation's works, in order (edit), or works to start with" },
        query: str("Search text to start with"),
        cited: { type: "array", items: { type: "object", properties: { id: str(""), count: { type: "integer" } }, required: ["id"] }, description: "Works the document cites already, with how often" },
        context: { type: "object", properties: { before: str(""), after: str("") }, description: "Text around the place, shown with the citation" },
        styleClass: { type: "string", enum: ["in-text", "note"] },
        ...styleProps,
        documentItems: { type: "array", items: { type: "object" }, description: "CSL-JSON of the document-only works (doc: ids) among cited and initial" },
      },
      required: ["workspaceId"],
      additionalProperties: false,
    },
    result: { type: "object", properties: { items: { type: ["array", "null"], items: citeItem, description: "The works in order; [] removes the citation; null: cancelled" } }, required: ["items"] },
    run: async (r, p) => ({ items: await r.pick(p) }),
  },
  {
    name: "citations.match",
    title: "Match works with the library",
    description: "Finds which library work each given work is, as Key does for other managers' citations in its own documents: certain by identifier (DOI, PMID, PMCID, ISBN, link), Key id or the Zotero item Key synced; likely by title, first author and year. Each work is CSL-JSON as other managers' citations carry it; a Zotero item URI as its `id` or in `uris` is enough for a work Key synced from Zotero. Answers one match per work, in order: the library id, or null.",
    kinds: ["docx"],
    mutates: false,
    params: { type: "object", properties: { workspaceId: workspace, works: { type: "array", items: { type: "object" }, description: "CSL-JSON works (from a Zotero, Mendeley or EndNote citation, or a document's citation data)" } }, required: ["workspaceId", "works"], additionalProperties: false },
    result: { type: "object", properties: { matches: { type: "array", items: { type: "object", properties: { id: { type: ["string", "null"], description: "The library work, or null when none matched" }, certain: { type: "boolean", description: "false: only title, first author and year agree" }, title: str("") }, required: ["id", "certain"] } } }, required: ["matches"] },
    run: (r, p) => r.match(p),
  },
  {
    name: "citations.open",
    title: "Open a cited work in Key",
    description: "Shows a cited work in Key, as a click on a citation in Key's own documents does: `href` is the citation's `key://source/…` link (or a work's). Key comes to the front with it. For an app Key does not edit (Key Cite in Word).",
    kinds: ["docx"],
    mutates: false,
    params: { type: "object", properties: { href: str("A key://source/… link") }, required: ["href"], additionalProperties: false },
    result: { type: "object", properties: {}, required: [] },
    run: async (r, p) => r.openLink(p),
  },
  {
    name: "addins.status",
    title: "Key Cite add-in status",
    description: "Whether Key Cite, the add-in Key installs into Word or LibreOffice, is there: no-app, not-installed, outdated, pending (goes in when the app restarts), installed, disabled or incompatible; whether the app runs, the installed and bundled versions, and whether the local API it talks to is on.",
    kinds: ["docx"],
    mutates: false,
    params: { type: "object", properties: { app: addinApp }, required: ["app"], additionalProperties: false },
    result: addinResult,
    run: async (r, p) => r.addins().status(p.app),
  },
  {
    name: "addins.install",
    title: "Install Key Cite",
    description: "Installs (or updates) Key Cite in Word (its manifest in Word's add-in folder, pointing at the local API, and Key Cite in Word's Normal template while Word is closed, so new documents have the Key tab) or LibreOffice (LibreOffice's own unopkg, once LibreOffice has closed). Key Cite inserts citations in Key's format; a document can be switched to Zotero's (or in Word EndNote's), which Key builds (citations.field). The app picks it up when it next starts.",
    kinds: ["docx"],
    mutates: true,
    params: { type: "object", properties: { app: addinApp }, required: ["app"], additionalProperties: false },
    result: addinResult,
    run: async (r, p) => r.addins().install(p.app),
  },
  {
    name: "addins.uninstall",
    title: "Remove Key Cite",
    description: "Removes Key Cite from Word (its manifest, and Key Cite's parts from Word's Normal template; Key keeps a copy of the template first and leaves the rest of it as it is) or LibreOffice (LibreOffice's own unopkg). The app must be closed.",
    kinds: ["docx"],
    mutates: true,
    params: { type: "object", properties: { app: addinApp }, required: ["app"], additionalProperties: false },
    result: addinResult,
    run: async (r, p) => r.addins().uninstall(p.app),
  },
  {
    name: "addins.setup",
    title: "Set up Key Cite",
    description: "Offers Key Cite for Word or LibreOffice in Key's sheets: what it does, Install or Update, then Restart the app (a normal quit, so it can ask to save) when it is open. Answers the status once the person is done.",
    kinds: ["docx"],
    mutates: true,
    params: { type: "object", properties: { app: addinApp }, required: ["app"], additionalProperties: false },
    result: addinResult,
    run: (r, p) => r.addins().setup(p.app),
  },
];

/** The actions Key composes here rather than the office host runs (by their host names). */
export const KEY_ACTION_NAMES: readonly string[] = KEY_ACTIONS.map((a) => a.name);

export class OfficeActions {
  private catalog?: Promise<ActionSpec[]>;

  constructor(private readonly hosts: ActionHosts) {}

  /** Every action (the host's, then Key's), or those that work on one kind of document. */
  async list(kind?: string): Promise<ActionSpec[]> {
    this.catalog ??= this.hosts.office("actions.list", {}).then(({ result }) => ((result as { actions?: ActionSpec[] })?.actions ?? []) as ActionSpec[]);
    const all = [...(await this.catalog.catch((error) => ((this.catalog = undefined), Promise.reject(error)))), ...KEY_ACTIONS.map(({ run: _, ...spec }) => spec)];
    return kind ? all.filter((a) => a.kinds.includes(kind)) : all;
  }

  /** Runs an action by name: Key's here, the host's in the host. */
  async run(name: string, params: Params = {}): Promise<unknown> {
    const own = KEY_ACTIONS.find((a) => a.name === name);
    if (own) return own.run(this, checked(own, params));
    // `doc` beside the parameters too, as every request names its document.
    const { result } = await this.hosts.office("actions.run", { action: name, params, ...(typeof params.doc === "number" ? { doc: params.doc } : {}) });
    return result;
  }

  /** The citation finder over another app; its options are the action's parameters but the workspace. */
  async openLink(p: Params): Promise<Record<string, never>> {
    const href = String(p.href ?? "");
    if (!href.startsWith("key://source/")) throw new Error("Only a key://source/ link opens in Key");
    if (!this.hosts.openLink) throw new Error("Key cannot show the work from here");
    this.hosts.openLink(href);
    return {};
  }
  async match(p: Params): Promise<{ matches: { id: string | null; certain: boolean; title?: string }[] }> {
    const { workspaceId, works } = p as { workspaceId: string; works: unknown[] };
    if (!Array.isArray(works)) throw Error("citations.match: `works` must be a list of CSL-JSON works");
    if (!works.length) return { matches: [] };
    const queries = works.map((w, i) => matchQuery((w && typeof w === "object" ? w : {}) as Record<string, unknown>, String(i)));
    const hits = await this.hosts.library<{ key: string; sourceId: string; title: string; certain: boolean }[]>("store_match_identifiers", { works: queries }, workspaceId);
    const found = new Map(hits.map((h) => [Number(h.key), h]));
    return { matches: works.map((_, i) => { const h = found.get(i); return h ? { id: h.sourceId, certain: !!h.certain, title: h.title } : { id: null, certain: false }; }) };
  }
  async pick(p: Params): Promise<unknown[] | null> {
    if (!this.hosts.pick) throw new Error("Key's citation finder cannot be opened from here");
    const { workspaceId, ...options } = p as { workspaceId: string } & Params;
    return this.hosts.pick({ workspaceId, options });
  }

  addins(): NonNullable<ActionHosts["addins"]> {
    if (!this.hosts.addins) throw new Error("Key Cite cannot be installed from here");
    return this.hosts.addins;
  }

  private render(workspaceId: string, request: Params): Promise<Rendered> {
    return this.hosts.library<Rendered>("store_cite_render", { ...request, workspaceId }, workspaceId);
  }

  async refresh(p: Params): Promise<{ updated: number; bibliography: string; missing: string[] }> {
    const { doc, workspaceId } = p as { doc: number; workspaceId: string };
    const mode = (p.bibliography as string | undefined) ?? "update";
    const listed = (await this.run("citations.list", { doc })) as Listed;
    const cited = listed.citations.filter((c) => c.kind === "key" && c.items?.length);
    const wantBibliography = mode === "ensure" || (mode === "update" && listed.hasBibliography);
    if (!cited.length && !wantBibliography) return { updated: 0, bibliography: listed.hasBibliography ? "kept" : "none", missing: [] };
    const data = await this.run("citations.getData", { doc }) as { data?: { items?: unknown[] } };
    const rendered = await this.render(workspaceId, {
      citations: cited.map((c) => ({ items: c.items, ...(c.noteIndex ? { noteNumber: c.noteIndex } : {}), ...(c.group ? { group: c.group } : {}) })),
      bibliography: wantBibliography,
      ...(data.data?.items?.length ? { cslItems: data.data.items } : {}),
      ...style(p),
    });
    // One link per work: a citation is rewritten when its text changed, its links no longer match it
    // (`repair`), or it is still the older one-link form (`legacy`, rewritten per work; a round-trip
    // citation, `#keyrt-`, keeps its one link for the manager it goes back to).
    const updates = cited
      .map((c, i) => {
        const r = rendered.citations[i];
        const pieces = r?.pieces?.length ? r.pieces : undefined;
        return { id: c.id, text: r?.text ?? "", ...(rendered.hrefs?.[i] ? { href: rendered.hrefs[i], items: c.items, ...(pieces ? { pieces } : {}) } : {}) };
      })
      .filter((u, i) => u.text && (u.text !== cited[i].text || cited[i].repair || ("pieces" in u && ((cited[i].legacy && !cited[i].href?.includes("#keyrt-")) || u.pieces?.[0]?.href !== cited[i].href)) || (!("pieces" in u) && u.href && u.href !== cited[i].href)));
    const entries = (rendered.bibliography?.entries ?? []).map(({ id, text, html }) => ({ id, text, html }));
    const hangingIndent = rendered.bibliography?.hangingIndent ?? true;
    const rewrite = wantBibliography && listed.hasBibliography;
    if (updates.length || rewrite) await this.run("citations.update", { doc, updates, ...(rewrite ? { bibliography: { entries, hangingIndent } } : {}) });
    let bibliography = listed.hasBibliography ? (rewrite ? "updated" : "kept") : "none";
    if (mode === "ensure" && !listed.hasBibliography && entries.length) {
      await this.run("citations.bibliography", { doc, entries, hangingIndent });
      bibliography = "inserted";
    }
    return { updated: updates.length, bibliography, missing: rendered.missing ?? [] };
  }

  /** Plain-text citations matched against the library: the host finds them and names the
   *  authors to look up, the library answers those authors' works, and the host matches. */
  async scan(p: Params): Promise<unknown> {
    const { doc, workspaceId } = p as { doc: number; workspaceId: string };
    const first = (await this.run("citations.scanText", { doc })) as Scanned;
    const ids = new Set<string>();
    for (const name of first.names.slice(0, 200)) {
      const found = await this.hosts.library<{ hits?: { sourceId?: string; source?: { id?: string } }[] }>("store_search", { text: name, mode: "keyword", limit: 50, passagesPerSource: 0, filters: [{ field: "creator", value: name, op: "contains" }] }, workspaceId).catch(() => ({ hits: [] }));
      for (const hit of found.hits ?? []) {
        const id = hit.sourceId ?? hit.source?.id;
        if (id) ids.add(id);
      }
    }
    const library = ids.size ? await this.hosts.library<Csl[]>("store_cite_items", { ids: [...ids] }, workspaceId) : [];
    const scanned = (await this.run("citations.scanText", { doc, library })) as Scanned;
    const used = new Set(scanned.found.flatMap((f) => f.cites.flatMap((c) => c.matches)));
    const works = Object.fromEntries(
      library
        .filter((w) => used.has(w.id))
        .map((w) => [w.id, { title: w.title ?? "", authors: (w.author ?? []).map((a) => a.family ?? a.literal ?? "").filter(Boolean), year: w.issued?.["date-parts"]?.[0]?.[0] ?? null }]),
    );
    return { found: scanned.found, references: scanned.references, works };
  }

  async cite(p: Params): Promise<unknown> {
    const { doc, workspaceId, items } = p as { doc: number; workspaceId: string; items: CiteItem[] };
    if (!items.length) throw Error("citations.cite: `items` needs at least one work");
    const one = await this.render(workspaceId, { citations: [{ items }], bibliography: false, ...style(p) });
    const kind = ((await this.run("document.info", { doc })) as { kind?: string }).kind;
    const place = Object.fromEntries(["anchor", "position", "slide", "shape", "notes", "replace"].filter((k) => p[k] !== undefined).map((k) => [k, p[k]]));
    const pieces = one.citations[0]?.pieces;
    const inserted = (await this.run("citations.insert", { doc, items, ...(one.hrefs?.[0] ? { href: one.hrefs[0], ...(pieces?.length ? { pieces } : {}) } : {}), text: one.citations[0]?.text || "(…)", ...place, ...(one.noteStyle && kind === "docx" ? { note: 1 } : {}) })) as { id: string; href: string };
    const refreshed = await this.refresh({ doc, workspaceId, ...style(p), ...(p.bibliography ? { bibliography: p.bibliography } : {}) });
    const now = ((await this.run("citations.list", { doc })) as Listed).citations.find((c) => c.id === inserted.id);
    return { ...inserted, text: now?.text ?? "", ...refreshed };
  }
}

type Scanned = { found: { cites: { matches: string[] }[] }[]; names: string[]; references: unknown[] };
type Csl = { id: string; title?: string; author?: { family?: string; literal?: string }[]; issued?: { "date-parts"?: unknown[][] } };

const style = (p: Params) => ({ ...(typeof p.style === "string" ? { style: p.style } : {}), ...(typeof p.locale === "string" ? { locale: p.locale } : {}) });

/** The parameters Key's own actions take: required ones there, no others. */
function checked(spec: ActionSpec, params: Params): Params {
  const props = (spec.params.properties ?? {}) as Record<string, unknown>;
  for (const key of (spec.params.required ?? []) as string[]) if (params[key] === undefined || params[key] === null) throw Error(`${spec.name}: \`${key}\` is required`);
  for (const key of Object.keys(params)) if (!(key in props)) throw Error(`${spec.name}: \`${key}\` is not a parameter here`);
  if ("doc" in props && typeof params.doc !== "number") throw Error(`${spec.name}: \`doc\` must be a document id`);
  if (params.items !== undefined && !Array.isArray(params.items)) throw Error(`${spec.name}: \`items\` must be a list of works`);
  return params;
}
