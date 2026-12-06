// Insert from the review: choose an output (PRISMA, a table, a figure, the summary of findings
// or a section of methods or results text), its format (SVG by default, PNG; for PRISMA in
// LaTeX a figure or TikZ), and where it goes: an open Word document in Key (inside a bookmark,
// so "refresh from review" replaces it), a note, or Overleaf and Google Docs through Key's
// browser extension: the places plugins give through the `documents.insertTargets` seam. The
// engine renders the payload and records where it went.
import { useMemo, useState } from "react";
import { List, ListRow, SectionHeader } from "../../../../apps/key-office/packages/design-system/src";
import { useInsertPlaces } from "../../../../apps/key-office/apps/key/src/renderer/contributions/insert-targets";
import { Icon, type IconName } from "../../../../apps/key-office/apps/key/src/renderer/icons";
import type { ReviewContext } from "./ReviewTab";
import { Banner, Btn, LoadError, Segmented, Sheet, useLoad } from "./kit";
import { SNIPPETS, errorText, type Output } from "./model";
import { copyInsertTarget } from "./insert-targets";

type Kind = { id: string; label: string; icon: IconName; output: Output; figure: boolean };

/** The outputs this review can give now. */
export function outputKinds(cx: ReviewContext): Kind[] {
  const { spec } = cx;
  const kinds: Kind[] = [{ id: "prisma", label: "PRISMA 2020 flow diagram", icon: "flowDiagram", output: { kind: "prisma" }, figure: true }];
  kinds.push({ id: "studyTable", label: "Characteristics of included studies", icon: "table", output: { kind: "studyTable", columns: [{ source: "records", column: "title", label: "Study" }, { source: "records", column: "year", label: "Year" }, { source: "records", column: "venue", label: "Journal" }] }, figure: false });
  kinds.push({ id: "coverage", label: "Full-text retrieval", icon: "fullText", output: { kind: "coverage" }, figure: true });
  for (const toolId of Object.keys(spec.databases.rob)) {
    kinds.push({ id: `rob-${toolId}-traffic`, label: `Risk of bias, traffic-light plot (${toolId})`, icon: "grid", output: { kind: "rob", toolId, as: "traffic" }, figure: true });
    kinds.push({ id: `rob-${toolId}-summary`, label: `Risk of bias, summary plot (${toolId})`, icon: "activity", output: { kind: "rob", toolId, as: "summary" }, figure: true });
  }
  for (const a of spec.analyses) {
    kinds.push({ id: `forest-${a.id}`, label: `Forest plot · ${a.label || a.id}`, icon: "forestPlot", output: { kind: "forest", analysisId: a.id }, figure: true });
    kinds.push({ id: `funnel-${a.id}`, label: `Funnel plot · ${a.label || a.id}`, icon: "funnelPlot", output: { kind: "funnel", analysisId: a.id }, figure: true });
  }
  if (spec.analyses.length) kinds.push({ id: "sof", label: "Summary of findings", icon: "certainty", output: { kind: "sof", ratings: [] }, figure: false });
  for (const [section, label] of SNIPPETS) kinds.push({ id: `snippet-${section}`, label, icon: "text", output: { kind: "snippet", section }, figure: false });
  return kinds;
}

const kindKey = (o: Record<string, unknown>) => (o.kind === "rob" ? `rob-${o.toolId}-${o.as ?? "traffic"}` : o.kind === "forest" || o.kind === "funnel" ? `${o.kind}-${o.analysisId}` : o.kind === "snippet" ? `snippet-${o.section}` : String(o.kind));

export function OutputsSheet({ cx, initial, onClose }: { cx: ReviewContext; initial?: Record<string, unknown> & { kind: string }; onClose: () => void }) {
  const kinds = outputKinds(cx);
  const places = useInsertPlaces();
  const [kindId, setKindId] = useState(() => (initial ? kindKey(initial) : kinds[0].id));
  const kind = kinds.find((k) => k.id === kindId) ?? kinds[0];
  const [format, setFormat] = useState<"svg" | "png">("svg");
  const [tikz, setTikz] = useState(false);
  const [placeId, setPlaceId] = useState(places[0]?.id ?? "copy");
  const place = places.find((p) => p.id === placeId) ?? places[0] ?? copyInsertTarget.places()[0];
  // Overleaf, or a .tex file: the LaTeX form (TikZ for PRISMA, the preamble lines).
  const latex = place.target === "latex" || (place.target === "file" && /\.(tex|ltx)$/i.test(place.path ?? ""));
  const output: Output = useMemo(() => {
    const base = { ...kind.output, ...(initial && kindKey(initial) === kind.id ? initial : {}) } as Output;
    if (kind.figure) Object.assign(base, { format: place.target === "googleDocs" ? "png" : format });
    if (kind.id === "prisma" && latex && tikz) Object.assign(base, { latex: "tikz" });
    return base;
  }, [kind, initial, format, place.target, latex, tikz]);
  const key = JSON.stringify([output, place.target, place.path]);
  const preview = useLoad(() => cx.calls.render(cx.spec.id, output, place.target, place.path), [cx.calls, cx.spec.id, key]);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<string>();
  const [error, setError] = useState("");
  const insert = async () => {
    setBusy(true);
    setError("");
    try {
      await place.prepare?.();
      const payload = await cx.calls.insert(cx.spec.id, output, place.target, place.target === "docx" ? `bookmark:_KeyReview_${output.id ?? output.kind}` : undefined, place.path);
      setDone(await place.run(payload, { workspaceId: cx.workspaceId }));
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
              {kind.id === "prisma" && latex && (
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
              {p?.figure && !(latex && p.latex) ? (
                <div className="kx-review-figure-art" dangerouslySetInnerHTML={{ __html: p.figure.svg }} />
              ) : latex && p?.latex ? (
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
          {p && p.preamble.length > 0 && latex && <p className="kx-review-hint">Add to the preamble: {p.preamble.join(" ")}</p>}
          {error && <Banner>{error}</Banner>}
        </div>
      </div>
    </Sheet>
  );
}
