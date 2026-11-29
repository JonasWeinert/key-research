// Hyphenation (Layout › Hyphenation › Hyphenation Options…, `hyphenation`) and Manual Hyphenation
// (`manualHyphenation`): the document's automatic hyphenation settings, then one word at a time
// with its possible breaks; Yes puts an optional hyphen at the chosen break.
import { useCallback, useEffect, useState } from "react";
import { registerDialog, type DialogComponent, type EditorController } from "../../state/editor";
import { Button, Check, Field, Grid, MeasureInput, NumberInput, obj, arr, num, query, Section, Segmented, Sheet, str, useLoad, errorText } from "../shared";
import { comparePos, readSettings, utf8Length, withOff } from "./layout-util";
import "./layout.css";

interface HyphenationForm {
  auto: boolean;
  caps: boolean;
  zone: number;
  /** Consecutive hyphens; 0 = no limit. */
  limit: number;
}

export const hyphenationParams = (f: HyphenationForm) => ({ value: f.auto, caps: f.caps, zone: Math.max(0, f.zone), limit: f.limit });

const HyphenationDialog: DialogComponent = ({ editor, close }) => {
  const loaded = useLoad(async () => {
    const s = await readSettings(editor);
    const form: HyphenationForm = {
      auto: s.autoHyphenation === true,
      caps: s.hyphenateCaps !== false,
      zone: Math.max(0, num(s.hyphenationZone, 18)!),
      limit: num(s.consecutiveHyphenLimit, 0)!,
    };
    return form;
  }, []);
  const [edit, setEdit] = useState<HyphenationForm | null>(null);
  const f = edit ?? loaded.data;
  const set = (p: Partial<HyphenationForm>) => f && setEdit({ ...f, ...p });
  return (
    <Sheet
      title="Hyphenation"
      width={420}
      onOk={async () => {
        if (f) await editor.run("layout.hyphenation", hyphenationParams(f));
        close();
      }}
      okDisabled={!f}
      close={close}
      error={loaded.error}
      footerStart={
        // Manual… keeps what was set here and moves on to manual hyphenation.
        <Button
          disabled={!f}
          onClick={async () => {
            if (f) await editor.run("layout.hyphenation", hyphenationParams(f));
            close();
            editor.openDialog("manualHyphenation");
          }}
        >
          Manual…
        </Button>
      }
      name="hyphenation"
    >
      {f && (
        <>
          <Section plain>
            <Check checked={f.auto} onChange={(v) => set({ auto: v })} label="Automatically hyphenate document" />
            <Check checked={f.caps} onChange={(v) => set({ caps: v })} label="Hyphenate words in CAPS" />
          </Section>
          <Section title="Options">
            <div className="kdx-pad">
              <Grid cols={2}>
                <Field label="Hyphenation zone">
                  <MeasureInput value={f.zone} min={0} max={22 * 72} onChange={(v) => v !== null && set({ zone: v })} />
                </Field>
                <Field label="Limit consecutive hyphens to">
                  <NumberInput value={f.limit === 0 ? null : f.limit} placeholder="No limit" min={0} max={99} decimals={0} onChange={(v) => set({ limit: v === null ? 0 : Math.round(v) })} />
                </Field>
              </Grid>
            </div>
          </Section>
        </>
      )}
    </Sheet>
  );
};

interface Candidate {
  word: string;
  pos: unknown;
  /** Char indices a hyphen may go before. */
  points: number[];
  choice: number;
  done: boolean;
}

/** The next word from `from` that could be hyphenated at a line end, selected so the page shows it. */
async function nextWord(editor: EditorController, from: unknown): Promise<Candidate> {
  let c: Record<string, unknown>;
  try {
    c = obj(await query(editor, "layout.manualHyphenation", { from }));
  } catch {
    c = { done: true };
  }
  const points = arr(c.points).map((n) => num(n, 0)!);
  const word = str(c.word);
  if (c.pos && c.word !== undefined) {
    const off = num(obj(c.pos).off, 0)!;
    try {
      await editor.run("select.range", { anchor: c.pos, focus: withOff(c.pos, off + utf8Length(word)) });
    } catch {
      /* the word stays unselected */
    }
  }
  return {
    word,
    pos: c.pos ?? null,
    points,
    choice: num(c.suggest, null) ?? points[points.length - 1] ?? 0,
    done: c.done === true || c.word === undefined,
  };
}

const ManualHyphenationDialog: DialogComponent = ({ editor, close }) => {
  const [cand, setCand] = useState<Candidate | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    void (async () => {
      // From the selection's start, or from the start of the document.
      let from: unknown = { block: 0, off: 0 };
      if (!editor.state.selection.collapsed) {
        try {
          const sel = obj(await query(editor, "document.selection"));
          from = comparePos(sel.anchor, sel.focus) <= 0 ? sel.anchor : sel.focus;
        } catch {
          /* from the start */
        }
      }
      setCand(await nextWord(editor, from));
    })();
  }, [editor]);

  const byteOf = (word: string, ch: number) => utf8Length([...word].slice(0, ch).join(""));
  const answer = useCallback(
    async (yes: boolean) => {
      if (!cand || cand.done) return;
      setBusy(true);
      setError(null);
      try {
        const off = num(obj(cand.pos).off, 0)!;
        if (yes) {
          await editor.run("caret.set", { pos: withOff(cand.pos, off + byteOf(cand.word, cand.choice)) });
          await editor.run("text.optionalHyphen", {});
        }
        // Both answers go on after the word (and the soft hyphen Yes inserted).
        const past = utf8Length(cand.word) + (yes ? utf8Length("\u00ad") : 0);
        setCand(await nextWord(editor, withOff(cand.pos, off + past)));
      } catch (e) {
        setError(errorText(e));
      } finally {
        setBusy(false);
      }
    },
    [cand, editor],
  );

  const chars = cand ? [...cand.word] : [];
  const pieces: [number, string][] = [];
  let from = 0;
  for (const pt of cand?.points ?? []) {
    pieces.push([pt, chars.slice(from, pt).join("") + "-"]);
    from = pt;
  }
  const rest = chars.slice(from).join("");
  return (
    <Sheet
      title="Manual Hyphenation"
      width={440}
      noCancel={!!cand?.done}
      cancelLabel="Cancel"
      okLabel={cand?.done ? "Close" : "Yes"}
      onOk={cand?.done ? close : () => answer(true)}
      okDisabled={!cand || busy}
      footerEnd={
        cand && !cand.done ? (
          <Button disabled={busy} onClick={() => void answer(false)}>
            No
          </Button>
        ) : null
      }
      close={close}
      error={error}
      name="manualHyphenation"
    >
      {!cand && <p className="kdx-muted">Looking for words to hyphenate…</p>}
      {cand?.done && <p>Manual hyphenation is complete.</p>}
      {cand && !cand.done && (
        <Section title="Hyphenate at">
          <div className="kdx-pad kdx-hyphen-word">
            {pieces.length > 0 && <Segmented value={cand.choice} options={pieces} onChange={(choice) => setCand({ ...cand, choice })} label="Hyphenate at" />}
            <span>{rest}</span>
          </div>
        </Section>
      )}
    </Sheet>
  );
};

registerDialog("hyphenation", HyphenationDialog);
registerDialog("manualHyphenation", ManualHyphenationDialog);
