// Action Settings (Insert › Links › Action, after an Action Button is drawn): what a click on the
// shape — or the pointer moving over it — does in the slide show, on two tabs as PowerPoint's:
// None, Hyperlink to (next/previous/first/last/last viewed slide, end show, a custom show, a
// slide, a URL), Run program, Play media; and Highlight click. Each tab starts from the shape's own
// action (`shape.inspect` › click / hover); OK sends `shape.action` for each tab that changed, as
// one undo step (egui's `dlg_action`).
import { useEffect, useMemo, useState } from "react";
import { runSteps } from "@key/office-kit/dialogs/engine";
import { Check, Combo, ListBox, Radios, Select, TextInput } from "@key/office-kit/dialogs/fields";
import { Note, Section, Sheet } from "@key/office-kit/dialogs/Sheet";
import type { DialogComponent } from "@key/office-kit/state/editor";
import { registerDialog } from "../../state/controller";
import { deckOf, inspectShape, targetIds } from "./common";
import { actionFromShape, actionParams, HYPERLINK_TARGETS, isHyperlink, obj, sameAction, seedOf, type ActionKind, type ActionState } from "./params";
import "./format.css";

type Tab = "click" | "hover";
const NONE: ActionState = { kind: "none", slide: 0, url: "https://", show: "", path: "", highlight: true };

function ActionTab({ s, set, slides, hover }: { s: ActionState; set: (p: Partial<ActionState>) => void; slides: string[]; hover: boolean }) {
  const group = s.kind === "none" ? "none" : s.kind === "program" ? "program" : s.kind === "playMedia" ? "playMedia" : "link";
  return (
    <>
      <Section title={hover ? "Action on mouse over" : "Action on click"}>
        <div className="kpx-fmt-action">
          <Radios
            value={group}
            onChange={(g) => set({ kind: g === "link" ? (isHyperlink(s.kind) ? s.kind : "next") : (g as ActionKind) })}
            options={[
              { value: "none", label: "None" },
              { value: "link", label: "Hyperlink to:" },
            ]}
          />
          <div className="kpx-fmt-indent">
            <Select<ActionKind> value={isHyperlink(s.kind) ? s.kind : "next"} options={HYPERLINK_TARGETS.map(([value, label]) => ({ value, label }))} onChange={(kind) => set({ kind })} disabled={group !== "link"} width="100%" label="Hyperlink to" />
            {s.kind === "url" && <TextInput value={s.url} onChange={(url) => set({ url })} placeholder="https://" label="Address" />}
            {s.kind === "slide" && <ListBox label="Slide" height={140} items={slides.map((t, i) => ({ value: i, label: `${i + 1}. ${t || "Untitled"}` }))} value={s.slide} onChange={(slide) => set({ slide })} />}
            {s.kind === "customShow" && <Combo value={s.show} onChange={(show) => set({ show })} options={s.show ? [s.show] : []} placeholder="Custom show name" label="Custom show" />}
          </div>
          <Radios value={group} onChange={(g) => set({ kind: g as ActionKind })} options={[{ value: "program", label: "Run program:" }]} />
          <div className="kpx-fmt-indent">
            <TextInput value={s.path} onChange={(path) => set({ path })} disabled={group !== "program"} placeholder="Path to the program" label="Program" />
          </div>
          <Radios value={group} onChange={(g) => set({ kind: g as ActionKind })} options={[{ value: "playMedia", label: "Play the shape's media" }]} />
        </div>
      </Section>
      <Check checked={s.highlight} onChange={(highlight) => set({ highlight })} label={hover ? "Highlight when mouse over" : "Highlight click"} />
    </>
  );
}

const ActionDialog: DialogComponent = ({ editor, props, close }) => {
  const seed = seedOf(props);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const ids = useMemo(() => targetIds(editor, seed), [editor, props]);
  const d = deckOf(editor).deck;
  const slides = d.slides.map((x) => x.title);
  const [tab, setTab] = useState<Tab>(seed.on === "hover" ? "hover" : "click");
  const [start, setStart] = useState<Record<Tab, ActionState>>({ click: NONE, hover: NONE });
  const [now, setNow] = useState<Record<Tab, ActionState>>({ click: NONE, hover: NONE });

  useEffect(() => {
    if (ids[0] === undefined) return;
    let live = true;
    inspectShape(editor, ids[0]).then((v) => {
      if (!live || !v) return;
      const shape = obj(v.shape);
      const slideIds = d.slides.map((x) => x.id);
      const s = { click: actionFromShape(shape.click, slideIds), hover: actionFromShape(shape.hover, slideIds) };
      setStart(s);
      setNow(s);
    });
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const set = (p: Partial<ActionState>) => setNow((n) => ({ ...n, [tab]: { ...n[tab], ...p } }));
  return (
    <Sheet
      title="Action Settings"
      width={460}
      close={close}
      name="action"
      tabs={[{ id: "click", label: "Mouse Click" }, { id: "hover", label: "Mouse Over" }]}
      tab={tab}
      onTab={(t) => setTab(t as Tab)}
      okDisabled={!ids.length}
      onOk={async () => {
        const steps: [string, unknown][] = [];
        for (const t of ["click", "hover"] as Tab[]) {
          if (sameAction(now[t], start[t])) continue;
          const p = actionParams(t, now[t]);
          if (Array.isArray(seed.ids) || typeof seed.id === "number") p.ids = ids;
          steps.push(["shape.action", p]);
        }
        if (steps.length) await runSteps(editor, steps);
        close();
      }}
    >
      <ActionTab s={now[tab]} set={set} slides={slides} hover={tab === "hover"} />
      {!ids.length && <Note tone="warning">Select a shape first.</Note>}
    </Sheet>
  );
};

registerDialog("action", ActionDialog);
