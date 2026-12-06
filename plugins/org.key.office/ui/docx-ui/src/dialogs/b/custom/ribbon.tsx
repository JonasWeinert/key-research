// Customize Ribbon / Quick Access Toolbar (egui dialogs_ribbon.rs). The layout is the engine's
// (`tools.customizeRibbon`, persisted in the session's ribbon layout); every button runs one change
// at once, and the ribbon reads the same layout.
//
// Host query `ribbonLayout` → { tabs: [{ name, custom?, hidden?, groups?: [{ name, commands }] }], qat: [id],
// ribbonDefault?: bool, qatDefault?: bool } (the same `tabs`/`qat` every `tools.customizeRibbon` answers with).
import { useMemo, useState } from "react";
import type { DialogComponent, EditorController } from "../../../state/editor";
import { arr, bool, Btn, Check, dialog, engine, errorText, ListBox, obj, query, Row, Section, Sheet, str, Tabs, TextField, useAsync } from "../kit";
import { categories } from "./keyboard";
import { InlineIcon as Icon } from "@key/office-kit/icons";

interface TabEntry {
  name: string;
  custom: boolean;
  hidden: boolean;
  groups: { name: string; commands: string[] }[];
}
interface Layout {
  tabs: TabEntry[];
  qat: string[];
  ribbonDefault: boolean | null;
  qatDefault: boolean | null;
}
interface Item {
  tab: string;
  group?: string;
  command?: string;
}
const keyOf = (i: Item) => JSON.stringify([i.tab, i.group ?? null, i.command ?? null]);
const address = (i: Item) => ({ tab: i.tab, ...(i.group ? { group: i.group } : {}), ...(i.command ? { command: i.command } : {}) });

function layoutOf(v: unknown): Layout {
  const o = obj(v);
  return {
    tabs: arr(o.tabs).map((t) => {
      const x = obj(t);
      return { name: str(x.name), custom: bool(x.custom), hidden: bool(x.hidden), groups: arr(x.groups).map((g) => ({ name: str(obj(g).name), commands: arr<string>(obj(g).commands) })) };
    }),
    qat: arr<string>(o.qat),
    ribbonDefault: typeof o.ribbonDefault === "boolean" ? o.ribbonDefault : null,
    qatDefault: typeof o.qatDefault === "boolean" ? o.qatDefault : null,
  };
}

async function readLayout(editor: EditorController): Promise<Layout> {
  try {
    return layoutOf(await query(editor, "ribbonLayout"));
  } catch {
    // Without the query: a change that changes nothing (Home is never hidden by default) answers with the layout.
    return layoutOf(await engine(editor, "tools.customizeRibbon", { show: "Home" }));
  }
}

function customizeRibbon(start: "ribbon" | "qat"): DialogComponent {
  return ({ editor, close }) => {
    const [page, setPage] = useState<"ribbon" | "qat">(start);
    const loaded = useAsync(() => readLayout(editor), []);
    const [layout, setLayout] = useState<Layout | null>(null);
    const l = layout ?? loaded.data ?? null;
    const cats = useMemo(() => categories(editor), [editor]);
    const [category, setCategory] = useState<string>(cats.find((c) => c === "Home") ?? cats[0] ?? "");
    const [filter, setFilter] = useState("");
    const [command, setCommand] = useState<string | null>(null);
    const [selected, setSelected] = useState<Item | null>(null);
    const [qatSelected, setQatSelected] = useState<string | null>(null);
    const [renaming, setRenaming] = useState<string | null>(null);
    const [confirmReset, setConfirmReset] = useState(false);
    const [message, setMessage] = useState<string | null>(loaded.error ?? null);
    const [showQat, setShowQat] = useState(editor.command("ui.quickAccessToolbar").checked ?? true);

    const label = (id: string) => editor.info(id)?.label ?? id;
    const commands = useMemo(() => {
      const q = filter.trim().toLowerCase();
      return editor.commandList
        .filter((c) => (q ? c.id.toLowerCase().includes(q) || c.label.toLowerCase().includes(q) : category === "" || c.location.split(" › ")[0] === category))
        .sort((a, b) => a.label.toLowerCase().localeCompare(b.label.toLowerCase()) || a.id.localeCompare(b.id));
    }, [editor, category, filter]);
    const cmd = command && commands.some((c) => c.id === command) ? command : commands[0]?.id ?? null;

    const rows = useMemo(() => {
      const out: { item: Item; depth: number; text: string; shown?: boolean }[] = [];
      for (const t of l?.tabs ?? []) {
        out.push({ item: { tab: t.name }, depth: 0, text: t.custom ? `${t.name} (Custom)` : t.name, shown: !t.hidden });
        for (const g of t.groups) {
          out.push({ item: { tab: t.name, group: g.name }, depth: 1, text: `${g.name} (Custom)` });
          for (const id of g.commands) out.push({ item: { tab: t.name, group: g.name, command: id }, depth: 2, text: label(id) });
        }
      }
      return out;
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [l]);
    const sel = selected && rows.some((r) => keyOf(r.item) === keyOf(selected)) ? selected : rows[0]?.item ?? null;
    const qatSel = qatSelected && l?.qat.includes(qatSelected) ? qatSelected : l?.qat[0] ?? null;
    const customTabs = (l?.tabs ?? []).filter((t) => t.custom).map((t) => t.name);
    const renamable = (i: Item | null) => !!i && !i.command && (!!i.group || customTabs.includes(i.tab));

    /** One change; the reply carries the new layout. Returns the reply, or null on refusal. */
    const change = async (params: Record<string, unknown>) => {
      try {
        setMessage(null);
        const v = obj(await engine(editor, "tools.customizeRibbon", params));
        const next = layoutOf(v);
        const key = Object.keys(params)[0];
        setLayout({
          ...next,
          ribbonDefault: key === "reset" && params.reset === "ribbon" ? true : key === "reset" || key.startsWith("qat") ? l?.ribbonDefault ?? null : false,
          qatDefault: key === "reset" && params.reset === "qat" ? true : key.startsWith("qat") ? false : l?.qatDefault ?? null,
        });
        return v;
      } catch (e) {
        setMessage(errorText(e));
        return null;
      }
    };

    const addToRibbon = async () => {
      if (!sel?.group || !cmd) return;
      if (await change({ add: { ...address({ tab: sel.tab, group: sel.group }), command: cmd, ...(sel.command ? { after: sel.command } : {}) } }))
        setSelected({ tab: sel.tab, group: sel.group, command: cmd });
    };
    const removeFromRibbon = async () => {
      if (!sel) return;
      if (await change({ remove: address(sel) })) setSelected(sel.command ? { tab: sel.tab, group: sel.group } : { tab: sel.tab });
    };
    const rename = async (to: string) => {
      if (!sel || !to.trim()) return;
      const v = await change({ rename: { ...address(sel), to: to.trim() } });
      if (v) {
        const name = str(v.name, to.trim());
        setSelected(sel.group ? { tab: sel.tab, group: name } : { tab: name });
      }
      setRenaming(null);
    };
    const reset = async () => {
      setConfirmReset(false);
      if (await change({ reset: page === "ribbon" ? "ribbon" : "qat" })) setSelected(null);
    };
    const canReset = page === "ribbon" ? l?.ribbonDefault !== true : l?.qatDefault !== true;

    if (loaded.loading && !l) return <Sheet title="Customize Ribbon" size="xl" onCancel={close}><div className="kdxb-loading">Loading…</div></Sheet>;
    return (
      <Sheet
        title={page === "ribbon" ? "Customize Ribbon" : "Customize Quick Access Toolbar"}
        size="xl"
        onCancel={close}
        cancelLabel="Close"
        error={message}
        start={
          confirmReset ? (
            <span className="kdxb-inline">
              <span className="kdxb-muted">{page === "ribbon" ? "Remove every custom tab and group and show all tabs again?" : "Put the default commands back on the Quick Access Toolbar?"}</span>
              <Btn size="small" variant="danger" onClick={reset}>Reset</Btn>
              <Btn size="small" onClick={() => setConfirmReset(false)}>Cancel</Btn>
            </span>
          ) : (
            <Btn disabled={!canReset} onClick={() => setConfirmReset(true)}>Reset…</Btn>
          )
        }
      >
        <Tabs value={page} tabs={[{ value: "ribbon", label: "Ribbon" }, { value: "qat", label: "Quick Access Toolbar" }]} onChange={(p) => (setPage(p), setMessage(null), setConfirmReset(false))} />
        <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr) auto minmax(0, 1fr)", gap: 12, alignItems: "start" }}>
          <div>
            <Section title="Choose commands from">
              <Row>
                <TextField value={filter} onChange={setFilter} placeholder="Search" type="search" />
              </Row>
              {!filter.trim() && (
                <Row>
                  <select className="kdxb-select" style={{ flex: 1 }} value={category} onChange={(e) => (setCategory(e.target.value), setCommand(null))}>
                    {cats.map((c) => <option key={c} value={c}>{c}</option>)}
                    <option value="">All Commands</option>
                  </select>
                </Row>
              )}
            </Section>
            <div style={{ marginTop: 8 }}>
              <ListBox items={commands.map((c) => ({ key: c.id, label: c.label }))} value={cmd} onChange={setCommand} onActivate={() => (page === "ribbon" ? addToRibbon() : cmd && change({ qatAdd: cmd }).then((v) => v && setQatSelected(cmd)))} height={300} label="Commands" empty="No matching commands" />
            </div>
            {cmd && <p className="kdxb-note">{editor.info(cmd)?.location || "Not on the ribbon"} · {cmd}</p>}
          </div>
          <div className="kdxb-stack" style={{ marginTop: 90 }}>
            {page === "ribbon" ? (
              <>
                <Btn disabled={!sel?.group || !cmd} onClick={addToRibbon}>Add <Icon name="chevronRight" size={10} /></Btn>
                <Btn disabled={!sel || !(sel.group || customTabs.includes(sel.tab))} onClick={removeFromRibbon}><Icon name="chevronLeft" size={10} /> Remove</Btn>
              </>
            ) : (
              <>
                <Btn disabled={!cmd || !!l?.qat.includes(cmd)} onClick={() => cmd && change({ qatAdd: cmd }).then((v) => v && setQatSelected(cmd))}>Add <Icon name="chevronRight" size={10} /></Btn>
                <Btn disabled={!qatSel} onClick={() => qatSel && change({ qatRemove: qatSel })}><Icon name="chevronLeft" size={10} /> Remove</Btn>
              </>
            )}
          </div>
          <div>
            {page === "ribbon" ? (
              <>
                <Section title="Ribbon tabs">
                  <div className="kdxb-list" role="tree" aria-label="Ribbon tabs" style={{ height: 300 }}>
                    {rows.map((r) => {
                      const k = keyOf(r.item);
                      const on = !!sel && keyOf(sel) === k;
                      return (
                        <div key={k} role="treeitem" aria-selected={on} className="kdxb-list-row" data-indent={r.depth || undefined} onMouseDown={() => setSelected(r.item)} onDoubleClick={() => renamable(r.item) && setRenaming(r.item.group ?? r.item.tab)}>
                          {r.shown != null && (
                            <input type="checkbox" aria-label={`Show ${r.text}`} checked={r.shown} onMouseDown={(e) => e.stopPropagation()} onChange={(e) => change({ [e.target.checked ? "show" : "hide"]: r.item.tab })} style={{ margin: 0, accentColor: "var(--kx-accent)" }} />
                          )}
                          <span style={r.depth === 0 ? { fontWeight: 600 } : undefined}>{r.text}</span>
                        </div>
                      );
                    })}
                  </div>
                </Section>
                <div className="kdxb-inline" style={{ marginTop: 8 }}>
                  <Btn size="small" onClick={() => change({ move: { ...address(sel ?? { tab: "" }), by: -1 } })} disabled={!sel}>Up</Btn>
                  <Btn size="small" onClick={() => change({ move: { ...address(sel ?? { tab: "" }), by: 1 } })} disabled={!sel}>Down</Btn>
                  <Btn size="small" onClick={async () => { const v = await change({ newTab: { after: sel?.tab } }); if (v && typeof v.tab === "string") setSelected({ tab: v.tab, group: "New Group" }); }}>New Tab</Btn>
                  <Btn size="small" disabled={!sel} onClick={async () => { const v = await change({ newGroup: { tab: sel?.tab } }); if (v && typeof v.group === "string" && sel) setSelected({ tab: sel.tab, group: v.group }); }}>New Group</Btn>
                  <Btn size="small" disabled={!renamable(sel)} onClick={() => setRenaming(sel?.group ?? sel?.tab ?? "")}>Rename…</Btn>
                </div>
                {renaming != null && (
                  <Section>
                    <Row label="Display name">
                      <TextField value={renaming} onChange={setRenaming} autoFocus data-enter onKeyDown={(e) => e.key === "Enter" && rename(renaming)} />
                      <Btn size="small" variant="primary" disabled={!renaming.trim()} onClick={() => rename(renaming)}>Rename</Btn>
                      <Btn size="small" onClick={() => setRenaming(null)}>Cancel</Btn>
                    </Row>
                  </Section>
                )}
              </>
            ) : (
              <>
                <Section title="Quick Access Toolbar">
                  <ListBox items={(l?.qat ?? []).map((id) => ({ key: id, label: label(id) }))} value={qatSel} onChange={setQatSelected} height={300} label="Quick Access Toolbar" empty="No commands" />
                </Section>
                <div className="kdxb-inline" style={{ marginTop: 8 }}>
                  <Btn size="small" disabled={!qatSel} onClick={() => qatSel && change({ qatMove: { command: qatSel, by: -1 } })}>Up</Btn>
                  <Btn size="small" disabled={!qatSel} onClick={() => qatSel && change({ qatMove: { command: qatSel, by: 1 } })}>Down</Btn>
                  <span style={{ flex: 1 }} />
                  <Check
                    checked={showQat}
                    onChange={async (v) => {
                      setShowQat(v);
                      try {
                        await editor.run("ui.quickAccessToolbar", { value: v });
                      } catch (e) {
                        setMessage(errorText(e));
                      }
                    }}
                    label="Show Quick Access Toolbar"
                  />
                </div>
              </>
            )}
          </div>
        </div>
      </Sheet>
    );
  };
}

dialog("customizeRibbon", customizeRibbon("ribbon"));
dialog("customizeQuickAccess", customizeRibbon("qat"));
