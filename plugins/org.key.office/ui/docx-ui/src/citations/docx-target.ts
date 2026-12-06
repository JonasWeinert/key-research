// The DOCX document as a CitationTarget: Key's `cite.*` host commands. Every mutating call's
// patch goes through the editor, so the canvas redraws and the ribbon updates.
import type { BibliographyUpdate, DocCitation, RoundTripInfo } from "../engine/protocol";
import type { EditorController } from "../state/editor";
import type { CitationData, CitationFormat, CitationPiece, CitationTarget, CitationUpdate, NotePlacement } from "@key/office-kit/citations/model";

export class DocxCitationTarget implements CitationTarget {
  /** Calls the host doesn't know (older host): skipped from then on. */
  private unsupported = new Set<string>();
  /** The next `cite.apply` joins the undo step of the insert/edit it follows. */
  mergeNextApply = false;

  constructor(private readonly editor: EditorController) {}

  private get doc() {
    return this.editor.state.doc;
  }
  revision(): number {
    return this.editor.state.rev;
  }
  list(): Promise<DocCitation[]> {
    return this.editor.client.run("cite.list", { doc: this.doc });
  }
  async apply(updates: CitationUpdate[], bibliography?: BibliographyUpdate, options: { merge?: boolean } = {}): Promise<void> {
    const mergeUndo = options.merge || this.mergeNextApply || undefined;
    this.mergeNextApply = false;
    const { patch } = await this.editor.client.run("cite.apply", { doc: this.doc, updates, bibliography, mergeUndo });
    this.editor.apply(patch);
  }
  async insert(href: string, text: string, note: NotePlacement): Promise<string> {
    if (note) return this.insertCitation(href, text, note);
    // As notes do: a space after a new citation in the text. Typed first (and stepped over after),
    // so the citation and its formatted text stay the latest undo step: one ⌘Z removes them.
    const space = await this.editor.client.run("input.text", { doc: this.doc, text: " " });
    this.editor.apply(space.patch);
    await this.editor.run("caret.left", {});
    const id = await this.insertCitation(href, text, 0);
    await this.editor.run("caret.right", {});
    return id;
  }
  private async insertCitation(href: string, text: string, note: NotePlacement): Promise<string> {
    if (note && !this.unsupported.has("cite.insert.note")) {
      try {
        const { id, patch } = await this.editor.client.run("cite.insert", { doc: this.doc, href, text, note });
        this.editor.apply(patch);
        return id;
      } catch (error) {
        if (!/note|unknown|unsupported/i.test(String((error as Error)?.message ?? error))) throw error;
        this.unsupported.add("cite.insert.note");
      }
    }
    // Older host: the footnote first (the caret moves into it), then the citation.
    if (note) await this.editor.run(note === 1 ? "references.footnote" : "references.endnote", {});
    const { id, patch } = await this.editor.client.run("cite.insert", { doc: this.doc, href, text });
    this.editor.apply(patch);
    return id;
  }
  async insertBibliography(bibliography: BibliographyUpdate): Promise<void> {
    const { patch } = await this.editor.client.run("cite.insertBibliography", { doc: this.doc, ...bibliography });
    this.editor.apply(patch);
  }
  async convert(conversions: { id: string; href: string; text: string; pieces?: CitationPiece[] }[]): Promise<string[]> {
    const { patch, skipped } = await this.editor.client.run("cite.convert", { doc: this.doc, conversions });
    this.editor.apply(patch);
    return skipped ?? [];
  }
  async place(ids: string[], note: NotePlacement): Promise<void> {
    if (!ids.length) return;
    await this.optional("cite.place", async () => {
      const { patch } = await this.editor.client.run("cite.place", { doc: this.doc, ids, note });
      this.editor.apply(patch);
    });
  }
  async select(id: string): Promise<void> {
    await this.optional("cite.select", async () => {
      const { patch } = await this.editor.client.run("cite.select", { doc: this.doc, id });
      this.editor.apply(patch);
    });
  }
  async remove(id: string, options: { merge?: boolean } = {}): Promise<void> {
    const done = await this.optional("cite.remove", async () => {
      const { patch } = await this.editor.client.run("cite.remove", { doc: this.doc, id, mergeUndo: options.merge || undefined });
      this.editor.apply(patch);
    });
    if (!done) {
      // Without `cite.remove`: select it and delete the selection.
      await this.select(id);
      if (!this.editor.state.selection.collapsed) await this.editor.run("text.delete", {});
    }
  }
  async at(): Promise<DocCitation | null> {
    let found: DocCitation | null = null;
    const done = await this.optional("cite.at", async () => {
      found = await this.editor.client.run("cite.at", { doc: this.doc });
    });
    if (done) return found;
    // Without `cite.at`: the citation whose rectangle holds the caret.
    const caret = this.editor.state.selection.caret;
    if (!caret) return null;
    const list = await this.list();
    return list.find((c) => c.where && c.where.page === caret.page && caret.x >= c.where.x - 0.5 && caret.x <= c.where.x + c.where.w + 0.5 && caret.y + caret.h / 2 >= c.where.y && caret.y + caret.h / 2 <= c.where.y + c.where.h) ?? null;
  }
  /** Text around the selection (the finder's header); empty on an older host. */
  async context(): Promise<{ before: string; after: string }> {
    let out = { before: "", after: "" };
    await this.optional("cite.context", async () => {
      out = await this.editor.client.run("cite.context", { doc: this.doc });
    }).catch(() => false);
    return out;
  }
  getData(): Promise<CitationData | null> {
    return this.editor.client.run("cite.getData", { doc: this.doc });
  }
  async setData(data: CitationData): Promise<void> {
    await this.editor.client.run("cite.setData", { doc: this.doc, data });
  }
  async useKeyFormat(): Promise<void> {
    await this.editor.client.run("cite.useKeyFormat", { doc: this.doc });
  }
  async setFormat(format: CitationFormat): Promise<{ changed: boolean; roundTrip?: RoundTripInfo }> {
    const r = await this.editor.client.run("cite.setFormat", { doc: this.doc, format });
    return { changed: r.changed, ...(r.roundTrip ? { roundTrip: r.roundTrip } : {}) };
  }

  /** Runs a call the host may not have yet; false when it doesn't. */
  private async optional(name: string, call: () => Promise<void>): Promise<boolean> {
    if (this.unsupported.has(name)) return false;
    try {
      await call();
      return true;
    } catch (error) {
      if (/unknown command|not supported|unsupported/i.test(String((error as Error)?.message ?? error))) {
        this.unsupported.add(name);
        return false;
      }
      throw error;
    }
  }
}
