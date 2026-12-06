// The deck as a CitationTarget: the PPTX host's `cite.*` (plugins/org.key.office/crates/key-office/pptx/src/cite.rs). A
// citation is a run on a slide, or in its notes, linked to Key's `key://source/<id>?cite=…`; the
// deck keeps Key's citation data in its `KEY_CITATION_DATA` tag and the bibliography in a text box
// tagged `KEY_BIBLIOGRAPHY`. Decks have no footnotes (a note style formats in place) and no other
// managers' citations. Every mutating call's patch goes through the editor, so the slide redraws.
import type { BibliographyUpdate, DocCitation } from "@key/office-kit/engine/protocol";
import type { CitationData, CitationPiece, CitationTarget, CitationUpdate, NotePlacement } from "@key/office-kit/citations/model";
import type { PptxController } from "../state/controller";

type Run = (command: string, args: Record<string, unknown>) => Promise<{ patch?: unknown; id?: string; skipped?: string[] } & Record<string, unknown>>;

/** The Bibliography's own slide: its title, and the layout it is made with. */
export const BIBLIOGRAPHY_TITLE = "References";

export class PptxCitationTarget implements CitationTarget {
  /** The next `cite.apply` joins the undo step of the insert/edit it follows. */
  mergeNextApply = false;

  constructor(private readonly editor: PptxController) {}

  private get doc() {
    return this.editor.state.doc;
  }
  private run: Run = (command, args) => (this.editor.client.run as unknown as (c: string, a: unknown) => ReturnType<Run>)(command, { doc: this.doc, ...args });
  private applyPatch(r: { patch?: unknown }) {
    if (r?.patch) this.editor.apply(r.patch as never);
  }

  revision(): number {
    return this.editor.state.rev;
  }
  async list(): Promise<DocCitation[]> {
    return (await this.run("cite.list", {})) as unknown as DocCitation[];
  }
  async apply(updates: CitationUpdate[], bibliography?: BibliographyUpdate, options: { merge?: boolean } = {}): Promise<void> {
    const mergeUndo = options.merge || this.mergeNextApply || undefined;
    this.mergeNextApply = false;
    this.applyPatch(await this.run("cite.apply", { updates, bibliography, mergeUndo }));
  }
  async insert(href: string, text: string, _note: NotePlacement): Promise<string> {
    // As in documents: a space after a new citation in running text, typed first (and stepped
    // over after) so the citation stays the latest undo step. A shape selected without a caret
    // takes the citation at the end of its text (the host's own rule). In the notes the caret is
    // `selection.notes.caret` (the slide's is null then).
    const sel = this.editor.state.selection as typeof this.editor.state.selection & { notes?: { caret: unknown } };
    const typing = !!(sel.caret || sel.notes?.caret);
    if (typing) {
      this.applyPatch(await this.run("input.text", { text: " " }));
      await this.editor.run("caret.left", {});
    }
    const r = await this.run("cite.insert", { href, text });
    this.applyPatch(r);
    if (typing) await this.editor.run("caret.right", {});
    return String(r.id ?? "");
  }
  /** The bibliography goes on a slide of its own at the end of the deck ("References"), unless
   *  the deck has one already: then it is rewritten where it is. */
  async insertBibliography(bibliography: BibliographyUpdate): Promise<void> {
    if (!(await this.hasBibliography())) {
      const count = this.editor.deck.slides.length;
      // Title Only where the deck has that layout, else its default one.
      await this.editor
        .runSlides("slide.new", { layout: "titleOnly", at: count, title: BIBLIOGRAPHY_TITLE }, () => count)
        .catch(() => this.editor.runSlides("slide.new", { at: count, title: BIBLIOGRAPHY_TITLE }, () => count));
    }
    this.applyPatch(await this.run("cite.insertBibliography", { entries: bibliography.entries, hangingIndent: bibliography.hangingIndent }));
  }
  /** Some slide has the bibliography's text box (the host names it "Bibliography"). */
  private async hasBibliography(): Promise<boolean> {
    const slides = this.editor.deck.slides;
    for (let index = slides.length - 1; index >= 0; index--) {
      const r = (await this.run("query", { name: "slide.inspect", params: { index } }).catch(() => null)) as { shapes?: { name?: string }[] } | null;
      if (r?.shapes?.some((sh) => sh.name === "Bibliography")) return true;
    }
    return false;
  }
  async convert(conversions: { id: string; href: string; text: string; pieces?: CitationPiece[] }[]): Promise<string[]> {
    // Decks hold only Key's citations: nothing to convert.
    return conversions.map((c) => c.id);
  }
  /** No footnotes on slides: a note style's citations stay where they are. */
  async place(): Promise<void> {}
  async select(id: string): Promise<void> {
    this.applyPatch(await this.run("cite.select", { id }));
  }
  async remove(id: string, options: { merge?: boolean } = {}): Promise<void> {
    this.applyPatch(await this.run("cite.remove", { id, mergeUndo: options.merge || undefined }));
  }
  async at(): Promise<DocCitation | null> {
    return ((await this.run("cite.at", {})) as unknown as DocCitation | null) ?? null;
  }
  async context(): Promise<{ before: string; after: string }> {
    try {
      return (await this.run("cite.context", {})) as unknown as { before: string; after: string };
    } catch {
      return { before: "", after: "" };
    }
  }
  async getData(): Promise<CitationData | null> {
    return ((await this.run("cite.getData", {})) as unknown as CitationData | null) ?? null;
  }
  async setData(data: CitationData): Promise<void> {
    await this.run("cite.setData", { data });
  }
}
