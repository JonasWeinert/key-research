// Format Shape pane (egui format_shape.rs): the selected shapes' or drawing canvases' fill (none,
// solid with transparency, gradient with presets, type, direction, angle, stops and rotate with
// shape), line (none or solid: colour, width, dash and cap) and Layout & Properties (size,
// rotation, and a text box's vertical alignment and text direction). Every change runs the
// shape command; a drag applies once, when it ends, so it undoes in one step.
import "./format-shape.css";
import { useState } from "react";
import type { EditorController } from "../state/editor";
import { useEditorState } from "../state/editor";
import { NumField, Radios, Row, type Option } from "../dialogs/b/kit";
import { ColorInput, DEFAULT_THEME } from "../dialogs/shared";
import { accent, css, FillSection, hex, PresetSelect, CAPS, DASHES, type ShapeFill } from "@key/office-kit/panes/fill-line";
import { Notice, pane, PaneSection, Placeholder, useLive } from "./kit";
import { shapeFormat } from "./selected-object";

// The fill and line blocks (radios, solid and gradient editors, presets, stops) are the kit's
// (`@key/office-kit/panes/fill-line`), shared with PowerPoint's Format Shape.
export type { GradStop, ShapeFill } from "@key/office-kit/panes/fill-line";

// ── what the pane shows (host `query {name: "shape.format"}`, else ./selected-object) ──

export interface ShapeFormat {
  shapes: number;
  fill: ShapeFill;
  fillMixed?: boolean;
  line: { hasLine: boolean | null; color: string | null; width: number; dash: string; dashMixed?: boolean; cap: string; capMixed?: boolean; isCanvas?: boolean } | null;
  layout: { width: number; height: number; rotation: number; textBox: { anchor: string; vert: string; anchorMixed?: boolean; vertMixed?: boolean } | null } | null;
  /** The document's theme colours, dark 1 … accent 6 ("RRGGBB"). */
  theme?: string[];
}

/** The `shape.fill` params of a fill (engine `shape_fill::params`). */
function fillParams(f: ShapeFill): Record<string, unknown> {
  if (!f) return { color: null };
  if (f.type === "solid") return { color: hex(f.color), transparency: f.transparency ?? 0 };
  const g: Record<string, unknown> = {
    stops: f.stops.map((s) => ({ pos: s.pos, color: hex(s.color), transparency: s.transparency ?? 0 })),
    rotateWithShape: f.rotateWithShape ?? true,
    type: f.kind,
  };
  if (f.tile) g.tile = f.tile;
  if (f.kind === "linear") Object.assign(g, { angle: f.angle ?? 90, scaled: f.scaled ?? false });
  else g.focus = f.focus ?? [50, 50, 50, 50];
  return { gradient: g };
}

// ── pane ────────────────────────────────────────────────────────────────

function FormatShape({ editor }: { editor: EditorController }) {
  // The selection moves without a new revision: follow its handles too.
  const selectionKey = useEditorState((s) => JSON.stringify([s.selection.handles ?? null, s.selection.caret?.page, s.selection.caret?.y, s.selection.caret?.x]));
  const { data, error, reload } = useLive<ShapeFormat | null>(editor, () => shapeFormat(editor), [selectionKey]);
  const [failure, setFailure] = useState<string | null>(null);
  const run = async (id: string, params: unknown) => {
    try {
      setFailure(null);
      const { patch } = await editor.client.run("cmd.run", { doc: editor.state.doc, id, params });
      editor.apply(patch);
    } catch (e) {
      setFailure(e instanceof Error ? e.message : String(e));
    }
    reload();
  };
  if (error) return <Notice tone="bad">{error}</Notice>;
  if (data === undefined) return null;
  if (!data || !data.shapes) return <Placeholder>Select a shape, text box or drawing canvas to format it.</Placeholder>;
  const theme = data.theme?.length ? data.theme.map(css) : DEFAULT_THEME;
  return (
    <div className="kdxp-shape">
      {failure && <Notice tone="bad">{failure}</Notice>}
      <FillSection fill={data.fill} mixed={!!data.fillMixed} theme={theme} apply={(f) => run("shape.fill", fillParams(f))} />
      {data.line && <LineSection line={data.line} theme={theme} run={(p) => run("shape.outline", p)} />}
      {data.layout && <LayoutSection layout={data.layout} run={run} />}
    </div>
  );
}

function LineSection({ line, theme, run }: { line: NonNullable<ShapeFormat["line"]>; theme: string[]; run: (p: Record<string, unknown>) => void }) {
  const has = line.hasLine;
  return (
    <PaneSection title="Line">
      <div className="kdxp-shape-group">
        <Radios
          value={has == null ? -1 : has ? 1 : 0}
          options={[{ value: 0, label: "No line" }, { value: 1, label: "Solid line" }]}
          onChange={(v) => {
            if (v === 0 && has !== false) run({ color: null });
            if (v === 1 && has !== true) run({ color: accent(theme, 0), width: line.width > 0 ? line.width : 0.75 });
          }}
        />
        {line.color != null && (
          <>
            <Row label="Color">
              <ColorInput value={css(line.color)} empty="none" emptyLabel="No Line" label="Line color" onChange={(c) => run(c.startsWith("#") ? { color: hex(c) } : { color: null })} />
            </Row>
            <Row label="Width">
              <NumField value={line.width} onChange={(w) => w >= 0.25 && w <= 72 && w !== line.width && run({ width: w })} min={0.25} max={72} step={0.25} unit="pt" digits={2} width={56} />
            </Row>
            {!line.isCanvas && (
              <>
                <Row label="Dash type">
                  <PresetSelect value={line.dash} options={DASHES} mixed={line.dashMixed} onChange={(dash) => run({ dash })} />
                </Row>
                <Row label="Cap type">
                  <PresetSelect value={line.cap} options={CAPS} mixed={line.capMixed} onChange={(cap) => run({ cap })} />
                </Row>
              </>
            )}
          </>
        )}
      </div>
    </PaneSection>
  );
}

const VALIGNS: Option<string>[] = [
  { value: "t", label: "Top" },
  { value: "ctr", label: "Middle" },
  { value: "b", label: "Bottom" },
];
const DIRECTIONS: Option<string>[] = [
  { value: "horz", label: "Horizontal" },
  { value: "vert", label: "Rotate all text 90°" },
  { value: "vert270", label: "Rotate all text 270°" },
  { value: "wordArtVert", label: "Stacked" },
];

function LayoutSection({ layout, run }: { layout: NonNullable<ShapeFormat["layout"]>; run: (id: string, p: unknown) => void }) {
  const tb = layout.textBox;
  return (
    <PaneSection title="Layout & Properties">
      <div className="kdxp-shape-group">
        <Row label="Width">
          <NumField value={layout.width} onChange={(v) => v >= 1 && v <= 4000 && v !== layout.width && run("shape.size", { width: v, lockAspect: false })} min={1} max={4000} unit="pt" digits={1} width={64} />
        </Row>
        <Row label="Height">
          <NumField value={layout.height} onChange={(v) => v >= 1 && v <= 4000 && v !== layout.height && run("shape.size", { height: v, lockAspect: false })} min={1} max={4000} unit="pt" digits={1} width={64} />
        </Row>
        <Row label="Rotation">
          <NumField value={layout.rotation} onChange={(v) => v >= 0 && v <= 360 && v !== layout.rotation && run("shape.rotation", { degrees: v })} min={0} max={360} unit="°" digits={1} width={64} />
        </Row>
      </div>
      {tb && (
        <PaneSection title="Text Box">
          <div className="kdxp-shape-group">
            <Row label="Vertical alignment">
              <PresetSelect value={tb.anchor} options={VALIGNS} mixed={tb.anchorMixed} onChange={(anchor) => run("shape.alignText", { anchor })} />
            </Row>
            <Row label="Text direction">
              <PresetSelect value={tb.vert} options={DIRECTIONS} mixed={tb.vertMixed} onChange={(dir) => run("shape.textDirection", { dir })} />
            </Row>
          </div>
        </PaneSection>
      )}
    </PaneSection>
  );
}

pane({ id: "formatShape", title: "Format Shape", side: "right", toggle: "view.formatShapePane", width: 280, component: FormatShape });
