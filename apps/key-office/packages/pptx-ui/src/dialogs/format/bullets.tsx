// Bullets and Numbering (Home › Paragraph › Bullets/Numbering › Bullets and Numbering…), as
// PowerPoint's: Bulleted (the bullet, its size as a percent of the text, its colour, a custom
// character) and Numbered (the scheme, Start at, size, colour). Starts from the paragraph's own
// list (`shape.inspect`); OK runs `format.bullets` or `format.numbering` (egui's `dlg_bullets`).
import { useEffect, useState, type ReactNode } from "react";
import { ColorInput } from "@key/office-kit/dialogs/color";
import { NumberInput, Select, TextInput } from "@key/office-kit/dialogs/fields";
import { Row, Section, Sheet } from "@key/office-kit/dialogs/Sheet";
import type { DialogComponent } from "@key/office-kit/state/editor";
import { registerDialog } from "../../state/controller";
import { inspectShape, targetIds } from "./common";
import { BULLET_CHARS, BULLET_COLORS, bulletsCommand, bulletsSeed, NUMBER_SCHEMES, seedOf, type Bullets } from "./params";
import "./format.css";

const THEME = new Set(BULLET_COLORS.map(([k]) => k));

function Tile({ on, onPick, label, children }: { on: boolean; onPick: () => void; label: string; children: ReactNode }) {
  return (
    <button type="button" className="kpx-fmt-tile" role="radio" aria-checked={on} aria-label={label} title={label} onClick={onPick}>
      {children}
    </button>
  );
}

/** Three lines of a list: the marks and grey text. */
function Sample({ marks }: { marks: string[] }) {
  return (
    <span className="kpx-fmt-list-sample" aria-hidden>
      {marks.map((m, i) => (
        <span key={i}>
          <b>{m}</b>
          <i />
        </span>
      ))}
    </span>
  );
}

const BulletsDialog: DialogComponent = ({ editor, props, close }) => {
  const seed = seedOf(props);
  const askedTab = seed.tab === "numbered" || seed.tab === "bulleted" ? seed.tab : undefined;
  const [b, setB] = useState<Bullets>({ tab: askedTab ?? "bulleted", char: "•", scheme: "arabicPeriod", start: 1, size: 100, color: "" });
  const [custom, setCustom] = useState("");
  const [customColor, setCustomColor] = useState(false);
  const set = (patch: Partial<Bullets>) => setB((x) => ({ ...x, ...patch }));

  useEffect(() => {
    const id = targetIds(editor)[0];
    if (id === undefined) return;
    let live = true;
    inspectShape(editor, id).then((v) => {
      if (!live || !v) return;
      const s = bulletsSeed(v, askedTab ? askedTab === "numbered" : undefined);
      setB(s);
      if (!BULLET_CHARS.includes(s.char)) setCustom(s.char);
      setCustomColor(!!s.color && !THEME.has(s.color));
    });
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const numbered = b.tab === "numbered";
  const colorChoice = customColor ? "custom" : b.color;
  return (
    <Sheet
      title="Bullets and Numbering"
      width={500}
      close={close}
      name="bullets"
      tabs={[{ id: "bulleted", label: "Bulleted" }, { id: "numbered", label: "Numbered" }]}
      tab={b.tab}
      onTab={(t) => set({ tab: t as Bullets["tab"] })}
      onOk={async () => {
        const [id, params] = bulletsCommand(!numbered && custom.trim() && b.char !== "none" ? { ...b, char: custom } : b);
        await editor.run(id, params);
        close();
      }}
    >
      <div className="kpx-fmt-tiles" role="radiogroup" aria-label={numbered ? "Numbering" : "Bullets"}>
        <Tile on={(numbered ? b.scheme : b.char) === "none"} onPick={() => set(numbered ? { scheme: "none" } : { char: "none" })} label="None">
          <span className="kpx-fmt-none">None</span>
        </Tile>
        {numbered
          ? NUMBER_SCHEMES.map(([scheme, label]) => (
              <Tile key={scheme} on={b.scheme === scheme} onPick={() => set({ scheme })} label={label}>
                <Sample marks={label.split(" ")} />
              </Tile>
            ))
          : BULLET_CHARS.map((char) => (
              <Tile key={char} on={b.char === char && !custom.trim()} onPick={() => (set({ char }), setCustom(""))} label={`${char} bullet`}>
                <Sample marks={[char, char, char]} />
              </Tile>
            ))}
      </div>
      <Section>
        <Row label="Size">
          <NumberInput value={b.size} onChange={(v) => v !== null && set({ size: v })} min={25} max={400} step={5} decimals={0} suffix="% of text" width={140} label="Size" />
        </Row>
        <Row label="Color">
          <span className="kpx-fmt-inline">
            <Select
              value={colorChoice}
              options={[...BULLET_COLORS.map(([value, label]) => ({ value, label })), { value: "custom", label: "Other Color…" }]}
              onChange={(v) => {
                if (v === "custom") {
                  setCustomColor(true);
                  if (!b.color.startsWith("#")) set({ color: "#000000" });
                } else {
                  setCustomColor(false);
                  set({ color: v });
                }
              }}
              label="Color"
            />
            {customColor && <ColorInput value={b.color || "#000000"} onChange={(c) => set({ color: c.startsWith("#") ? c.toUpperCase() : `#${c.toUpperCase()}` })} empty={null} compact label="Bullet color" />}
          </span>
        </Row>
        {numbered ? (
          <Row label="Start at">
            <NumberInput value={b.start} onChange={(v) => v !== null && set({ start: v })} min={1} max={32767} step={1} decimals={0} label="Start at" />
          </Row>
        ) : (
          <Row label="Custom" hint="Any character">
            <TextInput value={custom} onChange={(v) => setCustom([...v].slice(-1).join(""))} placeholder="Type a character" width={120} label="Custom bullet character" />
          </Row>
        )}
      </Section>
    </Sheet>
  );
};

registerDialog("bullets", BulletsDialog);
