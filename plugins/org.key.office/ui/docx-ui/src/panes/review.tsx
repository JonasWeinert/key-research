// Reviewing pane (Review › Tracking › Reviewing Pane: every tracked change with its author, accept
// or reject one by one) and Selection pane (Layout › Arrange › Selection Pane: the document's
// pictures, shapes and objects; click to select).
import { useMemo, useState } from "react";
import type { EditorController } from "../state/editor";
import { registerUiCommand } from "../state/editor";
import { engine, errorText } from "../dialogs/b/kit";
import { Glyph, IconButton, Notice, PaneButton, PaneSection, Placeholder, pane, read, useLive, when } from "./kit";

interface Change {
  kind: string; // insert | delete | format | moveFrom | moveTo | …
  start: unknown;
  end: unknown;
  text: string;
  author?: string | null;
  date?: string | null;
  description?: string;
  move?: string;
}

const KIND: Record<string, [string, string]> = {
  insert: ["Inserted", "insert"],
  delete: ["Deleted", "delete"],
  format: ["Formatted", "format"],
  moveFrom: ["Moved from", "delete"],
  moveTo: ["Moved to", "insert"],
  paraInsert: ["Inserted paragraph", "insert"],
  paraDelete: ["Deleted paragraph", "delete"],
  property: ["Formatted", "format"],
};

function Reviewing({ editor }: { editor: EditorController }) {
  const changes = useLive(editor, () => read<Change[]>(editor, "review.changes"));
  const comments = useLive(editor, () => read<unknown[]>(editor, "review.comments"));
  const [problem, setProblem] = useState<string | null>(null);
  const [active, setActive] = useState<number | null>(null);
  const list = changes.data ?? [];
  const counts = useMemo(() => {
    const c = { insert: 0, delete: 0, format: 0, move: 0 };
    for (const x of list) {
      if (x.kind.startsWith("move")) c.move++;
      else if (x.kind === "format" || x.kind === "property") c.format++;
      else if (x.kind.toLowerCase().includes("delete")) c.delete++;
      else c.insert++;
    }
    return c;
  }, [list]);
  const act = async (id: string, params?: unknown) => {
    try {
      setProblem(null);
      await engine(editor, id, params);
      changes.reload();
    } catch (e) {
      setProblem(errorText(e));
    }
  };
  const onOne = async (c: Change, i: number, verb?: "review.accept" | "review.reject") => {
    setActive(i);
    try {
      await engine(editor, "select.range", { anchor: c.start, focus: c.end });
      if (verb) await act(verb, {});
    } catch (e) {
      setProblem(errorText(e));
    }
  };
  const total = list.length;
  return (
    <div>
      <p className="kdxp-placeholder" style={{ margin: "2px 6px 8px" }}>
        {total === 0 ? "No revisions" : `${total} revision${total === 1 ? "" : "s"}`}
        {comments.data?.length ? ` · ${comments.data.length} comment${comments.data.length === 1 ? "" : "s"}` : ""}
      </p>
      {total > 0 && (
        <div className="kdxp-kv" style={{ marginBottom: 10 }}>
          <span>Insertions</span>
          <span>{counts.insert}</span>
          <span>Deletions</span>
          <span>{counts.delete}</span>
          <span>Moves</span>
          <span>{counts.move}</span>
          <span>Formatting</span>
          <span>{counts.format}</span>
        </div>
      )}
      <div className="kdxp-actions" style={{ marginBottom: 8 }}>
        <PaneButton onClick={() => void act("review.previousChange")} title="Previous change" aria-label="Previous change">
          <Glyph name="chevronUp" size={10} />
        </PaneButton>
        <PaneButton onClick={() => void act("review.nextChange")} title="Next change" aria-label="Next change">
          <Glyph name="chevronDown" size={10} />
        </PaneButton>
        <PaneButton disabled={!total} onClick={() => void act("review.acceptAll")}>
          Accept All
        </PaneButton>
        <PaneButton disabled={!total} variant="danger" onClick={() => void act("review.rejectAll")}>
          Reject All
        </PaneButton>
      </div>
      {(problem || changes.error) && <Notice tone="bad">{problem ?? changes.error}</Notice>}
      {changes.data && !total && <Placeholder>Changes made while Track Changes is on appear here.</Placeholder>}
      {list.map((c, i) => {
        const [label, tone] = KIND[c.kind] ?? [c.kind, "format"];
        return (
          <article key={i} className="kdxp-card" data-active={active === i || undefined} onClick={() => void onOne(c, i)}>
            <header>
              <span className="kdxp-badge" data-kind={tone}>
                {c.description && c.kind === "format" ? "Formatted" : label}
              </span>
              <b>{c.author || "Unknown"}</b>
              <small>{when(c.date)}</small>
            </header>
            {c.description && c.kind === "format" ? <div className="kdxp-muted" style={{ color: "var(--kx-text-2)" }}>{c.description}</div> : null}
            {c.text && (
              <div style={{ fontFamily: "var(--kx-font-serif)", textDecoration: tone === "delete" ? "line-through" : undefined, overflow: "hidden", display: "-webkit-box", WebkitLineClamp: 4, WebkitBoxOrient: "vertical" }}>{c.text}</div>
            )}
            <div className="kdxp-actions" onClick={(e) => e.stopPropagation()}>
              <IconButton label="Accept" onClick={() => void onOne(c, i, "review.accept")}>
                <Glyph name="check" />
              </IconButton>
              <IconButton label="Reject" onClick={() => void onOne(c, i, "review.reject")}>
                <Glyph name="close" size={10} />
              </IconButton>
            </div>
          </article>
        );
      })}
    </div>
  );
}

interface Obj {
  index: number;
  kind: string;
  name: string;
  pos: unknown;
  size?: { width?: number; height?: number } | [number, number] | null;
  hidden?: boolean;
}

function Selection({ editor }: { editor: EditorController }) {
  const objects = useLive(editor, () => read<Obj[]>(editor, "arrange.selectionPane"));
  const [picked, setPicked] = useState<Set<number>>(new Set());
  const [problem, setProblem] = useState<string | null>(null);
  const list = objects.data ?? [];
  const pick = async (o: Obj, add: boolean) => {
    try {
      setProblem(null);
      if (add && picked.size) {
        await engine(editor, "select.addObject", { index: o.index });
        setPicked(new Set([...picked, o.index]));
      } else {
        await engine(editor, "select.objects", { index: o.index });
        setPicked(new Set([o.index]));
      }
    } catch (e) {
      setProblem(errorText(e));
    }
  };
  const act = async (id: string) => {
    try {
      await engine(editor, id, {});
      objects.reload();
    } catch (e) {
      setProblem(errorText(e));
    }
  };
  const groups = (["picture", "shape", "graphic", "group", "object"] as const).map((k) => [k, list.filter((o) => o.kind === k)] as const).filter(([, l]) => l.length);
  const titles: Record<string, string> = { picture: "Pictures", shape: "Shapes", graphic: "Charts and graphics", group: "Groups", object: "Other objects" };
  return (
    <div>
      <div className="kdxp-actions" style={{ marginTop: 0, marginBottom: 6 }}>
        <PaneButton disabled={!picked.size} onClick={() => void act("arrange.bringForward")}>
          <Glyph name="bringForward" /> Bring Forward
        </PaneButton>
        <PaneButton disabled={!picked.size} onClick={() => void act("arrange.sendBackward")}>
          <Glyph name="sendBackward" /> Send Backward
        </PaneButton>
        <PaneButton disabled={picked.size < 2} onClick={() => void act("arrange.group")}>
          Group
        </PaneButton>
      </div>
      {(problem || objects.error) && <Notice tone="bad">{problem ?? objects.error}</Notice>}
      {objects.data && !list.length && <Placeholder>This document has no pictures, shapes or other objects.</Placeholder>}
      {groups.map(([k, l]) => (
        <PaneSection key={k} title={titles[k]} count={l.length}>
          {l.map((o) => (
            <button key={o.index} type="button" className="kdxp-row" aria-selected={picked.has(o.index)} data-dim={o.hidden || undefined} onClick={(e) => void pick(o, e.shiftKey || e.metaKey)} title="Shift-click to add to the selection">
              <span className="kdxp-grow">{o.name}</span>
              {o.hidden && <Glyph name="eyeOff" />}
            </button>
          ))}
        </PaneSection>
      ))}
      <p className="kdxp-placeholder" style={{ margin: "12px 6px" }}>
        Shift-click to select more than one.
      </p>
    </div>
  );
}

pane({ id: "reviewing", title: "Revisions", side: "left", width: 280, component: Reviewing });
pane({ id: "selection", title: "Selection", side: "right", width: 250, component: Selection });
// Both are lists in the engine: the ribbon buttons show them as panes.
registerUiCommand("review.changes", (editor) => editor.togglePane("reviewing"));
registerUiCommand("arrange.selectionPane", (editor) => editor.togglePane("selection"));
