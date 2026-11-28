// Manage Styles (`manageStyles {style?}`, egui styles.rs): every paragraph, character, linked and
// table style, as recommended (priority, name) or alphabetically; the selected one's preview and
// description; Show in the Styles gallery / Hide from style lists (`styles.setVisibility`); Modify…
// and New Style… (the style form over this sheet); Delete (`styles.delete`, custom styles only).
import { useEffect, useState } from "react";
import { registerDialog, type DialogComponent } from "../../state/editor";
import { Button, Check, confirm, errorText, GreyText, ListBox, Note, openChild, Preview, Row, Section, Select, Sheet, str, useLoad } from "../shared";
import { colorOf, describe, manageList, resolveStyle, sampleCss, styleGlyph, type ManagedStyle } from "./style-util";

const ManageStyles: DialogComponent = ({ editor, props, close }) => {
  const [alphabetical, setAlphabetical] = useState(false);
  const [selected, setSelected] = useState<string>(str(props?.style));
  const [error, setError] = useState<string | null>(null);
  const list = useLoad(() => manageList(editor, alphabetical), [alphabetical]);
  const styles = list.data ?? [];
  // Keep a selection: the asked-for style, else the first.
  useEffect(() => {
    if (!list.data) return;
    if (!list.data.some((s) => s.id === selected || s.name === selected)) setSelected(list.data[0]?.id ?? "");
    else {
      const byName = list.data.find((s) => s.name === selected);
      if (byName) setSelected(byName.id);
    }
  }, [list.data, selected]);
  const cur: ManagedStyle | undefined = styles.find((s) => s.id === selected);
  const sample = useLoad(async () => (cur && cur.type !== "table" ? resolveStyle(editor, cur.id) : null), [cur?.id, list.data]);

  const act = async (fn: () => Promise<void>) => {
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError(errorText(e));
    }
    list.reload();
  };
  const modify = (id: string) =>
    act(async () => {
      const r = await openChild<{ id: string }>(editor, "modifyStyle", { style: id });
      if (r?.id) setSelected(r.id);
    });
  const create = () =>
    act(async () => {
      const r = await openChild<{ id: string }>(editor, "newStyle", { basedOn: cur?.name ?? "Normal" });
      if (r?.id) setSelected(r.id);
    });
  const remove = (st: ManagedStyle) =>
    act(async () => {
      const ok = await confirm({
        title: `Delete “${st.name}”?`,
        message: st.type === "table" ? "Tables that use it take Table Grid." : "Text that uses it takes the style it was based on.",
        ok: "Delete",
        destructive: true,
      });
      if (!ok) return;
      await editor.run("styles.delete", { style: st.id });
      setSelected("");
    });
  const visibility = (st: ManagedStyle, change: { gallery?: boolean; hidden?: boolean }) => act(async () => void (await editor.run("styles.setVisibility", { style: st.id, ...change })));

  const r = sample.data;
  const chr = r
    ? { font: str(r.chr.font), size: typeof r.chr.size === "number" ? r.chr.size : 11, bold: r.chr.bold === true, italic: r.chr.italic === true, underline: typeof r.chr.underline === "string" && r.chr.underline !== "none", color: colorOf(r.chr.color) }
    : null;
  const align = r && typeof r.para.align === "string" ? (r.para.align === "distribute" ? "justify" : (r.para.align as "left")) : "left";
  return (
    <Sheet title="Manage Styles" width={560} close={close} noCancel okLabel="Close" onOk={close} error={error ?? list.error} name="manageStyles">
      <Section>
        <Row label="Sort order">
          <Select
            value={alphabetical ? "alpha" : "recommended"}
            options={[
              ["recommended", "As Recommended"],
              ["alpha", "Alphabetical"],
            ]}
            onChange={(v) => setAlphabetical(v === "alpha")}
            label="Sort order"
          />
        </Row>
      </Section>
      <Section title="Styles" plain>
        <ListBox
          label="Styles"
          height={220}
          value={cur?.id ?? null}
          onChange={setSelected}
          onActivate={(id) => {
            const st = styles.find((s) => s.id === id);
            if (st && st.type !== "table") void modify(id);
          }}
          empty={list.loading ? "Loading…" : "No styles"}
          items={styles.map((s) => ({ value: s.id, label: s.name, detail: s.hidden ? "hidden" : s.inGallery ? "gallery" : undefined }))}
          render={(it) => {
            const st = styles.find((s) => s.id === it.value);
            return (
              <span className="kdx-style-row" data-hidden={st?.hidden || undefined}>
                <span className="kdx-style-glyph" aria-hidden="true">
                  {st ? styleGlyph(st.type) : ""}
                </span>
                {it.label}
              </span>
            );
          }}
        />
      </Section>
      {cur && (
        <>
          <Section title="Preview" plain>
            <Preview height={84} center={false}>
              {cur.type === "table" ? (
                <div className="kdx-style-table" aria-hidden="true">
                  {Array.from({ length: 9 }, (_, i) => (
                    <span key={i} />
                  ))}
                </div>
              ) : (
                <>
                  <GreyText lines={1} />
                  <div className="kdx-style-sample" style={{ ...(chr ? sampleCss(chr) : null), textAlign: align }}>
                    {cur.name}
                  </div>
                  <GreyText lines={1} />
                </>
              )}
            </Preview>
            <Note>{describe(cur)}</Note>
          </Section>
          <Section plain>
            {cur.type !== "table" && <Check checked={cur.inGallery} onChange={(v) => void visibility(cur, { gallery: v })} label="Show in the Styles gallery" />}
            <Check checked={cur.hidden} onChange={(v) => void visibility(cur, { hidden: v })} label="Hide from style lists" />
            <div className="kdx-inline">
              <Button onClick={() => void modify(cur.id)} disabled={cur.type === "table"} title={cur.type === "table" ? "Table styles are edited from Table Design." : undefined}>
                Modify…
              </Button>
              <Button onClick={() => void create()}>New Style…</Button>
              <Button variant="danger" onClick={() => void remove(cur)} disabled={cur.builtIn} title={cur.builtIn ? "Built-in styles can't be deleted." : undefined}>
                Delete
              </Button>
            </div>
          </Section>
        </>
      )}
      {!cur && styles.length > 0 && (
        <Section plain>
          <div className="kdx-inline">
            <Button onClick={() => void create()}>New Style…</Button>
          </div>
        </Section>
      )}
    </Sheet>
  );
};

registerDialog("manageStyles", ManageStyles);
