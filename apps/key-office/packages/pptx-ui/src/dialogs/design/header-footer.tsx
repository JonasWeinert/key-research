// Insert › Header & Footer (`headerFooter`, also `design.headerFooter {}`): the date (updating
// automatically in a format, or fixed text), the slide number and the footer, hidden on title
// slides; Apply (this slide) or Apply to All (egui `dlg_header_footer`).
import { useState } from "react";
import { Check, Radios, Select, TextInput } from "@key/office-kit/dialogs/fields";
import { Button, Section, Sheet } from "@key/office-kit/dialogs/Sheet";
import { query, useLoad } from "@key/office-kit/dialogs/engine";
import type { DialogComponent } from "@key/office-kit/state/editor";
import { registerDialog } from "../../state/controller";
import { dateFormats, headerFooterParams, readHeaderFooter, type HeaderFooter } from "./util";

const HeaderFooterDialog: DialogComponent = ({ editor, close }) => {
  const loaded = useLoad(async () => {
    const [inspect, slide] = await Promise.all([query(editor, "document.inspect"), query(editor, "slide.inspect", {})]);
    return readHeaderFooter(inspect, slide);
  }, []);
  const [edit, setEdit] = useState<HeaderFooter | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const was = loaded.data;
  const s = edit ?? was;
  const set = (p: Partial<HeaderFooter>) => s && setEdit({ ...s, ...p });
  const formats = dateFormats();

  const apply = async (all: boolean) => {
    if (!s || !was) return close();
    setBusy(true);
    setError(null);
    try {
      await editor.run("design.headerFooter", headerFooterParams(was, s, all));
      close();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Sheet
      title="Header and Footer"
      width={460}
      onOk={() => apply(true)}
      okLabel="Apply to All"
      okDisabled={!s || busy}
      footerEnd={<Button disabled={!s || busy} onClick={() => void apply(false)}>Apply</Button>}
      close={close}
      error={error ?? loaded.error}
      name="headerFooter"
    >
      {s && (
        <>
          <Section title="Include on slide">
            <Check checked={s.date} label="Date and time" onChange={(v) => set({ date: v })} />
            <div className="kpx-dd-indent" data-disabled={!s.date || undefined}>
              <Radios<string>
                value={s.fixed ? "fixed" : "auto"}
                disabled={!s.date}
                options={[["auto", "Update automatically"], ["fixed", "Fixed"]]}
                onChange={(v) => set({ fixed: v === "fixed" })}
              />
              {s.fixed ? (
                <TextInput value={s.dateText} disabled={!s.date} label="Fixed date" placeholder={formats[0][1]} onChange={(v) => set({ dateText: v })} />
              ) : (
                <Select<string>
                  value={s.dateFormat ?? "datetime1"}
                  disabled={!s.date}
                  label="Date format"
                  options={formats.map(([k, sample]) => ({ value: k, label: sample }))}
                  onChange={(v) => set({ dateFormat: v })}
                />
              )}
            </div>
            <Check checked={s.slideNumber} label="Slide number" onChange={(v) => set({ slideNumber: v })} />
            <Check checked={s.footer} label="Footer" onChange={(v) => set({ footer: v })} />
            <div className="kpx-dd-indent">
              <TextInput value={s.footerText} disabled={!s.footer} label="Footer text" onChange={(v) => set({ footerText: v })} />
            </div>
          </Section>
          <Section>
            <Check checked={s.hideOnTitle} label="Don't show on title slide" onChange={(v) => set({ hideOnTitle: v })} />
          </Section>
          <div className="kpx-dd-hf-preview" aria-hidden="true">
            <span className="kpx-dd-hf-slide">
              <i data-on={(s.date && !(s.fixed && !s.dateText)) || undefined} data-at="left" />
              <i data-on={s.footer || undefined} data-at="center" />
              <i data-on={s.slideNumber || undefined} data-at="right" />
            </span>
          </div>
        </>
      )}
    </Sheet>
  );
};

registerDialog("headerFooter", HeaderFooterDialog);
