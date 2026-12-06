// The Word document as a CitationTarget, so Key's own citation code (office-kit's controller,
// session, Citations pane, Check References, Convert) runs over Word as it runs over Key's DOCX
// editor (docx-ui/src/citations/docx-target.ts). Citations are what Key writes in a .docx:
// - Key's format (the default): one hyperlink per work, each carrying the citation's group and
//   its works; Key reads the links back into citations (office.citation.read).
// - Zotero's or EndNote's format, when the person picks it for the document: Word fields Key
//   builds (office.citation.field), which Zotero or EndNote go on updating.
// The bibliography sits in the hidden bookmark `_Key_Bibliography` in paragraphs of the
// "Bibliography" style; Key's data (style, language, works only the document has) is the custom
// XML part `urn:key:citations:1`, as Key's DOCX host keeps them, so either opens the other's.
// Word gives no positions on a page: citations have no rectangles, and the pane is where they
// are shown and edited.
/* global Word, Office */
import type { BibliographyUpdate, DocCitation, RoundTripInfo } from "@key/office-kit/engine/protocol";
import type { CitationData, CitationFormat, CitationPiece, CitationTarget, CitationUpdate, NotePlacement } from "@key/office-kit/citations/model";
import { citeHref, parseCiteHref } from "@key/office-kit/citations/model";
import { core, type KeyApi } from "./key-api";

declare const Word: any;
declare const Office: any;

export const DATA_NS = "urn:key:citations:1";
export const BIBLIOGRAPHY = "_Key_Bibliography";
/** The document's citation format, kept in the document (Office's document settings). */
const FORMAT_SETTING = "keyCiteFormat";

type CiteItem = { id: string; locator?: string; label?: string; prefix?: string; suffix?: string; suppressAuthor?: boolean; authorOnly?: boolean; narrative?: boolean };
/** Where a listed citation is: its links (in one story) or its field. */
type Place = { story: number; links: number[] } | { story: number; field: number };
interface Listed {
  citation: DocCitation;
  place: Place;
  /** What it is in the document now: Key's links or a manager's field. */
  form: "key" | "zotero" | "endnote";
  items: CiteItem[];
}
/** A story of the document: the body, a footnote or an endnote. */
interface Story {
  body: any;
  noteIndex: number;
  note?: any;
}

const MANAGERS: Record<"zotero" | "endnote", string> = { zotero: "Zotero", endnote: "EndNote" };
const supports = (version: string) => !!Office?.context?.requirements?.isSetSupported?.("WordApi", version);
const isCitationLink = (href: string) => href.startsWith("key://source/") || href.startsWith("https://");
const citationField = (code: string) => /^\s*ADDIN\s+(ZOTERO_ITEM|EN\.CITE)\b/i.test(code);
const fieldForm = (code: string): "zotero" | "endnote" => (/ZOTERO_ITEM/i.test(code) ? "zotero" : "endnote");
const clip = (s: string, n: number, end: boolean) => (s.length > n ? (end ? s.slice(-n) : s.slice(0, n)) : s);

export function roundTripFor(format: CitationFormat): RoundTripInfo | undefined {
  if (format === "key") return undefined;
  return {
    format,
    manager: MANAGERS[format],
    support: format === "zotero" ? "full" : "partial",
    converted: 0,
    kept: 0,
    notice:
      format === "zotero"
        ? "Citations are Zotero's fields, so Zotero and Key both update them."
        : "Citations are EndNote's fields. Key has no EndNote record numbers: EndNote matches the works when it next formats the document.",
  };
}

/** A document Key Cite has cited in opens with Key Cite again (its pane, and the Key tab): Word
 *  keeps a sideloaded add-in only in the documents that use it. */
export function keepWithDocument(): void {
  const settings = Office?.context?.document?.settings;
  if (!settings?.set || settings.get?.(AUTO_SHOW) === true) return;
  settings.set(AUTO_SHOW, true);
  settings.saveAsync?.(() => undefined);
}
const AUTO_SHOW = "Office.AutoShowTaskpaneWithDocument";

export interface WordTargetDeps {
  api: KeyApi;
  /** CSL-JSON of these works (library and the document's own), for Zotero's and EndNote's fields. */
  csl(ids: string[]): Promise<unknown[]>;
  /** The document changed (own writes): the editor's revision moves on. */
  changed(): void;
  /** Moves with the pane's own writes only: an insert waits on the finder, and Word's selection
   *  moving meanwhile (Key's window in front, then Word again) must not drop it. */
  revision(): number;
  /** Moves with every change, the person's writing in Word too: when to list again. */
  seen(): number;
}

export class WordCitationTarget implements CitationTarget {
  private listed = new Map<string, Listed>();
  private listedAt = -1;

  constructor(private readonly deps: WordTargetDeps) {}

  revision(): number {
    return this.deps.revision();
  }

  /** The document's citation format: the one chosen for it, else what its citations are. */
  private chosenFormat(): CitationFormat | null {
    const f = Office?.context?.document?.settings?.get?.(FORMAT_SETTING);
    return f === "key" || f === "zotero" || f === "endnote" ? f : null;
  }
  private detected: CitationFormat | null = null;
  format(): CitationFormat {
    return this.chosenFormat() ?? this.detected ?? "key";
  }

  // ── reading ────────────────────────────────────────────────────────────
  private async stories(context: any): Promise<Story[]> {
    const body = context.document.body;
    const out: Story[] = [{ body, noteIndex: 0 }];
    if (!supports("1.5")) return out;
    const foot = body.footnotes;
    const end = body.endnotes;
    foot.load("items");
    end.load("items");
    await context.sync();
    foot.items.forEach((note: any, i: number) => out.push({ body: note.body, noteIndex: i + 1, note }));
    end.items.forEach((note: any, i: number) => out.push({ body: note.body, noteIndex: i + 1, note }));
    return out;
  }

  /** Every story's citation links and fields, loaded. */
  private async scan(context: any) {
    const stories = await this.stories(context);
    const fieldsOk = supports("1.4");
    const per = stories.map((s) => {
      const links = s.body.getRange("Whole").getHyperlinkRanges();
      links.load("items/hyperlink,items/text");
      const fields = fieldsOk ? s.body.fields : null;
      fields?.load("items/code");
      return { story: s, links, fields };
    });
    await context.sync();
    // The text between two links of a story (a paragraph mark: none, so they are not one citation).
    const kept = per.map((p) => p.links.items.filter((r: any) => isCitationLink(String(r.hyperlink ?? ""))));
    const between = kept.map((ranges: any[]) =>
      ranges.map((r, k) => {
        if (k === 0) return null;
        const gap = ranges[k - 1].getRange("End").expandTo(r.getRange("Start"));
        gap.load("text");
        return gap;
      }),
    );
    // Text around each link, for the pane (the paragraph's words before and after).
    await context.sync();
    return per.map((p, i) => ({
      story: p.story,
      links: kept[i] as any[],
      between: between[i].map((g: any) => (g === null || /[\r\n\u0007\u000b]/.test(g.text) ? null : g.text)),
      fields: ((p.fields?.items ?? []) as any[]).filter((f) => citationField(String(f.code ?? ""))),
    }));
  }

  async list(): Promise<DocCitation[]> {
    return Word.run(async (context: any) => {
      const scanned = await this.scan(context);
      const links: { href: string; text: string; between?: string }[] = [];
      const linkAt: { story: number; index: number }[] = [];
      const fields: string[] = [];
      const fieldAt: { story: number; index: number }[] = [];
      scanned.forEach((s, story) => {
        s.links.forEach((r: any, index: number) => {
          const b = s.between[index];
          links.push({ href: String(r.hyperlink), text: String(r.text ?? ""), ...(b === null || b === undefined ? {} : { between: b }) });
          linkAt.push({ story, index });
        });
        s.fields.forEach((f: any, index: number) => {
          fields.push(String(f.code));
          fieldAt.push({ story, index });
        });
      });
      const read = (await this.deps.api.run("office.citation.read", { links, fields })) as { format?: CitationFormat; citations: any[] };
      this.detected = read.format ?? null;
      const format = this.format();
      // Each field's shown text (its result), loaded in one go.
      const results = fieldAt.map(({ story, index }) => {
        const r = scanned[story].fields[index].result;
        r.load("text");
        return r;
      });
      await context.sync();
      const listed = new Map<string, Listed>();
      let f = 0;
      for (const c of read.citations) {
        const items = (Array.isArray(c.items) ? c.items : []) as CiteItem[];
        if (c.format === "zotero" || c.format === "endnote") {
          const at = fieldAt[f];
          const text = String(results[f].text ?? "");
          const id = `f${f}`;
          f++;
          const story = scanned[at.story].story;
          // The document's own format: Key's citations, saved as that manager's fields.
          const own = c.format === format;
          const citation: DocCitation = own
            ? { id, kind: "key", origin: MANAGERS[c.format as "zotero" | "endnote"], text, items, href: items.length ? citeHref(items) : undefined, noteIndex: story.noteIndex, where: null }
            : { id, kind: c.format, text, items, noteIndex: story.noteIndex, where: null };
          listed.set(id, { citation, place: { story: at.story, field: at.index }, form: c.format, items });
          continue;
        }
        const first = linkAt[c.links?.[0] ?? -1];
        if (!first) continue;
        const id = `l${c.links[0]}`;
        const story = scanned[first.story].story;
        const citation = {
          id,
          kind: "key",
          text: String(c.text ?? ""),
          items,
          href: links[c.links[0]].href,
          noteIndex: story.noteIndex,
          where: null,
          ...(c.group ? { group: c.group } : {}),
          ...(c.repair || c.legacy ? { repair: true } : {}),
        } as DocCitation;
        listed.set(id, { citation, place: { story: first.story, links: (c.links as number[]).map((n) => linkAt[n].index) }, form: "key", items });
      }
      this.listed = listed;
      this.listedAt = this.deps.seen();
      return [...listed.values()].map((l) => l.citation);
    });
  }

  private async ensureListed(id: string): Promise<Listed> {
    if (this.listedAt !== this.deps.seen() || !this.listed.has(id)) await this.list();
    const found = this.listed.get(id);
    if (!found) throw new Error("That citation is no longer in the document");
    return found;
  }

  /** The whole citation's range: its links' span, or (a field) the field, selected to reach it. */
  private async rangeOf(context: any, l: Listed): Promise<{ range: any; story: Story }> {
    const scanned = await this.scan(context);
    const s = scanned[l.place.story];
    if (!s) throw new Error("That citation is no longer in the document");
    if ("links" in l.place) {
      const first = s.links[l.place.links[0]];
      const last = s.links[l.place.links[l.place.links.length - 1]];
      if (!first || !last) throw new Error("That citation is no longer in the document");
      return { range: first.expandTo(last), story: s.story };
    }
    const field = s.fields[l.place.field];
    if (!field) throw new Error("That citation is no longer in the document");
    // Word gives a field's result, not the field: selecting it selects the whole field.
    field.select("Select");
    const range = context.document.getSelection();
    return { range, story: s.story };
  }

  // ── writing ────────────────────────────────────────────────────────────
  /** The citation as Word takes it, in `form`: Key's links, or a manager's field Key builds. */
  private async ooxmlFor(form: CitationFormat, items: CiteItem[], text: string, pieces: CitationPiece[] | undefined, href: string | undefined, noteIndex: number): Promise<string> {
    if (form === "key") return core().linksOoxml(pieces?.length ? pieces : [{ text, href }]);
    const csl = await this.deps.csl(items.map((i) => i.id));
    const field = (await this.deps.api.run("office.citation.field", { format: form, items, csl, text, target: "word", ...(noteIndex ? { noteIndex } : {}) })) as { code?: string };
    if (!field.code) throw new Error("Key could not write this citation in that format");
    return core().fieldOoxml(field.code, text);
  }

  private written(): void {
    this.listedAt = -1;
    this.deps.changed();
  }

  /** Writes citations again, last first (earlier ones keep their places). */
  private async rewrite(changes: { l: Listed; text: string; href?: string; pieces?: CitationPiece[]; form: CitationFormat }[]): Promise<void> {
    const order = [...changes].sort((a, b) => this.position(b.l) - this.position(a.l));
    // Built first (Key's calls), written in one Word batch.
    const built = await Promise.all(
      order.map(async (c) => {
        const items = (c.href ? parseCiteHref(c.href) : null) ?? c.l.items;
        return { c, ooxml: await this.ooxmlFor(c.form, items, c.text, c.form === "key" ? c.pieces : undefined, c.href, c.l.citation.noteIndex) };
      }),
    );
    await Word.run(async (context: any) => {
      const selection = context.document.getSelection();
      context.trackedObjects?.add?.(selection);
      for (const { c, ooxml } of built) {
        const { range } = await this.rangeOf(context, c.l);
        range.insertOoxml(ooxml, "Replace");
        await context.sync();
      }
      // The caret goes back where it was (a field is reached by selecting it).
      try {
        selection.select("End");
        await context.sync();
      } catch {
        /* the selection was inside what was rewritten */
      }
    });
  }
  /** Document order: story, then place in it. */
  private position(l: Listed): number {
    const p = l.place;
    return p.story * 1e6 + ("links" in p ? p.links[0] : 5e5 + p.field);
  }

  async apply(updates: CitationUpdate[], bibliography?: BibliographyUpdate): Promise<void> {
    const format = this.format();
    const changes: Parameters<WordCitationTarget["rewrite"]>[0] = [];
    for (const u of updates) {
      const l = await this.ensureListed(u.id);
      // A field the document's format keeps: unchanged text and works stay as they are.
      const items = (u.href ? parseCiteHref(u.href) : null) ?? l.items;
      if (l.form !== "key" && l.form === format && u.text === l.citation.text && JSON.stringify(items) === JSON.stringify(l.items)) continue;
      changes.push({ l, text: u.text, href: u.href, pieces: u.pieces, form: l.citation.kind === "key" ? format : l.form });
    }
    if (changes.length) await this.rewrite(changes);
    if (bibliography) await this.writeBibliography(bibliography, false);
    if (changes.length || bibliography) this.written();
  }

  async insert(href: string, text: string, note: NotePlacement): Promise<string> {
    // A placeholder link at the caret; the next pass formats it (and writes it in the document's
    // format). As in Key's documents, a space follows a citation in the text.
    const ooxml = core().linksOoxml([{ text, href }]);
    await Word.run(async (context: any) => {
      const selection = context.document.getSelection();
      if (note && supports("1.5")) {
        const n = note === 2 ? selection.insertEndnote("") : selection.insertFootnote("");
        n.body.insertOoxml(ooxml, "End");
      } else {
        // A selection stays: the citation goes after it, as in Key's documents.
        const placed = selection.getRange("End").insertOoxml(ooxml, "After");
        const space = placed.getRange("End").insertText(" ", "After");
        space.getRange("End").select();
      }
      await context.sync();
    });
    this.written();
    keepWithDocument();
    return `new-${this.revision()}`;
  }

  async insertBibliography(bibliography: BibliographyUpdate): Promise<void> {
    await this.writeBibliography(bibliography, true);
    this.written();
    keepWithDocument();
  }

  /** The bibliography in its bookmark: rewritten where it is, else (asked) put at the caret. */
  private async writeBibliography(b: BibliographyUpdate, insert: boolean): Promise<void> {
    const ooxml = core().bibliographyOoxml(b.entries, b.hangingIndent, BIBLIOGRAPHY);
    await Word.run(async (context: any) => {
      const there = supports("1.4") ? context.document.getBookmarkRangeOrNullObject(BIBLIOGRAPHY) : null;
      if (there) {
        there.load("isNullObject");
        await context.sync();
      }
      if (there && !there.isNullObject) there.insertOoxml(ooxml, "Replace");
      else if (insert) context.document.getSelection().insertOoxml(ooxml, "Replace");
      else return;
      await context.sync();
    });
  }

  async convert(conversions: { id: string; href: string; text: string; pieces?: CitationPiece[] }[]): Promise<string[]> {
    const format = this.format();
    const changes: Parameters<WordCitationTarget["rewrite"]>[0] = [];
    for (const c of conversions) changes.push({ l: await this.ensureListed(c.id), text: c.text, href: c.href, pieces: c.pieces, form: format });
    if (changes.length) {
      await this.rewrite(changes);
      this.written();
    }
    return [];
  }

  /** Into footnotes (1), endnotes (2) or back into the text (0), last first. */
  async place(ids: string[], note: NotePlacement): Promise<void> {
    if (!ids.length || !supports("1.5")) return;
    const list = await Promise.all(ids.map((id) => this.ensureListed(id)));
    list.sort((a, b) => this.position(b) - this.position(a));
    await Word.run(async (context: any) => {
      for (const l of list) {
        const { range, story } = await this.rangeOf(context, l);
        const ooxml = range.getOoxml();
        const text = story.note ? story.body.getRange("Whole") : null;
        text?.load("text");
        await context.sync();
        if (note && !story.note) {
          const n = note === 2 ? range.getRange("End").insertEndnote("") : range.getRange("End").insertFootnote("");
          n.body.insertOoxml(ooxml.value, "End");
          range.delete();
        } else if (!note && story.note) {
          story.note.reference.insertOoxml(ooxml.value, "After");
          // A note that held only the citation goes with it.
          if (String(text?.text ?? "").trim() === l.citation.text.trim()) story.note.delete();
          else range.delete();
        }
        await context.sync();
      }
    });
    this.written();
  }

  async select(id: string): Promise<void> {
    const l = await this.ensureListed(id);
    await Word.run(async (context: any) => {
      const { range } = await this.rangeOf(context, l);
      range.select();
      await context.sync();
    });
  }

  async remove(id: string): Promise<void> {
    const l = await this.ensureListed(id);
    await Word.run(async (context: any) => {
      const { range, story } = await this.rangeOf(context, l);
      const all = story.note ? story.body.getRange("Whole") : null;
      all?.load("text");
      await context.sync();
      if (story.note && String(all?.text ?? "").trim() === l.citation.text.trim()) story.note.delete();
      else range.delete();
      await context.sync();
    });
    this.written();
  }

  /** The citation holding the caret. */
  async at(): Promise<DocCitation | null> {
    const listed = await this.list();
    if (!listed.length) return null;
    return Word.run(async (context: any) => {
      const selection = context.document.getSelection();
      const scanned = await this.scan(context);
      // Key's links (their span) and other managers' fields (the field's result) alike.
      const checks = [...this.listed.values()].map((l) => {
        const s = scanned[l.place.story];
        if (!s) return null;
        if (!("links" in l.place)) {
          const field = s.fields[l.place.field];
          return field ? { l, where: selection.compareLocationWith(field.result) } : null;
        }
        const first = s.links[l.place.links[0]];
        const last = s.links[l.place.links[l.place.links.length - 1]];
        return first && last ? { l, where: selection.compareLocationWith(first.expandTo(last)) } : null;
      });
      await context.sync();
      const hit = checks.find((c) => c && ["Inside", "InsideStart", "InsideEnd", "Equal"].includes(c.where.value));
      return hit ? hit.l.citation : null;
    });
  }

  /** The paragraph's words around the selection (the finder's header). */
  async context(): Promise<{ before: string; after: string }> {
    return Word.run(async (context: any) => {
      const selection = context.document.getSelection();
      const para = selection.paragraphs.getFirst();
      const before = para.getRange("Start").expandTo(selection.getRange("Start"));
      const after = selection.getRange("End").expandTo(para.getRange("End"));
      before.load("text");
      after.load("text");
      await context.sync();
      return { before: clip(String(before.text ?? ""), 60, true), after: clip(String(after.text ?? "").replace(/[\r\n]+$/, ""), 60, false) };
    });
  }

  // ── Key's data and the format ─────────────────────────────────────────
  async getData(): Promise<CitationData | null> {
    const stored = await this.readPart();
    if (this.detected === null && !this.chosenFormat()) await this.list().catch(() => undefined);
    const roundTrip = roundTripFor(this.format());
    if (!stored && !roundTrip) return null;
    return { ...(stored ?? {}), ...(roundTrip ? { roundTrip } : {}) } as CitationData;
  }

  async setData(data: CitationData): Promise<void> {
    const { roundTrip: _drop, ...rest } = data as CitationData & { roundTrip?: unknown };
    const xml = `<keyCitations xmlns="${DATA_NS}"><data>${core().escapeXml(JSON.stringify(rest))}</data></keyCitations>`;
    await Word.run(async (context: any) => {
      const parts = context.document.customXmlParts.getByNamespace(DATA_NS);
      parts.load("items");
      await context.sync();
      for (const p of parts.items) p.delete();
      context.document.customXmlParts.add(xml);
      await context.sync();
    });
  }

  private async readPart(): Promise<CitationData | null> {
    if (!supports("1.4")) return null;
    return Word.run(async (context: any) => {
      const parts = context.document.customXmlParts.getByNamespace(DATA_NS);
      parts.load("items");
      await context.sync();
      if (!parts.items.length) return null;
      const xml = parts.items[0].getXml();
      await context.sync();
      const json = /<data>([\s\S]*)<\/data>/.exec(String(xml.value ?? ""))?.[1];
      if (!json) return null;
      try {
        return JSON.parse(core().unescapeXml(json)) as CitationData;
      } catch {
        return null;
      }
    });
  }

  async useKeyFormat(): Promise<void> {
    await this.setFormat("key");
  }

  /** The document's format; the citations already there are written in it now. */
  async setFormat(format: CitationFormat): Promise<{ changed: boolean; roundTrip?: RoundTripInfo }> {
    const before = this.format();
    const settings = Office.context.document.settings;
    settings.set(FORMAT_SETTING, format);
    await new Promise<void>((resolve) => settings.saveAsync(() => resolve()));
    if (before === format) return { changed: false, ...(roundTripFor(format) ? { roundTrip: roundTripFor(format) } : {}) };
    await this.list();
    const changes = [...this.listed.values()]
      .filter((l) => l.citation.kind === "key" && l.form !== format)
      .map((l) => ({ l, text: l.citation.text, href: l.items.length ? citeHref(l.items) : undefined, form: format }));
    if (changes.length) {
      await this.rewrite(changes);
      this.written();
    }
    const roundTrip = roundTripFor(format);
    return { changed: true, ...(roundTrip ? { roundTrip: { ...roundTrip, converted: changes.length } } : {}) };
  }
}
