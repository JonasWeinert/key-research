// Insert from the review: choose an output (PRISMA, a table, a figure, the summary of findings
// or a section of methods or results text), its format (SVG by default, PNG; for PRISMA in
// LaTeX a figure or TikZ), and where it goes: an open Word document in Key (inside a bookmark,
// so "refresh from review" replaces it), a note, or Overleaf and Google Docs through Key's
// browser extension. The engine renders the payload and records where it went.
import { useEffect, useMemo, useState } from "react";
import { List, ListRow, SectionHeader } from "../../../../apps/key-office/packages/design-system/src";
import { useSeam } from "../../../../apps/key-office/apps/key/src/renderer/contributions/seams";
import type { OfficeEditors } from "../../../../apps/key-office/apps/key/src/renderer/plugins/office";
import type { NotesEditing } from "../../../../apps/key-office/apps/key/src/renderer/plugins/notes";
import { Icon, type IconName } from "../../../../apps/key-office/apps/key/src/renderer/icons";
import type { ReviewContext } from "./ReviewTab";
import { Banner, Btn, LoadError, Segmented, Sheet, useLoad } from "./kit";
import { SNIPPETS, errorText, type Output, type Payload, type ReviewCalls, type Target } from "./model";
import { extensionBlock, payloadHtml, placeInDocx } from "./place";

type Kind = { id: string; label: string; icon: IconName; output: Output; figure: boolean };
type Where = { id: string; label: string; detail: string; icon: IconName; target: Target; run: (p: Payload) => Promise<string> };

/** The outputs this review can give now. */
export function outputKinds(cx: ReviewContext): Kind[] {
  const { spec } = cx;
  const kinds: Kind[] = [{ id: "prisma", label: "PRISMA 2020 flow diagram", icon: "relations", output: { kind: "prisma" }, figure: true }];
  kinds.push({ id: "studyTable", label: "Characteristics of included studies", icon: "table", output: { kind: "studyTable", columns: [{ source: "records", column: "title", label: "Study" }, { source: "records", column: "year", label: "Year" }, { source: "records", column: "venue", label: "Journal" }] }, figure: false });
  kinds.push({ id: "coverage", label: "Full-text retrieval", icon: "filePdf", output: { kind: "coverage" }, figure: true });
  for (const toolId of Object.keys(spec.databases.rob)) {
    kinds.push({ id: `rob-${toolId}-traffic`, label: `Risk of bias, traffic-light plot (${toolId})`, icon: "grid", output: { kind: "rob", toolId, as: "traffic" }, figure: true });
    kinds.push({ id: `rob-${toolId}-summary`, label: `Risk of bias, summary plot (${toolId})`, icon: "activity", output: { kind: "rob", toolId, as: "summary" }, figure: true });
  }
  for (const a of spec.analyses) {
    kinds.push({ id: `forest-${a.id}`, label: `Forest plot · ${a.label || a.id}`, icon: "activity", output: { kind: "forest", analysisId: a.id }, figure: true });
    kinds.push({ id: `funnel-${a.id}`, label: `Funnel plot · ${a.label || a.id}`, icon: "activity", output: { kind: "funnel", analysisId: a.id }, figure: true });
  }
  if (spec.analyses.length) kinds.push({ id: "sof", label: "Summary of findings", icon: "star", output: { kind: "sof", ratings: [] }, figure: false });
  for (const [section, label] of SNIPPETS) kinds.push({ id: `snippet-${section}`, label, icon: "text", output: { kind: "snippet", section }, figure: false });
  return kinds;
}

const kindKey = (o: Record<string, unknown>) => (o.kind === "rob" ? `rob-${o.toolId}-${o.as ?? "traffic"}` : o.kind === "forest" || o.kind === "funnel" ? `${o.kind}-${o.analysisId}` : o.kind === "snippet" ? `snippet-${o.section}` : String(o.kind));

/** Where outputs can go from this window, kept current as documents and notes open and close. */
function usePlaces(calls: ReviewCalls): Where[] {
  const office = useSeam<OfficeEditors>("org.key.office.editors");
  const notes = useSeam<NotesEditing>("org.key.notes.editing");
  const [tick, setTick] = useState(0);
  useEffect(() => {
    const offs = [office?.onDocumentEditors(() => setTick((t) => t + 1)), notes?.onEditorTargets(() => setTick((t) => t + 1))];
    return () => offs.forEach((off) => off?.());
  }, [office, notes]);
  return useMemo(() => {
    const places: Where[] = [];
    for (const [viewId, editor] of office?.documentEditors() ?? [])
      places.push({
        id: `docx:${viewId}`,
        label: editor.state.title || "Word document",
        detail: "At the cursor, kept up to date with Refresh from review",
        icon: "fileDoc",
        target: "docx",
        run: async (p) => ((await placeInDocx(editor, p)).refreshed ? "Updated in the document" : "Inserted at the cursor"),
      });
    (notes?.editorTargets() ?? []).forEach((note, i) => {
      if (!note.insertHtml) return;
      places.push({ id: `note:${i}`, label: i === 0 ? "The note you last edited" : `Open note ${i + 1}`, detail: "At the cursor, with a link back to the review", icon: "note", target: "note", run: async (p) => (note.insertHtml!(payloadHtml(p)) ? "Inserted into the note" : Promise.reject(Error("The note did not take it. Click into it and try again."))) });
    });
    places.push(
      { id: "latex", label: "Overleaf (LaTeX)", detail: "Through Key’s browser extension, at the cursor in the open .tex file", icon: "globe", target: "latex", run: sendToExtension(calls, "overleaf") },
      { id: "googleDocs", label: "Google Docs", detail: "Through Key’s browser extension, pasted at the cursor", icon: "globe", target: "googleDocs", run: sendToExtension(calls, "googleDocs") },
      { id: "copy", label: "Copy", detail: "HTML and plain text on the clipboard", icon: "copy", target: "generic", run: copyPayload },
    );
    return places;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tick, office, notes, calls]);
}

/** The extension's block insert through the browser bridge's outbox: the paired extension pulls
 *  the block and places it at the cursor of the open document; Key follows it until it is placed.
 *  With no browser connected (or the bridge off) the block goes on the clipboard instead. */
function sendToExtension(calls: ReviewCalls, editor: "overleaf" | "googleDocs") {
  return async (p: Payload) => {
    try {
      const put = await calls.outboxPut(extensionBlock(p), { editor });
      if (put.connected) {
        for (let i = 0; i < 40; i++) {
          await new Promise((r) => setTimeout(r, 500));
          const s = await calls.outboxStatus(put.id);
          if (s.state === "inserted") return editor === "overleaf" ? "Inserted at the cursor in Overleaf" : "Pasted at the cursor in Google Docs";
          if (s.state === "failed" || s.state === "expired") throw Error(s.detail || "The browser could not insert it");
        }
        return "Sent to the browser: it goes in when the document is open there";
      }
    } catch (e) {
      await copyPayload(p);
      return `${errorText(e)} Copied to the clipboard instead.`;
    }
    await copyPayload(p);
    return "No browser with the Key extension is connected. Copied to the clipboard: paste it into the document.";
  };
}
async function copyPayload(p: Payload) {
  const text = p.latex ?? p.text ?? "";
  const html = payloadHtml(p);
  try {
    await navigator.clipboard.write([new ClipboardItem({ "text/html": new Blob([html], { type: "text/html" }), "text/plain": new Blob([text || html], { type: "text/plain" }) })]);
  } catch {
    await navigator.clipboard.writeText(text || html);
  }
  return "Copied to the clipboard";
}

export function OutputsSheet({ cx, initial, onClose }: { cx: ReviewContext; initial?: Record<string, unknown> & { kind: string }; onClose: () => void }) {
  const kinds = outputKinds(cx);
  const places = usePlaces(cx.calls);
  const [kindId, setKindId] = useState(() => (initial ? kindKey(initial) : kinds[0].id));
  const kind = kinds.find((k) => k.id === kindId) ?? kinds[0];
  const [format, setFormat] = useState<"svg" | "png">("svg");
  const [tikz, setTikz] = useState(false);
  const [placeId, setPlaceId] = useState(places[0]?.id ?? "copy");
  const place = places.find((p) => p.id === placeId) ?? places[0];
  const output: Output = useMemo(() => {
    const base = { ...kind.output, ...(initial && kindKey(initial) === kind.id ? initial : {}) } as Output;
    if (kind.figure) Object.assign(base, { format: place.target === "googleDocs" ? "png" : format });
    if (kind.id === "prisma" && place.target === "latex" && tikz) Object.assign(base, { latex: "tikz" });
    return base;
  }, [kind, initial, format, place.target, tikz]);
  const key = JSON.stringify([output, place.target]);
  const preview = useLoad(() => cx.calls.render(cx.spec.id, output, place.target), [cx.calls, cx.spec.id, key]);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<string>();
  const [error, setError] = useState("");
  const insert = async () => {
    setBusy(true);
    setError("");
    try {
      const payload = await cx.calls.insert(cx.spec.id, output, place.target, place.target === "docx" ? `bookmark:_KeyReview_${output.id ?? output.kind}` : undefined);
      setDone(await place.run(payload));
      cx.reload();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  const p = preview.value;
  return (
    <Sheet
      title="Insert from review"
      subtitle="Figures and tables keep a link to the review, so they can be refreshed after the review changes."
      onClose={onClose}
      wide
      busy={busy}
      footer={
        <>
          {done && <span className="kx-review-muted kx-truncate" role="status">{done}</span>}
          <Btn onClick={onClose}>{done ? "Done" : "Cancel"}</Btn>
          <Btn primary disabled={busy || !p} onClick={() => void insert()}>
            {place.id === "copy" ? "Copy" : "Insert"}
          </Btn>
        </>
      }
    >
      <div className="kx-review-outputs">
        <div className="kx-review-outputs-pick">
          <SectionHeader title="Output" />
          <List className="kx-review-pick" role="listbox" aria-label="Output" density="compact">
            {kinds.map((k) => (
              <ListRow key={k.id} role="option" aria-selected={k.id === kind.id} selected={k.id === kind.id} onClick={() => (setKindId(k.id), setDone(undefined))} leading={<Icon name={k.icon} size={16} />}>
                <span className="kx-truncate">{k.label}</span>
              </ListRow>
            ))}
          </List>
        </div>
        <div className="kx-review-outputs-main">
          <SectionHeader title="Insert into" />
          <List className="kx-review-pick" role="listbox" aria-label="Insert into" density="compact">
            {places.map((w) => (
              <ListRow key={w.id} role="option" aria-selected={w.id === place.id} selected={w.id === place.id} onClick={() => (setPlaceId(w.id), setDone(undefined))} leading={<Icon name={w.icon} size={16} />} detail={<span className="kx-truncate">{w.detail}</span>}>
                <span className="kx-truncate">{w.label}</span>
              </ListRow>
            ))}
          </List>
          {kind.figure && (
            <div className="kx-review-toolbar kx-review-wrap">
              <span className="kx-review-muted">Format</span>
              <Segmented
                label="Format"
                size="small"
                value={place.target === "googleDocs" ? "png" : format}
                onChange={setFormat}
                options={[
                  { id: "svg", label: "SVG", disabled: place.target === "googleDocs", title: place.target === "googleDocs" ? "Google Docs takes PNG" : "Sharp at any size" },
                  { id: "png", label: "PNG" },
                ]}
              />
              {kind.id === "prisma" && place.target === "latex" && (
                <label className="kx-review-check">
                  <input type="checkbox" checked={tikz} onChange={(e) => setTikz(e.target.checked)} />
                  <span>As TikZ</span>
                </label>
              )}
            </div>
          )}
          <SectionHeader title="Preview" />
          {preview.error ? (
            <LoadError error={preview.error} retry={preview.reload} />
          ) : (
            <div className="kx-review-preview" aria-busy={preview.loading || undefined}>
              {p?.figure && !(place.target === "latex" && p.latex) ? (
                <div className="kx-review-figure-art" dangerouslySetInnerHTML={{ __html: p.figure.svg }} />
              ) : place.target === "latex" && p?.latex ? (
                <pre className="kx-review-code">{[...p.preamble, "", p.latex].join("\n").trim()}</pre>
              ) : p?.html ? (
                <div className="kx-review-html kx-review-doc" dangerouslySetInnerHTML={{ __html: p.html }} />
              ) : p?.text ? (
                <p className="kx-review-prose">{p.text}</p>
              ) : (
                <div className="kx-review-skeleton kx-review-preview-skeleton" />
              )}
            </div>
          )}
          {p && p.preamble.length > 0 && place.target === "latex" && <p className="kx-review-hint">Add to the preamble: {p.preamble.join(" ")}</p>}
          {error && <Banner>{error}</Banner>}
        </div>
      </div>
    </Sheet>
  );
}
